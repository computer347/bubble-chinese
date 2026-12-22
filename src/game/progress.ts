import { SOUNDS_ID } from '../content/sounds';
import type { Word } from '../content/words';
import { newCard, review, reviveCard, State, type Card, type Grade } from './memory';
import { ASK_KINDS, type AskKind } from './questions';
import type { StyleId } from '../theme/themes';
import { makeBackup, readBackup, mergeProgress } from './backup';

/**
 * What a card measures. Each skill has its own schedule, so a word you read well but can't
 * hear yet is due for listening and not for reading.
 * words: the Words bubble (meaning, pinyin and characters). The others arrive with later modes.
 */
export type Skill = 'words' | 'tone' | 'listen' | 'speak' | 'write' | 'sentence';
export const SKILLS: readonly Skill[] = ['words', 'tone', 'listen', 'speak', 'write', 'sentence'];

/** Anything that can be scheduled: a word, a syllable, a sentence. */
export interface Item { readonly id: string }

export interface Settings {
  /** Highest HSK level to draw new words from. */
  maxLevel: number;
  /** What bubbles ask about; at least one. */
  ask: AskKind[];
  /** The look: soap bubbles, or ink and lanterns. */
  style: StyleId;
  /** New words a day in Today's session. */
  newPerDay: number;
  /** How strongly the reader shows pinyin over the characters, 0 (hidden) to 1. */
  pinyin: number;
  /** The words Words and Listen practise (ids), or null for every word of the chosen levels. */
  practice: string[] | null;
  /** Light or dark, or null to follow the device. */
  appearance: 'light' | 'dark' | null;
  sound: boolean;
  /** Taps on words play the slow voice. */
  slow: boolean;
  /** How much the bubble wobbles, 0–100. */
  wobble: number;
  /** Mesh detail chosen by hand (0–2), or null for the default. */
  detail: number | null;
}

/** A lesson left part-way: the step to go on with, and in a pop step the words not popped yet. */
export interface LessonPlace { step: string; left?: string[] }

/** Everything we keep about the learner, on this device. Version 3: FSRS cards per skill. */
export interface ProgressData {
  version: 3;
  /** One FSRS card per skill and item id. */
  cards: Record<Skill, Record<string, Card>>;
  best: number;
  settings: Settings;
  /** The path: when each lesson was finished (ms since the epoch), and where unfinished ones were left, by lesson id. */
  path: { done: Record<string, number>; at: Record<string, LessonPlace> };
  /** Stories read to the end: when, by story id. */
  read: Record<string, number>;
}

/** One finished review. Kept short: the log grows by one entry per bubble. */
export interface ReviewEntry {
  /** Time, in ms since the epoch. */
  t: number;
  s: Skill;
  id: string;
  g: Grade;
}

const emptyCards = (): ProgressData['cards'] => Object.fromEntries(SKILLS.map(s => [s, {}])) as ProgressData['cards'];
export const emptyProgress = (): ProgressData => ({ version: 3, cards: emptyCards(), best: 0, path: { done: {}, at: {} }, read: {}, settings: { maxLevel: 1, ask: [...ASK_KINDS], style: 'bubble', newPerDay: 10, pinyin: 1, practice: null, appearance: null, sound: true, slow: false, wobble: 55, detail: null } });

/** The version-1 shape from the single-file game and Phase 0 (mastery 0–3 keyed by characters). */
interface ProgressV1 { m?: Record<string, number>; seen?: Record<string, number>; miss?: Record<string, number>; best?: number }

/** Version 2: one card per word, all from the Words bubble. */
interface ProgressV2 { version: 2; cards: Record<string, Card>; best: number; settings: Settings }

/**
 * Moves version-1 progress to FSRS cards. Words you had met become cards due now, so they are
 * reviewed first and FSRS learns your real memory of them; the best streak is kept.
 */
export function migrateV1(old: ProgressV1, bank: readonly Word[], now: Date): ProgressData {
  const data = emptyProgress();
  data.best = old.best ?? 0;
  for (const h of Object.keys(old.seen ?? {})) {
    for (const w of bank) if (w.h === h) data.cards.words[w.id] = newCard(now);
  }
  const maxSeen = Math.max(1, ...bank.filter(w => data.cards.words[w.id]).map(w => w.level));
  data.settings.maxLevel = maxSeen;
  return data;
}

/** Version-2 cards all came from the Words bubble, so they become the `words` skill. */
export function migrateV2(old: ProgressV2): ProgressData {
  const data = emptyProgress();
  data.cards.words = { ...old.cards };
  data.best = old.best ?? 0;
  data.settings = { ...data.settings, ...old.settings };
  return data;
}

/** Where progress is kept. IndexedDB in the browser; an in-memory stand-in in tests. */
export interface ProgressStore {
  load(): Promise<unknown | null>;
  save(data: ProgressData): Promise<void>;
  /**
   * Changes what is saved, starting from what is saved now (null when nothing is), with nothing else
   * able to write in between: so two open tabs add to each other's progress instead of replacing it.
   */
  update(change: (saved: unknown | null) => ProgressData): Promise<void>;
  /** Replaces progress and the whole log, both or neither (restoring a backup). */
  replace(data: ProgressData, log: readonly ReviewEntry[]): Promise<void>;
  loadLog(): Promise<ReviewEntry[]>;
  /** Adds one entry; the log is never rewritten, so a save stays small however long it grows. */
  appendLog(entry: ReviewEntry): Promise<void>;
}

const LEGACY_KEY = 'squish-zh-v1';
/** The single-file game's progress, if this browser has any that can be read. */
function readLegacy(legacy: Storage | null): ProgressV1 | null {
  try { return JSON.parse(legacy?.getItem(LEGACY_KEY) ?? 'null') as ProgressV1 | null; } catch { return null; }
}

export class IndexedDbStore implements ProgressStore {
  private dbp: Promise<IDBDatabase> | null = null;
  constructor(private readonly name = 'squish', private readonly idb: IDBFactory = indexedDB) {}

  private db(): Promise<IDBDatabase> {
    this.dbp ??= new Promise((resolve, reject) => {
      // version 2 of the database adds the review log
      const req = this.idb.open(this.name, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('log')) db.createObjectStore('log', { autoIncrement: true });
      };
      req.onsuccess = () => {
        // a newer version of the app in another tab may need to upgrade the database
        req.result.onversionchange = () => { req.result.close(); this.dbp = null; };
        resolve(req.result);
      };
      req.onerror = () => { this.dbp = null; reject(req.error); };
    });
    return this.dbp;
  }

  private async read<T>(store: string, get: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.db();
    return new Promise<T>((resolve, reject) => {
      const req = get(db.transaction(store).objectStore(store));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  }

  private async write(stores: string | string[], put: (tx: IDBTransaction) => void): Promise<void> {
    const db = await this.db();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('not saved'));
      put(tx);
    });
  }

  async load(): Promise<unknown | null> {
    return (await this.read<unknown>('kv', s => s.get('progress'))) ?? null;
  }

  save(data: ProgressData): Promise<void> {
    return this.write('kv', tx => tx.objectStore('kv').put(structuredClone(data), 'progress'));
  }

  update(change: (saved: unknown | null) => ProgressData): Promise<void> {
    return this.write('kv', tx => {
      const kv = tx.objectStore('kv'), req = kv.get('progress');
      req.onsuccess = () => { try { kv.put(change(req.result ?? null), 'progress'); } catch { tx.abort(); } };
    });
  }

  replace(data: ProgressData, log: readonly ReviewEntry[]): Promise<void> {
    return this.write(['kv', 'log'], tx => {
      tx.objectStore('kv').put(structuredClone(data), 'progress');
      const l = tx.objectStore('log');
      l.clear();
      for (const e of log) l.add(e);
    });
  }

  loadLog(): Promise<ReviewEntry[]> {
    return this.read<ReviewEntry[]>('log', s => s.getAll());
  }

  appendLog(entry: ReviewEntry): Promise<void> {
    return this.write('log', tx => tx.objectStore('log').add(entry));
  }
}

export class MemoryStore implements ProgressStore {
  private log: ReviewEntry[] = [];
  constructor(private data: unknown | null = null) {}
  async load() { return this.data ? structuredClone(this.data) : null; }
  async save(d: ProgressData) { this.data = structuredClone(d); }
  async update(change: (saved: unknown | null) => ProgressData) { this.data = structuredClone(change(this.data ? structuredClone(this.data) : null)); }
  async replace(d: ProgressData, log: readonly ReviewEntry[]) { this.data = structuredClone(d); this.log = log.map(e => ({ ...e })); }
  async loadLog() { return this.log.slice(); }
  async appendLog(e: ReviewEntry) { this.log.push({ ...e }); }
}

/** Saved progress of any version, as version 3. Throws if it is not progress, or comes from a newer app. */
function readSaved(saved: unknown, bank: readonly Word[], now: Date): ProgressData {
  if (typeof saved !== 'object' || saved === null) throw new Error('not progress');
  const version = (saved as { version?: unknown }).version;
  if (version === undefined || version === 1) return migrateV1(saved as ProgressV1, bank, now);
  let data: ProgressData;
  if (version === 2) data = migrateV2(saved as ProgressV2);
  else if (version === 3) {
    const d = saved as ProgressData, base = emptyProgress();
    data = { ...base, ...d, cards: { ...base.cards, ...d.cards }, settings: { ...base.settings, ...d.settings }, path: { ...base.path, ...d.path }, read: { ...d.read } };
  } else throw new NewerProgress();
  for (const s of SKILLS) data.cards[s] = Object.fromEntries(Object.entries(data.cards[s]).map(([id, c]) => [id, reviveCard(c)]));
  return data;
}

class NewerProgress extends Error {}

/**
 * Whether progress is being kept. ok: yes. unread: what was saved could not be opened, so nothing is
 * written over it. newer: it was saved by a newer version of the app, likewise. unsaved: the last save failed.
 */
export type SaveStatus = 'ok' | 'unread' | 'newer' | 'unsaved';

/** Learner progress on top of a store. Saves are fire-and-forget; the game never waits on them. */
export class Progress {
  data: ProgressData = emptyProgress();
  /** Every review so far, oldest first. */
  log: ReviewEntry[] = [];
  status: SaveStatus = 'ok';
  /** The status changed, or another tab's progress came in: time to redraw. */
  onChange: () => void = () => {};
  private channel: BroadcastChannel | null = null;
  /** Counts our own changes, so a reload that one overtakes is done again. */
  private changes = 0;
  constructor(private readonly store: ProgressStore, private readonly bank: readonly Word[]) {}

  /** Loads saved progress, migrating older versions (v2, IndexedDB v1, or the single-file game's localStorage). */
  async init(legacy: Storage | null = typeof localStorage !== 'undefined' ? localStorage : null, now = new Date()): Promise<void> {
    try {
      const saved = await this.store.load();
      if (saved !== null) {
        this.data = readSaved(saved, this.bank, now);
        if ((saved as { version?: number }).version !== 3) await this.store.save(this.data);
      } else {
        const v1 = readLegacy(legacy);
        if (v1) {
          this.data = migrateV1(v1, this.bank, now);
          await this.store.save(this.data);
        }
      }
    } catch (e) {
      // Storage can be unavailable (private mode, blocked) or unreadable. Play on in memory, and
      // leave whatever is there alone: writing now would put a blank slate over it.
      this.status = e instanceof NewerProgress ? 'newer' : 'unread';
      return;
    }
    // the log feeds streaks and the daily limit; without it the cards are still good
    try { this.log = await this.store.loadLog(); } catch { this.log = []; }
  }

  /** Keeps in step with other open tabs: each says when it has saved, and the others read it in. */
  link(channel: BroadcastChannel): void {
    this.channel = channel;
    channel.onmessage = () => { void this.reload(); };
  }

  private async reload(): Promise<void> {
    if (!this.keeping) return;
    try {
      for (;;) {
        const n = this.changes;
        const saved = await this.store.load(), log = await this.store.loadLog();
        if (n !== this.changes) continue;
        if (saved !== null) { this.data = readSaved(saved, this.bank, new Date()); this.log = log; }
        break;
      }
      this.onChange();
    } catch { /* keep what this tab has */ }
  }

  private get keeping(): boolean { return this.status === 'ok' || this.status === 'unsaved'; }

  private setStatus(s: SaveStatus): void {
    if (s === this.status) return;
    this.status = s;
    this.onChange();
  }

  /** Makes a change here and to what is saved, which another tab may have added to since. */
  private change(apply: (d: ProgressData) => void): void {
    apply(this.data);
    this.changes++;
    if (!this.keeping) return;
    this.store.update(saved => {
      const d = saved === null ? this.data : readSaved(saved, this.bank, new Date());
      apply(d);
      return d;
    }).then(() => { this.setStatus('ok'); this.channel?.postMessage('saved'); }, () => this.setStatus('unsaved'));
  }

  /** Everything, as the text of a backup file. */
  backup(now = new Date()): string { return makeBackup(this.data, this.log, now); }

  /** Adds a backup to what is here (see mergeProgress). Rejects, with a message to show, if it can't. */
  async restore(text: string): Promise<{ words: number; lessons: number }> {
    const theirs = readBackup(text);
    if (!this.keeping) throw new Error('Progress can’t be saved in this browser right now, so the backup wasn’t restored.');
    const merged = mergeProgress(this.data, this.log, theirs);
    try { await this.store.replace(merged.data, merged.log); } catch { throw new Error('The backup couldn’t be saved on this device, so nothing was changed.'); }
    this.data = merged.data; this.log = merged.log;
    this.changes++;
    this.setStatus('ok');
    this.channel?.postMessage('saved');
    return { words: Object.keys(theirs.data.cards.words).length, lessons: Object.keys(theirs.data.path.done).filter(id => id !== SOUNDS_ID).length };
  }

  /** All cards of one skill, by item id. */
  cards(skill: Skill): Record<string, Card> { return this.data.cards[skill]; }

  card(skill: Skill, id: string): Card | undefined { return this.data.cards[skill][id]; }

  /** Records one finished review of an item in a skill. */
  review(skill: Skill, id: string, grade: Grade, now = new Date()): Card {
    const c = review(this.data.cards[skill][id] ?? newCard(now), grade, now);
    this.change(d => { d.cards[skill][id] = c; });
    const entry: ReviewEntry = { t: now.getTime(), s: skill, id, g: grade };
    this.log.push(entry);
    if (this.keeping) this.store.appendLog(entry).catch(() => {});
    return c;
  }

  /** Marks a path lesson finished (again, if redone: the latest time is kept). */
  completeLesson(id: string, now = new Date()): void { this.change(d => { d.path.done[id] = now.getTime(); delete d.path.at[id]; }); }

  /** Keeps the place in a lesson, to go on from later; null forgets it. */
  setLessonPlace(id: string, place: LessonPlace | null): void { this.change(d => { if (place) d.path.at[id] = place; else delete d.path.at[id]; }); }

  /** Marks a story read to the end. */
  completeStory(id: string, now = new Date()): void { this.change(d => { d.read[id] = now.getTime(); }); }

  /** Changes some settings. */
  set(s: Partial<Settings>): void { this.change(d => { Object.assign(d.settings, s); }); }

  /** Chooses the words to practise; an empty choice means all of them. */
  setPractice(ids: readonly string[] | null): void { this.set({ practice: ids?.length ? [...ids] : null }); }

  setPinyin(v: number): void { this.set({ pinyin: Math.min(1, Math.max(0, v)) }); }

  recordStreak(streak: number): void {
    if (streak > this.data.best) this.change(d => { d.best = Math.max(d.best, streak); });
  }

  setMaxLevel(level: number): void { this.set({ maxLevel: level }); }

  setAppearance(a: 'light' | 'dark' | null): void { this.set({ appearance: a }); }

  setStyle(style: StyleId): void { this.set({ style }); }

  setNewPerDay(n: number): void { this.set({ newPerDay: Math.max(0, Math.round(n)) }); }

  /** Chooses what bubbles ask about. An empty choice is ignored: there must be something to ask. */
  setAsk(ask: readonly AskKind[]): void {
    const kinds = ASK_KINDS.filter(k => ask.includes(k));
    if (!kinds.length) return;
    this.set({ ask: kinds });
  }

  /** Items whose memory has graduated to long-term review. */
  learnedCount(skill: Skill, pool: readonly Item[]): number {
    const cards = this.data.cards[skill];
    return pool.filter(w => cards[w.id]?.state === State.Review).length;
  }

  dueCount(skill: Skill, pool: readonly Item[], now = new Date()): number {
    const cards = this.data.cards[skill];
    return pool.filter(w => { const c = cards[w.id]; return c && c.due <= now; }).length;
  }

  newCount(skill: Skill, pool: readonly Item[]): number {
    const cards = this.data.cards[skill];
    return pool.filter(w => !cards[w.id]).length;
  }
}

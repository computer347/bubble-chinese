import { gsap } from 'gsap';
import type { Word } from '../content/words';
import { FORTUNES } from '../content/fortunes';
import wordOfDayList from '../content/generated/word-of-day.json';
import type { Voice } from '../audio/voice';
import type { Progress } from '../game/progress';
import { dailyIndex, dayKey, streakDays, practisedToday } from '../game/daily';
import type { ModeId, ModeInfo } from '../modes';
import { PathView } from './pathview';
import { StoryList } from './storylist';
import { writableChars } from '../modes/write';
import { PLUG_ITEMS, STAGES, USED_STAGES, openStage } from '../game/plug';
import { WordSetSheet } from './wordset';
import type { Unit } from '../content/path';
import type { TodayLeft } from '../modes/today';
import { $ } from './dom';

export type Tab = 'path' | 'practice' | 'read' | 'you';
export const TABS: readonly Tab[] = ['path', 'practice', 'read', 'you'];

/** What a tile or path stop starts: a mode, with what it should open. */
export type StartArg = { kind: 'lesson'; index: number; again?: boolean } | { kind: 'write'; index: number } | { kind: 'test'; unit: number } | { kind: 'note'; unit: Unit } | { kind: 'sounds' } | { kind: 'story'; id: string } | { kind: 'due' };

export interface ShellDeps {
  progress: Progress;
  voice: Voice;
  reduceMotion: boolean;
  modes: readonly ModeInfo[];
  pool(): readonly Word[];
  /** The words free practice draws from (the chosen word set, or the whole pool). */
  practicePool(): readonly Word[];
  /** What Today still holds: reviews due now, and new words still allowed today. */
  today(): TodayLeft;
  /** Starts a mode from the element that was tapped (its orb zooms into the task). */
  onEnter(mode: ModeId, from: HTMLElement | null, arg?: StartArg): void;
  /** A tab was opened (so the words list and stats can be drawn fresh). */
  onTab(tab: Tab): void;
}

interface DayWord { h: string; p: string; pn: string; e: string; level: number }
const DAY_WORDS = wordOfDayList as DayWord[];

/**
 * The word of the day: a word from the level above what the app teaches. Today it comes from the
 * HSK 3 list with hand-written meanings; swap this function for a fetched source later.
 */
export function wordOfDay(now = new Date()): Word {
  const d = DAY_WORDS[dailyIndex(now, DAY_WORDS.length, 'word')];
  return { id: `${d.h}|${d.p}`, h: d.h, p: d.p, pn: d.pn, e: d.e, level: d.level, pos: [] };
}

/** What Today says once nothing is left: words just learned come back the same day, in minutes. */
export function doneText(next: Date | null, now: Date): string {
  if (!next || dayKey(next) !== dayKey(now)) return 'All done for today. Come back tomorrow, or take the next lesson below.';
  const min = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60_000));
  const when = min < 60 ? `in ${min} ${min === 1 ? 'minute' : 'minutes'}` : `at ${next.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  return `All done for now. Your next review is ${when}, or take the next lesson below.`;
}

/** The fortune of the day, the same all day. */
export const fortuneOfDay = (now = new Date()): string => FORTUNES[dailyIndex(now, FORTUNES.length, 'fortune')];

/**
 * The app's shell: four tabs under a floating tab bar.
 * Path: the fortune of the day, Today's bubble, and the path of lessons.
 * Practice: a tile for each mode. Read: the word of the day and the graded stories.
 * You: stats, your words and every setting (drawn by their own components).
 */
export class Shell {
  tab: Tab = 'path';
  private readonly el = $('home');
  private readonly bar = $('tabbar');
  private readonly cards = $('modeCards');
  private readonly pathView: PathView;
  private readonly stories: StoryList;
  private readonly wordSet: WordSetSheet;
  /** The orb a task was entered from, so returning shrinks back into it. */
  private from: HTMLElement | null = null;

  constructor(private readonly d: ShellDeps) {
    $('todayBtn').addEventListener('click', e => d.onEnter('today', e.currentTarget as HTMLElement));
    $('writeDue').addEventListener('click', e => d.onEnter('write', (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.mode'), { kind: 'due' }));
    this.pathView = new PathView({
      reduceMotion: d.reduceMotion,
      done: () => d.progress.data.path.done,
      at: () => d.progress.data.path.at,
      onLesson: (i, el, again) => d.onEnter('path', el, { kind: 'lesson', index: i, again }),
      onTest: (unit, el) => d.onEnter('path', el, { kind: 'test', unit }),
      onNote: (u, el) => d.onEnter('path', el, { kind: 'note', unit: u }),
      onWrite: (i, el) => d.onEnter('path', el, { kind: 'write', index: i }),
      onSounds: el => d.onEnter('path', el, { kind: 'sounds' })
    });
    this.wordSet = new WordSetSheet({ progress: d.progress, reduceMotion: d.reduceMotion, pool: d.pool, onChange: () => this.render() });
    this.stories = new StoryList({
      done: () => d.progress.data.path.done,
      read: () => d.progress.data.read,
      maxLevel: () => d.progress.data.settings.maxLevel,
      onStory: (id, el) => d.onEnter('read', el, { kind: 'story', id })
    });
    this.cards.replaceChildren(...d.modes.filter(m => !m.hero && !m.ownTab).map(m => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'card'; b.dataset.mode = m.id;
      const orb = Object.assign(document.createElement('span'), { className: `mode m-${m.id} mini` });
      orb.setAttribute('aria-hidden', 'true');
      if (m.glyph) orb.append(Object.assign(document.createElement('span'), { className: 'orb-glyph', textContent: m.glyph, lang: 'zh-Hans' }));
      b.append(orb,
        Object.assign(document.createElement('span'), { className: 'card-name', textContent: m.name }),
        Object.assign(document.createElement('span'), { className: 'card-desc', textContent: m.desc }),
        Object.assign(document.createElement('span'), { className: 'card-meta' }));
      if (m.make) b.addEventListener('click', () => d.onEnter(m.id, b));
      else { b.disabled = true; b.querySelector('.card-meta')!.textContent = 'Soon'; }
      li.append(b);
      return li;
    }));
    this.bar.querySelectorAll<HTMLButtonElement>('.tabbtn').forEach(b => b.addEventListener('click', () => this.open(b.dataset.tab as Tab)));
    // reviews come due, and days turn over, while the home screen is open
    window.setInterval(() => this.refresh(), 30_000);
    document.addEventListener('visibilitychange', () => this.refresh());
  }

  private day = '';
  /** Brings what depends on the time up to date, without redrawing the lessons. */
  private refresh(): void {
    if (!this.shown || document.hidden) return;
    const now = new Date();
    if (this.tab === 'path') { this.renderDays(now); this.renderToday(now); }
    else if (this.day !== dayKey(now)) this.render();
  }

  get shown(): boolean { return !this.el.hidden; }

  /** Switches tab: the glass droplet slides across, the new tab's content settles in. */
  open(tab: Tab, instant = false): void {
    const changed = tab !== this.tab;
    this.tab = tab;
    for (const t of TABS) ($(`tab-${t}`)).hidden = t !== tab;
    this.bar.querySelectorAll<HTMLButtonElement>('.tabbtn').forEach(b => {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    this.placeDrop(instant || !changed);
    this.render();
    this.d.onTab(tab);
    if (changed && !instant) {
      this.el.scrollTop = 0;
      gsap.fromTo($(`tab-${tab}`), { opacity: 0, y: 14, scale: 0.985 }, { opacity: 1, y: 0, scale: 1, duration: this.d.reduceMotion ? 0.05 : 0.38, ease: 'power3.out', clearProps: 'transform' });
    }
  }

  /** The droplet sits under the current tab's button. */
  private placeDrop(instant: boolean): void {
    const btn = this.bar.querySelector<HTMLElement>(`.tabbtn[data-tab="${this.tab}"]`);
    const drop = this.bar.querySelector<HTMLElement>('.tab-drop');
    if (!btn || !drop) return;
    const x = btn.offsetLeft, w = btn.offsetWidth;
    if (instant) gsap.set(drop, { x, width: w });
    else gsap.to(drop, { x, width: w, duration: this.d.reduceMotion ? 0.05 : 0.5, ease: 'elastic.out(1,.75)' });
  }

  private renderDays(now: Date): void {
    const { progress } = this.d;
    this.day = dayKey(now);
    $('days').textContent = String(streakDays(progress.log, now));
    $('daysBox').classList.toggle('lit', practisedToday(progress.log, now));
  }

  /** The Today bubble and the lines around it. */
  private renderToday(now: Date): void {
    const { progress } = this.d;
    $('fortuneDay').textContent = fortuneOfDay(now);
    const { due, fresh, next } = this.d.today();
    const done = !due && !fresh;
    // characters due to write: Today's writing reviews, one tap away
    const toWrite = progress.dueCount('write', writableChars(this.d.pool(), progress.cards('words')));
    $('writeDue').hidden = toWrite === 0;
    $('writeDueN').textContent = `${toWrite} ${toWrite === 1 ? 'character' : 'characters'} to write`;
    $('homeStats').textContent = done ? doneText(next, now)
      : `${due} ${due === 1 ? 'review' : 'reviews'} due · ${fresh} new ${fresh === 1 ? 'word' : 'words'}`;
    const count = due + fresh;
    $('todayCount').textContent = done ? '✓' : String(count);
    $('todayWhat').textContent = done ? '' : `${due ? '' : 'new '}${count === 1 ? 'word' : 'words'}`;
    $('todayName').textContent = done ? 'Done' : practisedToday(progress.log, now) ? 'Keep going' : 'Start';
    ($('todayBtn') as HTMLButtonElement).disabled = done;
  }

  render(): void {
    const { progress, pool } = this.d;
    const now = new Date(), words = pool();
    this.renderDays(now);
    if (this.tab === 'path') { this.renderToday(now); this.pathView.render(); }
    if (this.tab === 'practice') {
      $('setLabel').textContent = this.wordSet.label();
      // the tiles count the chosen set
      const set = this.d.practicePool();
      const heard = set.filter(w => this.d.voice.hasClip(w));
      for (const b of this.cards.querySelectorAll<HTMLButtonElement>('.card')) {
        const meta = b.querySelector('.card-meta')!;
        if (b.dataset.mode === 'words') meta.textContent = `${progress.learnedCount('words', set)} of ${set.length} learned`;
        if (b.dataset.mode === 'listen') meta.textContent = `${progress.learnedCount('listen', heard)} of ${heard.length} heard well`;
        if (b.dataset.mode === 'plug') {
          const items = PLUG_ITEMS.filter(x => x.level <= progress.data.settings.maxLevel);
          const st = openStage(items, progress.cards('sentence'));
          meta.textContent = `${STAGES[st].name} · stage ${USED_STAGES.indexOf(st) + 1} of ${USED_STAGES.length}`;
        }
        if (b.dataset.mode === 'write') {
          const chars = writableChars(set, progress.cards('words'));
          const due = progress.dueCount('write', chars);
          b.disabled = chars.length === 0;
          meta.textContent = chars.length ? `${chars.length} characters${due ? ` · ${due} due` : ''}` : progress.data.settings.practice ? 'None of this set met yet' : 'Meet some words first';
        }
      }
    }
    if (this.tab === 'read') {
      $('wotdStrip').replaceChildren(wordTile(wordOfDay(now), `Word of the day · HSK ${wordOfDay(now).level}`, 'wotd', this.d.voice));
      this.stories.render();
    }
    if (this.tab === 'you') this.renderStrip(words, now);
  }

  private renderStrip(words: readonly Word[], now: Date): void {
    const { progress, voice } = this.d;
    const cards = progress.cards('words');
    const due = words.filter(w => cards[w.id] && cards[w.id].due <= now).sort((a, b) => cards[a.id].due.getTime() - cards[b.id].due.getTime());
    const recent = words.filter(w => cards[w.id] && cards[w.id].due > now)
      .sort((a, b) => (cards[b.id].last_review?.getTime() ?? 0) - (cards[a.id].last_review?.getTime() ?? 0));
    const shownDue = due.slice(0, 10);
    const items = [...shownDue.map(w => wordTile(w, 'Due', 'due', voice)), ...recent.slice(0, 12 - shownDue.length).map(w => wordTile(w, 'Learning', '', voice))];
    // with nothing met yet the list below says so; the strip stays out of the way
    $('wordStrip').hidden = !items.length;
    $('wordStrip').replaceChildren(...items);
  }

  show(tab: Tab = this.tab): void {
    document.body.classList.add('at-home');
    this.el.hidden = false;
    this.bar.hidden = false;
    gsap.fromTo(this.bar, { y: 90, opacity: 0 }, { y: 0, opacity: 1, duration: this.d.reduceMotion ? 0.05 : 0.5, ease: 'back.out(1.6)' });
    this.open(tab, true);
    if (isClear()) { this.settle(tab); return; }
    const back = this.from && this.from.isConnected && this.from.getClientRects().length ? this.from : null;
    this.from = null;
    if (back) {
      // back from a task: the screen shrinks into the orb it came out of, which gives a little bounce
      zoomBack(back, this.d.reduceMotion);
      gsap.fromTo(back, { scale: 1.3 }, { scale: 1, duration: this.d.reduceMotion ? 0.05 : 0.8, delay: 0.25, ease: 'elastic.out(1,.4)', clearProps: 'transform' });
    } else {
      const orbs = this.el.querySelectorAll(`#tab-${tab} .hero-orb, #tab-${tab} .card .mode, #tab-${tab} .stop .mode, #tab-${tab} .scard .mode`);
      gsap.fromTo(orbs, { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: this.d.reduceMotion ? 0.1 : 0.9, stagger: 0.04, ease: 'elastic.out(1,.45)', clearProps: 'transform' });
    }
    $('title').textContent = 'Squish: pop bubbles to learn Chinese';
  }

  /** The Clear look comes back to the page simply: it settles in, its bubbles filling out. */
  private settle(tab: Tab): void {
    this.from = null;
    const quick = this.d.reduceMotion;
    gsap.fromTo(this.el, { opacity: 0 }, { opacity: 1, duration: quick ? 0.05 : 0.3, ease: 'power2.out' });
    if (!quick) gsap.fromTo(this.el.querySelectorAll(`#tab-${tab} .hero-orb, #tab-${tab} .card .mode`), { scale: 0.86 }, { scale: 1, duration: 0.8, stagger: 0.03, ease: 'elastic.out(1,.6)', clearProps: 'transform' });
    $('title').textContent = 'Squish: pop bubbles to learn Chinese';
  }

  /**
   * Leaves for a task: the tapped element's orb zooms up and a circle of its colour fills the
   * screen from it, the shell fades beneath; `then` runs once the screen is covered.
   */
  leave(from: HTMLElement | null, then: () => void): void {
    const orb = from?.querySelector<HTMLElement>('.mode') ?? from;
    this.from = orb;
    if (isClear()) { this.fadeAway(orb, then); return; }
    const fill = zoomFill(orb, this.d.reduceMotion);
    gsap.to(this.bar, { y: 90, opacity: 0, duration: 0.25, ease: 'power2.in', onComplete: () => { this.bar.hidden = true; } });
    if (orb) gsap.to(orb, { scale: 1.5, duration: 0.35, ease: 'power2.in' });
    gsap.to(this.el, { opacity: 0, duration: 0.3, delay: 0.12, onComplete: () => {
      this.el.hidden = true;
      gsap.set(this.el, { opacity: 1 });
      if (orb) gsap.set(orb, { clearProps: 'transform' });
      document.body.classList.remove('at-home');
      then();
      fill();
    } });
  }

  /**
   * The Clear look leaves by fading, all but the bubble that was tapped: it holds its place until the
   * game's own bubble, grown to the same size, takes over from it.
   */
  private fadeAway(orb: HTMLElement | null, then: () => void): void {
    const quick = this.d.reduceMotion;
    let twin: HTMLElement | null = null;
    if (orb?.matches('.mode') && !quick) {
      const r = orb.getBoundingClientRect();
      twin = Object.assign(document.createElement('div'), { className: 'orb-twin' });
      twin.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
      document.body.append(twin);
    }
    gsap.to(this.bar, { opacity: 0, duration: 0.15, onComplete: () => { this.bar.hidden = true; } });
    gsap.to(this.el, { opacity: 0, duration: quick ? 0.05 : 0.2, ease: 'power1.out', onComplete: () => {
      this.el.hidden = true;
      gsap.set(this.el, { opacity: 1 });
      document.body.classList.remove('at-home');
      then();
      if (twin) gsap.to(twin, { opacity: 0, duration: 0.18, delay: 0.03, onComplete: () => twin!.remove() });
    } });
  }
}

const isClear = (): boolean => document.body.classList.contains('style-clear');

/**
 * The zoom-fill: a disc of the orb's colour grows from its centre to cover the screen, then
 * melts away once the task has taken over. Returns the function that melts it.
 */
function zoomFill(from: HTMLElement | null, reduceMotion: boolean): () => void {
  if (!from || reduceMotion) return () => {};
  const r = from.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const cs = getComputedStyle(from);
  const colour = cs.getPropertyValue('--c2').trim() || cs.backgroundColor || 'rgba(255,255,255,.4)';
  const reach = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy));
  const disc = Object.assign(document.createElement('div'), { className: 'zoomfill' });
  disc.style.background = `radial-gradient(circle at ${cx}px ${cy}px, ${colour} 0, color-mix(in srgb, ${colour} 70%, var(--bg)) 70%)`;
  document.body.append(disc);
  gsap.fromTo(disc, { clipPath: `circle(${r.width / 2}px at ${cx}px ${cy}px)` }, { clipPath: `circle(${reach}px at ${cx}px ${cy}px)`, duration: 0.42, ease: 'power3.in' });
  return () => gsap.to(disc, { opacity: 0, duration: 0.45, delay: 0.05, ease: 'power2.out', onComplete: () => disc.remove() });
}

/** The way back: a disc of the orb's colour covers the screen, then shrinks into the orb and is gone. */
function zoomBack(to: HTMLElement, reduceMotion: boolean): void {
  if (reduceMotion) return;
  const r = to.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const cs = getComputedStyle(to);
  const colour = cs.getPropertyValue('--c2').trim() || 'rgba(255,255,255,.4)';
  const reach = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy));
  const disc = Object.assign(document.createElement('div'), { className: 'zoomfill' });
  disc.style.background = `radial-gradient(circle at ${cx}px ${cy}px, ${colour} 0, color-mix(in srgb, ${colour} 70%, var(--bg)) 70%)`;
  document.body.append(disc);
  gsap.fromTo(disc, { clipPath: `circle(${reach}px at ${cx}px ${cy}px)` }, { clipPath: `circle(${r.width / 2}px at ${cx}px ${cy}px)`, duration: 0.45, ease: 'power3.inOut' });
  gsap.to(disc, { opacity: 0, duration: 0.25, delay: 0.38, onComplete: () => disc.remove() });
}

function wordTile(w: Word, tag: string, cls: string, voice: Voice): HTMLLIElement {
  const li = document.createElement('li'), b = document.createElement('button');
  b.type = 'button'; b.className = `wcard ${cls}`.trim();
  b.setAttribute('aria-label', `${tag}: ${w.h}, ${w.p}, ${w.e}. Tap to hear it.`);
  const h = Object.assign(document.createElement('span'), { className: 'h', textContent: w.h });
  h.lang = 'zh-Hans';
  b.append(Object.assign(document.createElement('span'), { className: 'tag', textContent: tag }), h,
    Object.assign(document.createElement('span'), { className: 'p', textContent: w.p }),
    Object.assign(document.createElement('span'), { className: 'e', textContent: w.e }));
  b.addEventListener('click', () => voice.say(w));
  li.append(b);
  return li;
}

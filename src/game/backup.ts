import { ASK_KINDS } from './questions';
import { reviveCard, type Card, type Grade } from './memory';
import { SKILLS, emptyProgress, type ProgressData, type ReviewEntry, type Settings } from './progress';

/** A backup file: everything kept about the learner, as JSON. */
interface BackupFile { app: 'squish'; format: 1; saved: string; progress: ProgressData; log: ReviewEntry[] }

export interface Backup { data: ProgressData; log: ReviewEntry[]; saved: Date | null }

export function makeBackup(data: ProgressData, log: readonly ReviewEntry[], now = new Date()): string {
  const file: BackupFile = { app: 'squish', format: 1, saved: now.toISOString(), progress: data, log: [...log] };
  return JSON.stringify(file);
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isDate = (x: unknown): boolean => (typeof x === 'string' || x instanceof Date) && !Number.isNaN(new Date(x).getTime());
const entries = (x: unknown): [string, unknown][] => (isObj(x) ? Object.entries(x).filter(([k]) => k !== '__proto__') : []);

function isCard(x: unknown): x is Card {
  return isObj(x) && isDate(x.due) && isNum(x.stability) && isNum(x.difficulty) && isNum(x.reps) && isNum(x.lapses)
    && isNum(x.state) && x.state >= 0 && x.state <= 3 && (x.last_review === undefined || x.last_review === null || isDate(x.last_review));
}

const times = (x: unknown): Record<string, number> => Object.fromEntries(entries(x).filter((e): e is [string, number] => isNum(e[1])));

/** Settings from a file: each one kept only if it is a value the app knows. */
function readSettings(x: unknown): Settings {
  const s = emptyProgress().settings;
  if (!isObj(x)) return s;
  const ask = Array.isArray(x.ask) ? ASK_KINDS.filter(k => (x.ask as unknown[]).includes(k)) : [];
  return {
    maxLevel: x.maxLevel === 1 || x.maxLevel === 2 ? x.maxLevel : s.maxLevel,
    ask: ask.length ? ask : s.ask,
    style: x.style === 'ink' ? 'ink' : 'bubble',
    newPerDay: isNum(x.newPerDay) ? Math.min(50, Math.max(0, Math.round(x.newPerDay))) : s.newPerDay,
    pinyin: isNum(x.pinyin) ? Math.min(1, Math.max(0, x.pinyin)) : s.pinyin,
    practice: Array.isArray(x.practice) && x.practice.length && x.practice.every(i => typeof i === 'string') ? x.practice as string[] : null,
    appearance: x.appearance === 'light' || x.appearance === 'dark' ? x.appearance : null,
    sound: x.sound !== false,
    slow: x.slow === true,
    wobble: isNum(x.wobble) ? Math.min(100, Math.max(0, x.wobble)) : s.wobble,
    detail: x.detail === 0 || x.detail === 1 || x.detail === 2 ? x.detail : null
  };
}

/** Reads a backup file. Throws, with a message to show, if it is not one or is damaged. */
export function readBackup(text: string): Backup {
  let f: unknown;
  try { f = JSON.parse(text); } catch { throw new Error('That file isn’t a Squish backup.'); }
  if (!isObj(f) || f.app !== 'squish' || !isObj(f.progress)) throw new Error('That file isn’t a Squish backup.');
  if (f.format !== 1 || f.progress.version !== 3) throw new Error('That backup was made by a newer Squish. Reload the page to update, then try again.');
  const p = f.progress, damaged = () => new Error('That backup is damaged, so nothing was changed.');
  const data = emptyProgress();
  for (const s of SKILLS) for (const [id, c] of entries(isObj(p.cards) ? p.cards[s] : null)) {
    if (!isCard(c)) throw damaged();
    data.cards[s][id] = reviveCard(c);
  }
  const log: ReviewEntry[] = [];
  if (!Array.isArray(f.log)) throw damaged();
  for (const e of f.log as unknown[]) {
    if (!isObj(e) || !isNum(e.t) || typeof e.id !== 'string' || !SKILLS.includes(e.s as never) || !isNum(e.g) || e.g < 1 || e.g > 4) throw damaged();
    log.push({ t: e.t, s: e.s as ReviewEntry['s'], id: e.id, g: e.g as Grade });
  }
  data.best = isNum(p.best) ? p.best : 0;
  data.path.done = times(isObj(p.path) ? p.path.done : null);
  data.read = times(p.read);
  data.settings = readSettings(p.settings);
  return { data, log, saved: isDate(f.saved) ? new Date(f.saved as string) : null };
}

const reviewedAt = (c: Card): number => (c.last_review ? new Date(c.last_review).getTime() : 0);

/**
 * Puts a backup together with what is on this device, so restoring never loses anything: of two cards
 * for the same word the one reviewed last wins, finished lessons and stories add up. The backup's
 * settings are taken only on a device with nothing learned yet.
 */
export function mergeProgress(mine: ProgressData, myLog: readonly ReviewEntry[], theirs: Backup): { data: ProgressData; log: ReviewEntry[] } {
  const fresh = SKILLS.every(s => !Object.keys(mine.cards[s]).length) && !Object.keys(mine.path.done).length;
  const latest = (a: Record<string, number>, b: Record<string, number>) => {
    const out = { ...a };
    for (const [k, t] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, t);
    return out;
  };
  const cards = Object.fromEntries(SKILLS.map(s => {
    const out = { ...mine.cards[s] };
    for (const [id, c] of Object.entries(theirs.data.cards[s])) if (!out[id] || reviewedAt(c) > reviewedAt(out[id])) out[id] = c;
    return [s, out];
  })) as ProgressData['cards'];
  const done = latest(mine.path.done, theirs.data.path.done);
  const at = Object.fromEntries(Object.entries(mine.path.at).filter(([id]) => mine.path.done[id] || !done[id]));
  const seen = new Set<string>(), log: ReviewEntry[] = [];
  for (const e of [...myLog, ...theirs.log]) {
    const key = `${e.t}|${e.s}|${e.id}|${e.g}`;
    if (!seen.has(key)) { seen.add(key); log.push(e); }
  }
  log.sort((a, b) => a.t - b.t);
  return {
    data: { version: 3, cards, best: Math.max(mine.best, theirs.data.best), settings: fresh ? theirs.data.settings : mine.settings, path: { done, at }, read: latest(mine.read, theirs.data.read) },
    log
  };
}

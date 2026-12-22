import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';
import { WORDS } from '../../src/content/words';
import { Progress, MemoryStore, IndexedDbStore, type ProgressData } from '../../src/game/progress';
import { Rating } from '../../src/game/memory';

const t0 = new Date('2026-09-26T12:00:00Z');
const later = (min: number) => new Date(t0.getTime() + min * 60_000);
const id = (h: string) => WORDS.find(w => w.h === h)!.id;
const settle = () => new Promise(r => setTimeout(r, 40));
async function open(store: ConstructorParameters<typeof Progress>[0] = new MemoryStore()) {
  const p = new Progress(store, WORDS);
  await p.init(null, t0);
  return p;
}

describe('saved progress that cannot be opened', () => {
  it('is never written over after a failed load', async () => {
    const store = new MemoryStore();
    const before = await open(store);
    before.review('words', id('好'), Rating.Good, t0);
    await settle();
    const load = store.load.bind(store);
    store.load = () => Promise.reject(new Error('blocked'));
    const p = await open(store);
    expect(p.status).toBe('unread');
    p.review('words', id('水'), Rating.Good, t0);
    p.setMaxLevel(2);
    await settle();
    expect(Object.keys((await load() as ProgressData).cards.words)).toEqual([id('好')]);
    expect(await store.loadLog()).toHaveLength(1);
    await expect(p.restore(before.backup())).rejects.toThrow(/wasn’t restored/);
  });

  it('is left alone when a newer app saved it, or it is not progress at all', async () => {
    for (const [saved, status] of [[{ version: 4, cards: {} }, 'newer'], ['nonsense', 'unread'], [{ version: 3, cards: { words: { x: null } } }, 'unread']] as const) {
      const store = new MemoryStore(saved);
      const p = await open(store);
      expect(p.status).toBe(status);
      p.recordStreak(3);
      await settle();
      expect(await store.load()).toEqual(saved);
    }
  });

  it('keeps the cards when only the log is unreadable', async () => {
    const store = new MemoryStore();
    (await open(store)).review('words', id('好'), Rating.Good, t0);
    await settle();
    store.loadLog = () => Promise.reject(new Error('broken'));
    const p = await open(store);
    expect(p.status).toBe('ok');
    expect(p.card('words', id('好'))).toBeDefined();
  });

  it('says so when a save fails, and again when one works', async () => {
    const store = new MemoryStore();
    const p = await open(store);
    const seen: string[] = [];
    p.onChange = () => seen.push(p.status);
    const update = store.update.bind(store);
    store.update = () => Promise.reject(new Error('full'));
    p.recordStreak(1); await settle();
    store.update = update;
    p.recordStreak(2); await settle();
    expect(seen).toEqual(['unsaved', 'ok']);
    expect((await store.load() as ProgressData).best).toBe(2);
  });
});

describe('two tabs', () => {
  it('add to each other’s progress instead of replacing it', async () => {
    const a = await open(new IndexedDbStore('two-tabs')), b = await open(new IndexedDbStore('two-tabs'));
    a.review('words', id('好'), Rating.Good, t0); b.review('words', id('水'), Rating.Good, t0);
    a.completeLesson('hello-1', t0); b.setMaxLevel(2); a.recordStreak(9); b.recordStreak(4);
    await settle();
    const c = await open(new IndexedDbStore('two-tabs'));
    expect(Object.keys(c.cards('words')).sort()).toEqual([id('好'), id('水')].sort());
    expect(c.data.path.done['hello-1']).toBe(t0.getTime());
    expect(c.data.settings.maxLevel).toBe(2);
    expect(c.data.best).toBe(9);
    expect(c.log).toHaveLength(2);
  });

  it('hear about each other’s changes', async () => {
    const a = await open(new IndexedDbStore('linked')), b = await open(new IndexedDbStore('linked'));
    const ca = new BroadcastChannel('linked'), cb = new BroadcastChannel('linked');
    a.link(ca); b.link(cb);
    try {
      a.review('words', id('好'), Rating.Good, t0);
      await expect.poll(() => b.card('words', id('好'))?.reps).toBe(1);
      expect(b.log).toHaveLength(1);
    } finally { ca.close(); cb.close(); }
  });
});

describe('backups', () => {
  it('bring everything to a new device, settings included', async () => {
    const a = await open();
    a.review('words', id('好'), Rating.Good, t0); a.completeLesson('hello-1', t0); a.completeStory('s', t0);
    a.recordStreak(5); a.setNewPerDay(15); a.set({ sound: false });
    const b = await open(new IndexedDbStore('restore'));
    expect(await b.restore(a.backup(t0))).toEqual({ words: 1, lessons: 1 });
    const c = await open(new IndexedDbStore('restore'));
    expect(c.data).toEqual(a.data);
    expect(c.log).toEqual(a.log);
  });

  it('are added to what is here: the latest review of a word wins, nothing is lost, twice is the same as once', async () => {
    const a = await open(), b = await open();
    a.review('words', id('好'), Rating.Good, t0);
    a.review('words', id('水'), Rating.Good, later(30));
    a.setNewPerDay(20);
    b.review('words', id('好'), Rating.Good, later(10));
    b.review('words', id('水'), Rating.Again, later(5));
    b.review('listen', id('猫'), Rating.Good, t0);
    b.setLessonPlace('hello-1', { step: 'talk' });
    await b.restore(a.backup());
    await b.restore(a.backup());
    expect(b.card('words', id('好'))!.last_review).toEqual(later(10));
    expect(b.card('words', id('水'))!.last_review).toEqual(later(30));
    expect(b.card('listen', id('猫'))).toBeDefined();
    expect(b.data.settings.newPerDay).toBe(10);
    expect(b.data.path.at['hello-1']).toEqual({ step: 'talk' });
    expect(b.log).toHaveLength(5);
    expect(b.log.map(e => e.t)).toEqual(b.log.map(e => e.t).sort((x, y) => x - y));
  });

  it('are refused, changing nothing, when the file is something else or damaged', async () => {
    const p = await open();
    p.review('words', id('好'), Rating.Good, t0);
    const good = JSON.parse(p.backup()), before = structuredClone(p.data);
    const bad = (f: (x: any) => void) => { const x = structuredClone(good); f(x); return JSON.stringify(x); };
    for (const [text, why] of [
      ['not json', /isn’t a Squish backup/], ['{}', /isn’t a Squish backup/], ['null', /isn’t a Squish backup/],
      [bad(x => { x.progress.version = 4; }), /newer/],
      [bad(x => { x.progress.cards.words[id('好')].due = 'soon'; }), /damaged/],
      [bad(x => { x.log[0].g = 9; }), /damaged/]
    ] as [string, RegExp][]) await expect(p.restore(text)).rejects.toThrow(why);
    expect(p.data).toEqual(before);
  });

  it('take only settings the app knows', async () => {
    const p = await open();
    const f = JSON.parse(p.backup());
    f.progress.settings = { maxLevel: 99, ask: ['x'], style: 'neon', newPerDay: -4, pinyin: 7, practice: [1], appearance: 'x', wobble: 900, detail: 8 };
    await p.restore(JSON.stringify(f));
    expect(p.data.settings).toMatchObject({ maxLevel: 1, ask: ['meaning', 'pinyin', 'characters'], style: 'bubble', newPerDay: 0, pinyin: 1, practice: null, appearance: null, wobble: 100, detail: null });
  });
});

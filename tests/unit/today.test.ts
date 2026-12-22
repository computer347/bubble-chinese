import { describe, it, expect, vi, afterEach } from 'vitest';
import { QUIZ_WORDS } from '../../src/content/words';
import { PATH_ORDER } from '../../src/content/path';
import { mulberry32 } from '../../src/game/random';
import { Rating } from '../../src/game/memory';
import { Progress, MemoryStore } from '../../src/game/progress';
import { TodayMode, todayLeft } from '../../src/modes/today';
import { doneText } from '../../src/ui/shell';
import type { ModeContext } from '../../src/modes/mode';

const pool = QUIZ_WORDS.filter(w => w.level === 1);

async function setup() {
  const progress = new Progress(new MemoryStore(), QUIZ_WORDS);
  await progress.init(null);
  const ctx = {
    progress, pool: () => pool, practicePool: () => pool,
    voice: { hasClip: () => true, prime() {} }, hud: { forgot: { addEventListener() {} } }
  } as unknown as ModeContext;
  const mode = new TodayMode(ctx) as unknown as { choose(): { word: { id: string }; skill: 'words' | 'listen' } | null; heardPool(): typeof pool };
  return { progress, ctx, mode };
}

describe('Today', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('keeps to the daily limit and the path order, however many words are missed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const rng = mulberry32(11);
    for (let session = 0; session < 40; session++) {
      vi.setSystemTime(new Date(2026, 8, 26, 12));
      const { progress, ctx, mode } = await setup();
      const met: string[] = [];
      for (let n = 0; n < 300; n++) {
        const left = todayLeft(ctx, mode.heardPool());
        const next = mode.choose();
        if (!next) break;
        if (next.skill === 'words' && !progress.card('words', next.word.id)) {
          expect(left.fresh, 'a new word past the limit').toBeGreaterThan(0);
          met.push(next.word.id);
        }
        progress.review(next.skill, next.word.id, rng() < 0.35 ? Rating.Again : Rating.Good);
        vi.setSystemTime(Date.now() + 15_000);
      }
      expect(met.length).toBe(progress.data.settings.newPerDay);
      const order = met.map(id => PATH_ORDER.get(id)!);
      expect(order).toEqual(order.slice().sort((a, b) => a - b));
    }
  });

  it('says when the next reviews come back, once nothing is left', async () => {
    const { progress, ctx } = await setup();
    const now = new Date(2026, 8, 26, 12);
    progress.setNewPerDay(0);
    expect(todayLeft(ctx, [], now).next).toBeNull();
    const card = progress.review('words', pool[0].id, Rating.Good, now);
    const left = todayLeft(ctx, [], now);
    expect(left).toMatchObject({ due: 0, fresh: 0 });
    expect(left.next!.getTime()).toBe(card.due.getTime());
  });
});

describe('what Today says when nothing is left', () => {
  const now = new Date(2026, 8, 26, 12);
  it('gives the time of the next review when it is today, and tomorrow otherwise', () => {
    expect(doneText(new Date(2026, 8, 26, 12, 9, 30), now)).toContain('in 10 minutes');
    expect(doneText(new Date(2026, 8, 26, 12, 0, 20), now)).toContain('in 1 minute,');
    expect(doneText(new Date(2026, 8, 26, 18, 30), now)).toMatch(/at .*30/);
    expect(doneText(new Date(2026, 8, 27, 9), now)).toContain('Come back tomorrow');
    expect(doneText(null, now)).toContain('Come back tomorrow');
  });
});

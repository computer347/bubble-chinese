import { describe, it, expect } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error: a plain JavaScript build script
import { build, buildPath, buildWholePath } from '../../scripts/build-content.mjs';
import { PATH as path, LESSONS, lessonStates, lessonSteps, partOf, nextLesson, taughtThrough, PATH_ORDER } from '../../src/content/path';

const { words } = build();
const dir = 'tests/unit/fixtures';
/** Builds a path from the given course text, written to a fixture file. */
function pathFrom(name: string, text: string, sizes = [1, 20]) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.txt`), text);
  return buildPath(words, `${dir}/${name}.txt`, 1, sizes).path;
}
const unit = 'unit u | Test | 测试 | a topic\nlesson l1 | One\n';

describe('the course file', () => {
  it('builds lessons with words, dialogue and sentences to build', () => {
    const p = pathFrom('ok', `${unit}new 你好 再见\nsay A | 你好 ！ | Hello!\nsay B | 再见 ， {大卫=Dàwèi} ！ | Bye, David!\nbuild 你好/X 。 | Hello.\n`);
    const l = p.units[0].lessons[0];
    expect(l.words).toHaveLength(2);
    expect(l.dialogue[1].text).toBe('再见，大卫！');
    expect(l.dialogue[1].tokens[2]).toEqual({ name: '大卫', py: 'Dàwèi' });
    expect(l.builds[0].text).toBe('你好。');
  });

  it('keeps culture notes with their unit, and lessons to their size', () => {
    const p = pathFrom('notes', `unit u | Test | 测试 | a topic
note First paragraph.
note Second | with a bar.
lesson l1 | One
new 你好
say A | 你好 ！ | Hi
`);
    expect(p.units[0].notes).toEqual(['First paragraph.', 'Second | with a bar.']);
    expect(() => pathFrom('small', `${unit}new 你好
say A | 你好 ！ | Hi
`, [8, 12])).toThrow(/teaches 1 words; a lesson teaches 8–12/);
    expect(() => pathFrom('lateNote', `${unit}new 你好
say A | 你好 ！ | Hi
note Too late.
`)).toThrow(/culture note belongs to a unit, before its lessons/);
  });

  it('refuses a word used before it is taught', () => {
    expect(() => pathFrom('early', `${unit}new 你好\nsay A | 你好 ， 老师 ！ | Hello, teacher!\n`)).toThrow(/"老师" is used before it is taught/);
  });

  it('refuses a word taught twice, one never used, and words that are not HSK 1', () => {
    expect(() => pathFrom('twice', `${unit}new 你好\nsay A | 你好 ！ | Hi\nlesson l2 | Two\nnew 你好\nsay A | 你好 ！ | Hi\n`)).toThrow(/already taught in l1/);
    expect(() => pathFrom('unused', `${unit}new 你好 再见\nsay A | 你好 ！ | Hi\n`)).toThrow(/teaches "再见" but never uses it/);
    expect(() => pathFrom('notHsk', `${unit}new 你好 电冰箱\n`)).toThrow(/"电冰箱" is not an HSK word/);
    expect(() => pathFrom('level', `${unit}new 绿色\n`)).toThrow(/HSK 2, above this path's level 1/);
  });
});

describe('grammar cards and sentences to say', () => {
  const lesson = `${unit}new 我 很 好 也\nsay A | 我 很 好 。 | I'm fine.\n`;
  it('builds them, with other right answers', () => {
    const l = pathFrom('grammar', `${lesson}grammar Being fine | One. | Two.\nex 我 很 好 。 | I'm fine.\nex 我 也 很 好 。 | Me too.\nmake 我 也 很 好 。 | Me too. | 我 也 好 。\n`).units[0].lessons[0];
    expect(l.grammar).toMatchObject({ title: 'Being fine', text: ['One.', 'Two.'] });
    // the same line shares its recording wherever it is
    expect(l.grammar.examples[0].id).toBe(l.dialogue[0].id);
    expect(l.make[0].text).toBe('我也很好。');
    expect(l.make[0].also).toHaveLength(1);
  });
  it('refuses a card without examples, a second card, and words not yet taught', () => {
    expect(() => pathFrom('noex', `${lesson}make 我 也 好 。 | x\ngrammar A | b\nex 我 好 。 | x\n`)).toThrow(/needs at least two examples/);
    expect(() => pathFrom('two', `${lesson}grammar A | b\ngrammar C | d\n`)).toThrow(/already has a grammar card/);
    expect(() => pathFrom('earlyMake', `${lesson}make 你 好 。 | x\n`)).toThrow(/"你" is used before it is taught/);
    expect(() => pathFrom('strayEx', `${lesson}ex 我 好 。 | x\n`)).toThrow(/must follow a "grammar" line/);
  });
});

describe('the course file, for words and orders with more than one form', () => {
  it('takes other valid orders for a sentence, and refuses ones that are not', () => {
    const text = (alt: string) => `${unit}new 我 明天 来\nbuild 我/S 明天/T 来/V 。 | I'm coming tomorrow. | ${alt}\n`;
    expect(pathFrom('alt', text('T S V')).units[0].lessons[0].builds[0].alt).toEqual(['T S V']);
    expect(() => pathFrom('altBad', text('T S O'))).toThrow(/not another order of S T V/);
    expect(() => pathFrom('altSame', text('S T V'))).toThrow(/not another order/);
  });

  it('carries on from the level before: its words are known, and are not taught again', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'l2.txt'), 'unit v | Next | 下一个 | t\nlesson m1 | Two\nnew 绿色 过=guo 过\nsay A | 我 去 过=guo ， 过 生日 。 | x\n'.replace('生日', '来'));
    const before = pathFrom('l1', `${unit}new 我 去 来\nsay A | 我 去 。 | I go\nsay A | 来 。 | Come\n`);
    const p = () => buildPath(words, `${dir}/l2.txt`, 2, [1, 9], before).path;
    expect(p).toThrow(/teaches "绿色" but never uses it/);
    writeFileSync(join(dir, 'l2.txt'), 'unit v | Next | 下一个 | t\nlesson m1 | Two\nnew 过=guo 过\nsay A | 我 去 过=guo ， 过 来 。 | x\nbuild 我/S 去+过=guo/V 。 | I have been.\n');
    const l = p().units[0].lessons[0];
    expect(l.words).toEqual(['过|guo', '过|guò']);
    expect(l.dialogue[0].tokens.map((t: { py?: string }) => t.py)).toEqual(['wǒ', 'qù', 'guo', undefined, 'guò', 'lái', undefined]);
    expect(l.builds[0]).toMatchObject({ text: '我去过。', py: ['wǒ', 'qù', 'guo'] });
    writeFileSync(join(dir, 'l2.txt'), 'unit v | Next | 下一个 | t\nlesson m1 | Two\nnew 我\n');
    expect(p).toThrow(/already taught in l1/);
  });
});

describe('the path', () => {
  const lessons = path.units.flatMap(u => u.lessons);
  it('covers every topic area with a unit, and teaches each word once', () => {
    expect(path.units.filter(u => u.level === 1).length).toBe(15);
    const ids = lessons.flatMap(l => l.words);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('teaches every word of the levels it covers, HSK 1 first', () => {
    expect(lessons.flatMap(l => l.words).length).toBe(words.length);
    const levels = path.units.map(u => u.level);
    expect(levels).toEqual(levels.slice().sort());
    expect(buildWholePath(words).path.units.length).toBe(path.units.length);
  });
  it('gives every drafted lesson about ten new words, a dialogue and English for every line', () => {
    for (const u of path.units) if (u.lessons.length) expect(u.notes.length, `${u.id} culture note`).toBeGreaterThan(0);
    for (const l of lessons) {
      expect(l.words.length, l.id).toBeGreaterThanOrEqual(8);
      expect(l.words.length, l.id).toBeLessThanOrEqual(12);
      expect(l.dialogue.length, l.id).toBeGreaterThan(1);
      for (const d of l.dialogue) expect(d.en, `${l.id} ${d.text}`).toBeTruthy();
    }
  });
});

describe('lesson order', () => {
  it('opens one lesson at a time, the first not yet done', () => {
    const ids = LESSONS.map(x => x.lesson.id);
    expect([...lessonStates({}).values()]).toEqual(['open', ...ids.slice(1).map(() => 'locked')]);
    const s = lessonStates({ [ids[0]]: 1 });
    expect(s.get(ids[0])).toBe('done');
    expect(s.get(ids[1])).toBe('open');
    expect(s.get(ids[2])).toBe('locked');
    expect(nextLesson({ [ids[0]]: 1 })!.lesson.id).toBe(ids[1]);
    expect(nextLesson(Object.fromEntries(ids.map(id => [id, 1])))).toBeNull();
  });

  it('knows which words each lesson may use, and where each word is taught', () => {
    expect(taughtThrough(0)).toEqual(LESSONS[0].lesson.words);
    expect(taughtThrough(1)).toHaveLength(LESSONS[0].lesson.words.length + LESSONS[1].lesson.words.length);
    expect(PATH_ORDER.get(LESSONS[1].lesson.words[0])).toBe(1);
  });
});

describe('the steps of a lesson', () => {
  const { lesson } = LESSONS[0];
  const steps = lessonSteps(lesson, { note: true, quiz: 2 });
  it('meets and pops the words in two halves, with a rest after each, then uses them', () => {
    expect(steps.map(s => s.id)).toEqual(['note', ...[0, 1, 2, 3, 4].map(i => `meet-${i}`), 'pop-0', 'rest-0', ...[5, 6, 7, 8, 9].map(i => `meet-${i}`), 'pop-1', 'rest-1',
      'grammar', 'talk', 'quiz-0', 'quiz-1', 'read', 'build-0', 'build-1', 'build-2', 'build-3', 'make-0', 'make-1', 'check']);
    expect(new Set(steps.map(s => s.id)).size).toBe(steps.length);
  });
  it('says which part a place is in, and starts over when the step is gone', () => {
    expect([partOf(lesson, 'meet-2'), partOf(lesson, 'pop-1'), partOf(lesson, 'talk'), partOf(lesson, 'gone')]).toEqual([1, 2, 3, 1]);
  });
  it('meets every word of every lesson once', () => {
    for (const { lesson: l } of LESSONS) expect(lessonSteps(l, { note: false, quiz: 2 }).filter(s => s.kind === 'meet').map(s => s.n)).toEqual(l.words.map((_, i) => i));
  });
});

import { describe, it, expect } from 'vitest';
import { LESSONS, type MakeSentence, type Token } from '../../src/content/path';
import { WORDS, type Word } from '../../src/content/words';
import { TONE_ROWS, TONE_PAIRS, TONE_QUIZ, TONE_QUESTIONS, LETTERS, SOUND_PAIRS } from '../../src/content/sounds';
import { STORIES } from '../../src/content/stories';
import { checkSaid } from '../../src/game/say';
import { untoned } from '../../src/game/pinyin';
import { markedTones } from '../../src/game/listening';
import audio from '../../src/content/generated/audio.json';

const byId = new Map(WORDS.map(w => [w.id, w]));
const word = (id: string): Word => byId.get(id)!;
const all = LESSONS.flatMap(x => x.lesson.make.map(m => ({ m, lesson: x.lesson.id })));
const find = (text: string): MakeSentence => all.find(x => x.m.text === text)!.m;
const check = (input: string, text: string) => checkSaid(input, find(text), word);
const zh = (tokens: readonly Token[]) => tokens.map(t => ('p' in t ? t.p : 'id' in t ? word(t.id).h : t.name)).join('');
const py = (tokens: readonly Token[], plain = false) => tokens.map(t => ('p' in t ? t.p : plain ? untoned(t.py) : t.py)).join(' ');

describe('a sentence said in Chinese', () => {
  it('takes characters, with or without punctuation and spaces', () => {
    for (const s of ['我也很好。', '我也很好', ' 我 也 很好 ！']) expect(check(s, '我也很好。')).toBe('right');
    expect(check('我很好', '我也很好。')).toBe('wrong');
    expect(check('很我也好', '我也很好。')).toBe('wrong');
  });
  it('takes pinyin: no tones, marks or numbers', () => {
    for (const s of ['wo ye hen hao', 'Wǒ yě hěn hǎo.', 'wo3 ye3 hen3 hao3', 'woyehenhao']) expect(check(s, '我也很好。')).toBe('right');
    expect(check('wo ye hen', '我也很好。')).toBe('wrong');
  });
  it('says so when the sounds are right and a tone is not', () => {
    expect(check('wǒ yě hèn hǎo', '我也很好。')).toBe('tones');
  });
  it('takes 不 as written and as said', () => {
    expect(check('wo3men bu2 shi4 xue2sheng', '我们不是学生。')).toBe('right');
    expect(check('wǒmen bù shì xuésheng', '我们不是学生。')).toBe('right');
  });
  it('minds a wrong tone, not one left out', () => {
    expect(check('wǒ ye hen hǎo', '我也很好。')).toBe('right');
    expect(check('wǒ ye hen háo', '我也很好。')).toBe('tones');
  });
  it('takes other right answers, and words that mean the same', () => {
    expect(check('她是我同学', '她是我的同学。')).toBe('right');
    expect(check('请问，商店在哪里？', '请问，商店在哪儿？')).toBe('right');
    expect(check('qingwen shangdian zai nali', '请问，商店在哪儿？')).toBe('right');
    expect(check('你在哪里学习汉语', '你在哪儿学中文？')).toBe('right');
  });
  it('takes numbers written in digits', () => {
    expect(check('飞机要飞12个小时', '飞机要飞十二个小时。')).toBe('right');
    expect(check('我上午9点10分去商店', '我上午九点十分去商店。')).toBe('right');
    expect(check('我认识2个老师', '我认识两个老师。')).toBe('right');
    expect(check('我认识3个老师', '我认识两个老师。')).toBe('wrong');
    expect(check('我认识二个老师', '我认识两个老师。')).toBe('wrong');
  });
  it('takes 没 for 没有, 和 for 跟, and 边 for 面', () => {
    expect(check('我没去过中国', '我没有去过中国。')).toBe('right');
    expect(check('wo mei qu guo zhongguo', '我没有去过中国。')).toBe('right');
    expect(check('我想和你一起去商店', '我想跟你一起去商店。')).toBe('right');
    expect(check('药店后边有一个奶茶店', '药店后面有一个奶茶店。')).toBe('right');
  });
  it('refuses nothing, and anything that is not an answer', () => {
    for (const s of ['', '   ', '?!', 'hello']) expect(check(s, '我也很好。')).toBe('wrong');
  });
  it('accepts every answer in the course, however it is typed', () => {
    for (const { m, lesson } of all) for (const a of [m.tokens, ...(m.also ?? [])]) {
      expect(checkSaid(zh(a), m, word), `${lesson} ${zh(a)}`).toBe('right');
      expect(checkSaid(py(a), m, word), `${lesson} ${py(a)}`).toBe('right');
      expect(checkSaid(py(a, true), m, word), `${lesson} ${py(a, true)}`).toBe('right');
    }
  });
});

describe('what every lesson has', () => {
  it('explains one point of grammar with examples, and asks for sentences', () => {
    for (const { lesson: l } of LESSONS) {
      expect(l.grammar, l.id).toBeTruthy();
      expect(l.grammar!.examples.length, l.id).toBeGreaterThanOrEqual(2);
      expect(l.make.length, l.id).toBeGreaterThanOrEqual(2);
    }
  });
  it('brings most words back in a later lesson or story', () => {
    const last = new Map<string, number>();
    LESSONS.forEach(({ lesson: l }, i) => {
      for (const t of [...l.dialogue, ...l.grammar!.examples, ...l.make].flatMap(d => d.tokens)) if ('id' in t) last.set(t.id, i);
      for (const id of l.builds.flatMap(b => b.chunks.flatMap(c => c.words))) last.set(id, i);
    });
    for (const s of STORIES) {
      const at = LESSONS.findIndex(x => x.lesson.id === s.after);
      // a story opens after its lesson, so it counts as later
      if (at >= 0) for (const id of s.words) last.set(id, Math.max(last.get(id) ?? 0, at + 0.5));
    }
    // the final lessons have little after them
    const early = LESSONS.slice(0, 40).flatMap((x, i) => x.lesson.words.map(id => ({ id, i })));
    const gone = early.filter(x => last.get(x.id)! <= x.i);
    expect(gone.length / early.length).toBeLessThan(0.12);
  });
});

describe('sounds and tones', () => {
  const ids = [...TONE_ROWS.map(t => t.word), ...TONE_PAIRS.flat(), ...Object.values(TONE_QUIZ).flat(), ...LETTERS.map(l => l.word), ...SOUND_PAIRS.flat(), '你好|nǐhǎo', '不客气|búkèqi'];
  it('uses only recorded words', () => {
    for (const id of ids) { expect(byId.has(id), id).toBe(true); expect((audio as Record<string, unknown>)[id], id).toBeTruthy(); }
  });
  it('files each word under its tone', () => {
    for (const t of TONE_ROWS) expect(markedTones(word(t.word).p)).toEqual([t.tone]);
    for (const [tone, list] of Object.entries(TONE_QUIZ)) for (const id of list) expect(markedTones(word(id).p), id).toEqual([+tone]);
    for (const list of Object.values(TONE_QUIZ)) expect(list.length).toBeGreaterThanOrEqual(2);
    expect(TONE_QUESTIONS).toBeLessThanOrEqual(8);
  });
  it('pairs words with the same letters and different tones', () => {
    for (const [a, b] of TONE_PAIRS) { expect(untoned(word(a).p)).toBe(untoned(word(b).p)); expect(word(a).p).not.toBe(word(b).p); }
  });
});

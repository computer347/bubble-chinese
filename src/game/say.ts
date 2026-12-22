import type { Token, MakeSentence } from '../content/path';
import { normalizePinyin, untoned } from './pinyin';

/** right: a right answer; tones: typed in pinyin, the right sounds with a tone wrong; wrong: anything else. */
export type SayResult = 'right' | 'tones' | 'wrong';

/** Words that say the same thing here, so either is accepted: the first is what the others are read as. */
const SAME: readonly (readonly [string, string][])[] = [
  [['哪儿', 'nǎr'], ['哪里', 'nǎli'], ['哪里', 'nǎlǐ']],
  [['那儿', 'nàr'], ['那里', 'nàli'], ['那里', 'nàlǐ']],
  [['这儿', 'zhèr'], ['这里', 'zhèli'], ['这里', 'zhèlǐ']],
  [['汉语', 'hànyǔ'], ['中文', 'zhōngwén']],
  [['学', 'xué'], ['学习', 'xuéxí']],
  [['你', 'nǐ'], ['您', 'nín']],
  [['谁', 'shéi'], ['谁', 'shuí']],
  [['星期天', 'xīngqītiān'], ['星期日', 'xīngqīrì']],
  [['面条', 'miàntiáo'], ['面条儿', 'miàntiáor']],
  [['好玩', 'hǎowán'], ['好玩儿', 'hǎowánr']],
  [['一点', 'yìdiǎn'], ['一点儿', 'yìdiǎnr']],
  [['有点', 'yǒudiǎn'], ['有点儿', 'yǒudiǎnr'], ['有一点', 'yǒuyìdiǎn'], ['有一点儿', 'yǒuyìdiǎnr']],
  [['一会', 'yíhuì'], ['一会儿', 'yíhuìr']],
  [['小孩', 'xiǎohái'], ['小孩儿', 'xiǎoháir']],
  [['和', 'hé'], ['跟', 'gēn']],
  [['没', 'méi'], ['没有', 'méiyǒu']],
  [['前面', 'qiánmiàn'], ['前边', 'qiánbian']],
  [['后面', 'hòumiàn'], ['后边', 'hòubian']],
  [['里面', 'lǐmiàn'], ['里边', 'lǐbian']],
  [['外面', 'wàimiàn'], ['外边', 'wàibian']],
  [['上面', 'shàngmiàn'], ['上边', 'shàngbian']],
  [['下面', 'xiàmiàn'], ['下边', 'xiàbian']]
];

const HANZI = /[\u3400-\u9fff]/;
/** Digits people type for numbers, as Chinese writes them. */
const DIGITS = '零一二三四五六七八九';
/** A whole number up to 9999 in characters: 12 → 十二, 150 → 一百五十. */
function numeral(n: number): string {
  if (n < 10) return DIGITS[n];
  if (n > 9999) return [...String(n)].map(d => DIGITS[+d]).join('');
  let s = '', gap = false;
  for (const [unit, name] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']] as const) {
    const d = Math.floor(n / unit) % 10;
    if (d) { s += (gap ? '零' : '') + DIGITS[d] + name; gap = false; } else if (s) gap = true;
  }
  return s.replace(/^一十/, '十');
}
/** Only the characters, each word read as the first of its group. */
function canonical(zh: string): string {
  let s = [...zh].filter(c => HANZI.test(c)).join('');
  for (const group of SAME) for (const [h] of group.slice(1)) if (h !== group[0][0]) s = s.replaceAll(h, group[0][0]);
  return s;
}

const typedPinyin = (s: string): string => normalizePinyin(s.replace(/[^\p{L}\p{N}\p{M}\s:]/gu, ' '));

/** Every way to type an answer in pinyin: its words as said or as in the dictionary, and words that mean the same. */
function pinyinForms(tokens: readonly Token[], word: (id: string) => { h: string; p: string }): string[] {
  let out = [''];
  for (const t of tokens) {
    if ('p' in t) continue;
    const options = new Set<string>([normalizePinyin(t.py)]);
    if ('id' in t) {
      const w = word(t.id);
      options.add(normalizePinyin(w.p));
      for (const group of SAME) if (group.some(([h]) => h === w.h)) for (const [, p] of group) options.add(normalizePinyin(p));
    }
    out = out.flatMap(s => [...options].map(o => s + o));
  }
  return out;
}

/** The same letters, and every tone typed is the right one. */
function agrees(got: string, want: string): boolean {
  const g = [...got], w = [...want];
  return g.length === w.length && g.every((c, i) => c === w[i] || c === untoned(w[i]));
}

/**
 * Checks a sentence said in Chinese, typed in characters or in pinyin (with or without tones: marks
 * or numbers). Punctuation, spaces and capitals don't count.
 */
export function checkSaid(input: string, s: MakeSentence, word: (id: string) => { h: string; p: string }): SayResult {
  const answers = [s.tokens, ...(s.also ?? [])];
  if (HANZI.test(input)) {
    // "2个" may be 二 or 两, so with digits the two count as the same
    const digits = /\d/.test(input), read = (zh: string) => { const s = canonical(zh); return digits ? s.replaceAll('两', '二') : s; };
    const got = read(input.replace(/\d+/g, n => numeral(+n)));
    return answers.some(a => read(a.map(t => ('p' in t ? '' : 'id' in t ? word(t.id).h : t.name)).join('')) === got) ? 'right' : 'wrong';
  }
  const got = typedPinyin(input);
  if (!got) return 'wrong';
  const forms = answers.flatMap(a => pinyinForms(a, word));
  // a tone left out is fine (many second syllables are light anyway); a tone typed should be right
  if (forms.some(f => agrees(got, f))) return 'right';
  return forms.some(f => untoned(f) === untoned(got)) ? 'tones' : 'wrong';
}

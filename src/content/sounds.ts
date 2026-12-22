/**
 * The introduction to pinyin and tones. Every sound in it is a recorded HSK 1 word, named by its
 * characters and pinyin (its id in the word list).
 */
export const TONE_ROWS: readonly { tone: number; name: string; how: string; word: string }[] = [
  { tone: 1, name: 'First tone', how: 'High and level, like holding a note.', word: '歌|gē' },
  { tone: 2, name: 'Second tone', how: 'Rising, like asking “what?”', word: '国|guó' },
  { tone: 3, name: 'Third tone', how: 'Low, dipping, sometimes rising at the end.', word: '买|mǎi' },
  { tone: 4, name: 'Fourth tone', how: 'Falling sharply, like a firm “no!”', word: '卖|mài' }
];

/** Pairs that differ by their tone alone (or nearly). */
export const TONE_PAIRS: readonly (readonly [string, string])[] = [['买|mǎi', '卖|mài'], ['千|qiān', '钱|qián'], ['学|xué', '雪|xuě'], ['水|shuǐ', '睡|shuì']];

/** Words to tell the tone of by ear: a few of each tone, one syllable each. */
export const TONE_QUIZ: Readonly<Record<number, readonly string[]>> = {
  1: ['歌|gē', '千|qiān', '喝|hē', '书|shū'],
  2: ['国|guó', '钱|qián', '学|xué', '茶|chá'],
  3: ['买|mǎi', '水|shuǐ', '雪|xuě', '写|xiě'],
  4: ['卖|mài', '睡|shuì', '叫|jiào', '菜|cài']
};
/** The tones asked about, in a fixed mix: each at least once. */
export const TONE_QUESTIONS = 6;

/** Letters that don't sound the way an English reader expects. */
export const LETTERS: readonly { letters: string; how: string; word: string }[] = [
  { letters: 'q', how: 'like “ch” in “cheese”, tongue forward', word: '七|qī' },
  { letters: 'x', how: 'between “s” and “sh”, lips spread', word: '小|xiǎo' },
  { letters: 'c', how: 'like “ts” in “cats”', word: '菜|cài' },
  { letters: 'z', how: 'like “ds” in “beds”', word: '早|zǎo' },
  { letters: 'zh', how: 'like “j” in “job”, tongue curled back', word: '找|zhǎo' },
  { letters: 'r', how: 'between “r” and the “s” in “measure”', word: '热|rè' },
  { letters: 'ü', how: 'say “ee” with round lips; written u after j, q, x and y', word: '女|nǚ' },
  { letters: 'i', how: 'after z, c, s, zh, ch, sh and r, not “ee”: just hold the consonant', word: '四|sì' }
];

/** Words that sound close: which one was it? */
export const SOUND_PAIRS: readonly (readonly [string, string])[] = [['四|sì', '是|shì'], ['小|xiǎo', '少|shǎo'], ['七|qī', '吃|chī'], ['早|zǎo', '找|zhǎo']];

/** Where finishing it is kept, beside the lessons. */
export const SOUNDS_ID = 'sounds';

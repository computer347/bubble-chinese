import data from './generated/path.json';
import type { Chunk } from './sentences';

/** A word in a dialogue line: an HSK word (with its pinyin as said here), a name, or punctuation. */
export type Token = { id: string; py: string } | { name: string; py: string } | { p: string };

/** A line of a lesson's dialogue; its id names its recording (shared by lines with the same text). */
export interface DialogueLine { id: string; who: string; en: string; text: string; tokens: Token[] }

/** A sentence to put in order: its chunks are the tiles. */
export interface BuildSentence { id: string; text: string; en: string; pattern: string; chunks: Chunk[]; punct: { at: number; p: string }[]; py: string[];
  /** Other valid orders, as role patterns ("T S V"). */
  alt?: string[] }

/** A line of Chinese outside a dialogue; its id names its recording, shared with any line of the same text. */
export interface SpokenLine { id: string; en: string; text: string; tokens: Token[] }

/** The one point of grammar a lesson explains, with examples. */
export interface Grammar { title: string; text: string[]; examples: SpokenLine[] }

/** A sentence to say in Chinese from its English; `also` are other right answers. */
export interface MakeSentence extends SpokenLine { also?: Token[][] }

export interface Lesson { id: string; title: string; words: string[]; dialogue: DialogueLine[]; builds: BuildSentence[]; grammar?: Grammar; make: MakeSentence[] }

export interface Unit { id: string; level: number; title: string; zh: string; topic: string; notes: string[]; lessons: Lesson[] }

/**
 * The path, built from data/content/path-hsk*.txt by scripts/build-content.mjs: units of lessons,
 * each teaching about ten words with a dialogue and sentences to build; HSK 1, then HSK 2.
 */
export const PATH: { units: Unit[] } = data as unknown as { units: Unit[] };

/** Every lesson in path order, with its unit. */
export const LESSONS: readonly { lesson: Lesson; unit: Unit; index: number }[] =
  PATH.units.flatMap(unit => unit.lessons.map(lesson => ({ lesson, unit }))).map((x, index) => ({ ...x, index }));

export type LessonState = 'done' | 'open' | 'locked';

/** Lessons open one at a time: the first not yet done is open, those after it are locked. */
export function lessonStates(done: Readonly<Record<string, number>>): Map<string, LessonState> {
  const out = new Map<string, LessonState>();
  let open = false;
  for (const { lesson } of LESSONS) {
    if (done[lesson.id]) out.set(lesson.id, 'done');
    else if (!open) { out.set(lesson.id, 'open'); open = true; }
    else out.set(lesson.id, 'locked');
  }
  return out;
}

/** The lesson to do next, or null when every drafted lesson is done. */
export const nextLesson = (done: Readonly<Record<string, number>>) => LESSONS.find(x => !done[x.lesson.id]) ?? null;

/** Where each word is taught on the path (its lesson's position); words not on the path are absent. */
export const PATH_ORDER: ReadonlyMap<string, number> = new Map(LESSONS.flatMap(x => x.lesson.words.map(id => [id, x.index] as const)));

/** Words taught up to and including a lesson: the lesson's own, and every earlier one's. */
export const taughtThrough = (index: number): string[] => LESSONS.filter(x => x.index <= index).flatMap(x => x.lesson.words);

/** Parts of a lesson: two halves of its new words, then using them. Each is a good place to stop. */
export const LESSON_PARTS = 3;

/**
 * One step of a lesson. `id` is how a place in a lesson is remembered; `n` is the word, half,
 * question or sentence it is about.
 */
export interface LessonStep { id: string; kind: 'note' | 'meet' | 'pop' | 'rest' | 'grammar' | 'talk' | 'quiz' | 'read' | 'build' | 'make' | 'check'; n: number; part: number }

/**
 * A lesson as steps: the unit's note (on its first lesson), then half the new words met and popped,
 * a rest, the other half, a rest, and last using them: the grammar card, the dialogue without its
 * English, questions on it, the dialogue again with its English, sentences to put in order, sentences
 * to say, and the checkpoint.
 */
export function lessonSteps(lesson: Pick<Lesson, 'words' | 'builds' | 'grammar' | 'make'>, o: { note: boolean; quiz: number }): LessonStep[] {
  const out: LessonStep[] = [];
  const add = (kind: LessonStep['kind'], n: number, part: number, id = `${kind}-${n}`) => out.push({ id, kind, n, part });
  if (o.note) add('note', 0, 1, 'note');
  const half = Math.ceil(lesson.words.length / 2);
  for (const [k, from, to] of [[0, 0, half], [1, half, lesson.words.length]]) {
    for (let i = from; i < to; i++) add('meet', i, k + 1);
    add('pop', k, k + 1);
    add('rest', k, k + 1);
  }
  if (lesson.grammar) add('grammar', 0, 3, 'grammar');
  add('talk', 0, 3, 'talk');
  for (let i = 0; i < o.quiz; i++) add('quiz', i, 3);
  add('read', 0, 3, 'read');
  lesson.builds.forEach((_, i) => add('build', i, 3));
  lesson.make.forEach((_, i) => add('make', i, 3));
  add('check', 0, 3, 'check');
  return out;
}

/** The part of a lesson a remembered step is in (1 when the step is no longer there). */
export const partOf = (lesson: Lesson, step: string): number => lessonSteps(lesson, { note: true, quiz: 2 }).find(s => s.id === step)?.part ?? 1;

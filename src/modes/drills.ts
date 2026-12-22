import type { Word } from '../content/words';
import { makeQuestions, kindOf, type Question } from '../game/questions';
import { shuffle } from '../game/random';
import { MAX_LAYERS } from '../bubble/bubble';
import { LayeredMode, type NextBubble } from './layered';

/** Where a lesson's drill stands, and what to do when it ends. */
interface DrillSetup {
  /** The drill's words; distractors come from `bank`, the words taught so far. */
  words: Word[];
  bank: Word[];
  label: { en: string; zh: string; py: string };
  /** A word's bubble was popped; these are left. */
  popped?(left: Word[]): void;
  done(): void;
}

/**
 * Questions for a word from the words taught so far, so a lesson's options are words you have met.
 * Early in the path there may be too few of them for four distinct options; then the full list helps out.
 */
function lessonQuestions(w: Word, bank: readonly Word[], pool: readonly Word[]): Question[] {
  const qs = makeQuestions(w, bank);
  return qs.every(q => q.choices.length === 4) ? qs : makeQuestions(w, pool);
}

/**
 * A lesson's pop step: one bubble per new word, back to back, no slip in between. Each bubble is a
 * review in the `words` skill, which is how the path's words join Today.
 */
export class DrillMode extends LayeredMode {
  protected readonly skill = 'words' as const;
  protected slipAfter = false;
  private setup: DrillSetup | null = null;
  private toPlay: Word[] = [];

  /** Starts a drill over these words. */
  run(setup: DrillSetup): void {
    this.setup = setup;
    this.toPlay = shuffle(setup.words.slice());
    this.start();
  }

  protected choose(): NextBubble | null {
    const word = this.toPlay.shift();
    return word ? { word, skill: 'words' } : null;
  }

  protected makeQuestions(w: Word, bank: readonly Word[]): Question[] { return lessonQuestions(w, this.setup?.bank ?? bank, bank); }
  protected label() { return this.setup?.label ?? null; }
  protected onPopped(): void { this.setup?.popped?.(this.toPlay.slice()); }
  protected finish(): void { const done = this.setup?.done; this.stop(); this.setup = null; done?.(); }
  /** How many bubbles are left, the one on screen included. */
  get left(): number { return this.toPlay.length + (this.word ? 1 : 0); }
}

/** Words in one bubble of a test: one fewer than a bubble's most layers, so "I forgot" has room to add one. */
const TEST_WORDS = MAX_LAYERS - 1;

/** What a checkpoint or a test asks about. */
interface CheckSetup extends DrillSetup {
  /** Ask about every word, over as many bubbles as it takes, rather than up to six in one bubble. */
  all?: boolean;
}

/**
 * Bubbles with a layer per word, each layer asking one thing about its word: a lesson's checkpoint
 * (one bubble, up to six of its words), or the test that skips lessons (every word of them).
 * It is a test, not a review: a lesson's drill already counted.
 */
export class CheckpointMode extends LayeredMode {
  protected readonly skill = 'words' as const;
  protected slipAfter = false;
  protected records = false;
  private setup: CheckSetup | null = null;
  /** The bubbles: each one's words. */
  private rounds: Word[][] = [];
  private at = 0;
  /** Words answered wrong or forgotten, by id. */
  readonly missed = new Set<string>();

  run(setup: CheckSetup): void {
    this.setup = setup;
    const words = shuffle(setup.words.slice());
    this.rounds = [];
    if (setup.all) for (let i = 0; i < words.length; i += TEST_WORDS) this.rounds.push(words.slice(i, i + TEST_WORDS));
    else this.rounds.push(words.slice(0, MAX_LAYERS));
    this.at = 0;
    this.missed.clear();
    this.start();
  }

  /** A bubble stands for its first word; its layers are about all of its round. */
  protected choose(): NextBubble | null {
    const round = this.rounds[this.at++];
    return round ? { word: round[0], skill: 'words' } : null;
  }

  /** One question for each word of the bubble's round, of a kind the learner asks about, in random order. */
  protected makeQuestions(first: Word, pool: readonly Word[]): Question[] {
    const s = this.setup!, kinds = this.ctx.progress.data.settings.ask;
    return (this.rounds.find(r => r[0] === first) ?? [first]).map(w => {
      const options = lessonQuestions(w, s.bank, pool).filter(q => kinds.includes(kindOf(q.type)));
      return { ...options[Math.floor(Math.random() * options.length)], word: w.id };
    });
  }

  private wordOf(q: Question): Word | undefined { return this.setup?.words.find(x => x.id === q.word); }

  /** "I forgot" asks the same word again, not the bubble's first word. */
  protected remake(q: Question, _w: Word, pool: readonly Word[]): Question | undefined {
    const w = this.wordOf(q);
    return w ? { ...lessonQuestions(w, this.setup!.bank, pool).find(x => x.type === q.type)!, word: w.id } : undefined;
  }

  protected onWrong(q: Question): void { if (q.word) this.missed.add(q.word); }
  /** Says the word asked about (not the bubble's first word), except on the characters' own layer. */
  protected onForgot(q: Question): void {
    const w = this.wordOf(q);
    if (!w) return;
    this.missed.add(w.id);
    if (q.type !== 0) this.ctx.voice.say(w);
  }
  protected label() { return this.setup?.label ?? null; }
  protected finish(): void { const done = this.setup?.done; this.stop(); this.setup = null; done?.(); }
}

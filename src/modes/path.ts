import { gsap } from 'gsap';
import { WORDS, type Word } from '../content/words';
import { PATH, LESSONS, LESSON_PARTS, lessonSteps, taughtThrough, type Lesson, type Unit, type Token, type BuildSentence, type MakeSentence, type SpokenLine } from '../content/path';
import { shuffle } from '../game/random';
import { LessonCard, type CardResult } from '../ui/lessoncard';
import { DrillMode, CheckpointMode } from './drills';
import { StrokeBox, hanziOf, strokeColors } from '../ui/strokes';
import { Rating } from '../game/memory';
import { validOrders } from '../game/plug';
import { checkSaid } from '../game/say';
import { SOUNDS_ID } from '../content/sounds';
import { soundsCards } from './sounds';
import type { LayeredMode } from './layered';
import type { Sentence } from '../content/sentences';
import type { Mode, ModeContext } from './mode';
import type { StartArg } from '../ui/shell';

const byId = new Map(WORDS.map(w => [w.id, w]));
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), { className: cls, textContent: text });
const zhEl = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text: string) => { const e = el(tag, cls, text); e.lang = 'zh-Hans'; return e; };

/** Words that may be missed in a lesson when testing out of it. */
const TEST_SLIPS = 1;

/** Where the path mode is, for the end-to-end tests. */
export interface PathStatus { screen: 'card' | 'drill' | 'checkpoint' | 'none'; step: string; lesson: string | null }

/**
 * The path's lesson player (the map itself is drawn in the Path tab). A lesson runs as a series of steps:
 * the unit's culture note (on its first lesson), meeting and popping the new words in two halves
 * (each pop a review, so the words join Today), a point of grammar, the dialogue without its English,
 * two questions on it, the dialogue with its English, putting sentences in order, saying sentences in
 * Chinese from their English, and a checkpoint bubble with a layer per word. Leaving keeps the place.
 */
export class PathMode implements Mode {
  private readonly drill: DrillMode;
  private readonly checkpoint: CheckpointMode;
  private readonly card: LessonCard;
  /** Bumped whenever a lesson is left, so a lesson still awaiting a card gives up quietly. */
  private run = 0;
  private active: LayeredMode | null = null;
  private status: PathStatus = { screen: 'none', step: '', lesson: null };

  constructor(private readonly ctx: ModeContext) {
    this.drill = new DrillMode(ctx);
    this.checkpoint = new CheckpointMode(ctx);
    this.card = new LessonCard(ctx.stage.reduceMotion);
  }

  /** Opens a lesson, its Write side lesson, or a unit's culture note. */
  start(arg?: unknown): void {
    const a = arg as StartArg | undefined;
    if (a?.kind === 'lesson') void this.lesson(a.index, !!a.again);
    else if (a?.kind === 'test') void this.test(a.unit);
    else if (a?.kind === 'write') void this.write(a.index);
    else if (a?.kind === 'note') void this.noteOnly(a.unit);
    else if (a?.kind === 'sounds') void this.sounds();
    else this.back();
  }

  stop(): void {
    this.run++;
    this.active?.stop();
    this.active = null;
    this.card.hide();
    this.ctx.hud.modeLabel(null);
    this.status = { screen: 'none', step: '', lesson: null };
  }

  key(e: KeyboardEvent): void { this.active?.key(e); }

  /** The bubble mode running inside a lesson, if any (for the game's test handle). */
  layered(): LayeredMode | null { return this.active; }
  snapshot(): PathStatus { return { ...this.status }; }

  /** Back to the Path tab. */
  private back(): void {
    this.card.hide();
    this.active = null;
    this.ctx.home();
  }

  /** The introduction to pinyin and tones: a few cards and two listening quizzes. */
  private async sounds(): Promise<void> {
    const token = ++this.run;
    this.ctx.hud.modeLabel({ en: 'Sounds and tones', zh: '拼音', py: 'pīnyīn' });
    $title('Squish: sounds and tones');
    const cards = soundsCards(this.ctx, () => this.card.enable());
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i]();
      if (!await this.showCard({ step: c.step, progress: i / cards.length, body: c.body, locked: c.locked }, c.shown && (() => setTimeout(() => { if (token === this.run) c.shown!(); }, 350)))) return;
    }
    this.ctx.progress.completeLesson(SOUNDS_ID);
    this.ctx.sound.chime(8);
    if (!await this.showCard({ step: 'Sounds and tones', progress: 1, next: 'Back to the path', body: [
      el('h3', 'lh', 'That’s the sounds'),
      el('p', 'lp', 'Nobody has them all after one go. Every word you meet can be heard slowly, and Listen, under Practice, trains your ear for tones.')
    ] })) return;
    this.back();
  }

  private async noteOnly(u: Unit): Promise<void> {
    const token = ++this.run;
    this.ctx.hud.modeLabel({ en: u.title, zh: u.zh, py: '' });
    const r = await this.showCard({ step: `Unit · ${u.title}`, progress: 0, body: noteBody(u), next: 'Back to the path' });
    if (token === this.run && r) this.back();
  }

  /** Shows a card; resolves true to carry on, false if the lesson was left meanwhile. */
  private async showCard(c: Parameters<LessonCard['show']>[0], onShown?: () => void): Promise<boolean> {
    const token = this.run;
    this.status = { ...this.status, screen: 'card', step: c.step };
    const p = this.card.show(c);
    onShown?.();
    const r: CardResult = await p;
    if (token !== this.run) return false;
    if (r === 'quit') { this.run++; this.ctx.voice.stop(); this.back(); return false; }
    return true;
  }

  private drillRun(mode: DrillMode | CheckpointMode, setup: { words: Word[]; bank: Word[]; label: { en: string; zh: string; py: string }; popped?(left: Word[]): void; all?: boolean }, screen: 'drill' | 'checkpoint'): Promise<boolean> {
    const token = this.run;
    this.card.hide();
    this.active = mode;
    this.status = { ...this.status, screen, step: screen };
    return new Promise(resolve => mode.run({ ...setup, done: () => { this.active = null; resolve(token === this.run); } }));
  }

  /** A lesson, from where it was left (unless `again`). The place is kept at every step. */
  private async lesson(index: number, again: boolean): Promise<void> {
    const token = ++this.run;
    const { lesson, unit } = LESSONS[index];
    const { voice, sound, progress } = this.ctx;
    const words = lesson.words.map(id => byId.get(id)!);
    // grammar particles (吗, 呢…) are met and used in the dialogue, but not drilled as "what does it mean?"
    const drilled = words.filter(w => w.quiz !== false);
    const known = taughtThrough(index).map(id => byId.get(id)!).filter(w => w.quiz !== false);
    const label = { en: `Lesson ${index + 1}`, zh: '课', py: 'kè' };
    const quiz = quizLines(lesson);
    const steps = lessonSteps(lesson, { note: unit.lessons[0].id === lesson.id && unit.notes.length > 0, quiz: quiz.length });
    const place = again ? undefined : progress.data.path.at[lesson.id];
    const start = Math.max(0, place ? steps.findIndex(s => s.id === place.step) : 0);
    this.status = { screen: 'card', step: '', lesson: lesson.id };
    this.ctx.hud.modeLabel(label);
    $title(`Squish: lesson ${index + 1}, ${lesson.title}`);

    for (let i = start; i < steps.length; i++) {
      const step = steps[i], at = i / steps.length;
      const left = i === start ? place?.left : undefined;
      if (i !== start || again) progress.setLessonPlace(lesson.id, i ? { step: step.id } : null);
      if (step.kind === 'note') {
        // the unit's culture note, before its first lesson
        if (!await this.showCard({ step: `Unit ${unitNumber(unit)} · ${unit.title}`, progress: at, body: noteBody(unit), next: 'Start the lesson' })) return;
      } else if (step.kind === 'meet') {
        const w = words[step.n];
        if (!await this.showCard({ step: `Meet · ${step.n + 1} of ${words.length}`, progress: at, body: meetBody(w, lesson, voice) },
          () => setTimeout(() => { if (token === this.run) voice.say(w); }, 350))) return;
      } else if (step.kind === 'pop') {
        const half = Math.ceil(words.length / 2), all = (step.n ? words.slice(half) : words.slice(0, half)).filter(w => w.quiz !== false);
        const todo = left ? all.filter(w => left.includes(w.id)) : all;
        if (!todo.length) continue;
        const raised = this.reachLevel(unit.level);
        if (!await this.showCard({ step: 'Pop', progress: at, next: 'Start', body: [
          el('h3', 'lh', left ? 'Pop the rest' : 'Pop the new words'),
          el('p', 'lp', `${todo.length === 1 ? 'One bubble' : `${todo.length} bubbles, one for each word`}. Pull each to the right answer. Each one you pop joins your reviews in Today.`),
          ...(raised ? [el('p', 'lp small', `You’ve reached HSK ${unit.level}, so Today and Practice now include its words. You can change this in You.`)] : [])
        ] })) return;
        // words still to be met don't show up as wrong answers
        const met = step.n ? known : known.filter(w => !words.slice(half).includes(w));
        const popped = (rest: Word[]) => progress.setLessonPlace(lesson.id, { step: step.id, left: rest.map(w => w.id) });
        if (!await this.drillRun(this.drill, { words: todo, bank: met, label, popped }, 'drill')) return;
        this.ctx.hud.modeLabel(label);
      } else if (step.kind === 'rest') {
        if (!await this.showCard({ step: `Part ${step.part} of ${LESSON_PARTS} done`, progress: at, next: 'Carry on', body: [
          el('h3', 'lh', step.n ? 'All the new words met' : 'Halfway through the new words'),
          el('p', 'lp', `${step.n ? 'Next, use them: a little grammar, a dialogue, sentences of your own, and the checkpoint.' : `Next, the other ${words.length - Math.ceil(words.length / 2)} words.`} This is a good place to stop: your place is kept.`)
        ] })) return;
      } else if (step.kind === 'grammar') {
        if (!await this.showCard({ step: 'Grammar', progress: at, body: grammarBody(lesson, this.ctx) })) return;
      } else if (step.kind === 'talk') {
        if (!await this.showCard({ step: 'In context', progress: at, next: 'To the questions', body: dialogueBody(lesson, this.ctx, false) })) return;
      } else if (step.kind === 'read') {
        if (!await this.showCard({ step: 'In context · in English', progress: at, body: dialogueBody(lesson, this.ctx, true) })) return;
      } else if (step.kind === 'quiz') {
        // the first question is by ear, the second by eye
        const { body, onAnswer, play } = quizBody(lesson, quiz[step.n], this.ctx, step.n === 0);
        onAnswer(() => this.card.enable());
        if (!await this.showCard({ step: `In context · question ${step.n + 1} of ${quiz.length}`, progress: at, body, locked: true },
          () => { if (play) setTimeout(() => { if (token === this.run) play(); }, 350); })) return;
      } else if (step.kind === 'build') {
        const { body, onDone } = buildBody(lesson.builds[step.n], this.ctx, new Set(lesson.words));
        onDone(() => this.card.enable());
        if (!await this.showCard({ step: `Build · ${step.n + 1} of ${lesson.builds.length}`, progress: at, body, locked: true })) return;
      } else if (step.kind === 'make') {
        const { body, onDone, focus } = makeBody(lesson.make[step.n], this.ctx);
        onDone(() => this.card.enable());
        if (!await this.showCard({ step: `Say it · ${step.n + 1} of ${lesson.make.length}`, progress: at, body, locked: true }, focus)) return;
      } else {
        if (!await this.showCard({ step: 'Checkpoint', progress: at, next: 'Start', body: [
          el('h3', 'lh', 'Checkpoint'),
          el('p', 'lp', `One bubble, a layer for each of ${Math.min(6, drilled.length)} of this lesson's words. Pop it to finish.`)
        ] })) return;
        if (!await this.drillRun(this.checkpoint, { words: drilled, bank: known, label }, 'checkpoint')) return;
        this.ctx.hud.modeLabel(label);
      }
    }

    // done
    progress.completeLesson(lesson.id);
    sound.chime(8);
    const next = LESSONS[index + 1];
    const writeBtn = el('button', 'pill-ink', 'Write the characters');
    writeBtn.type = 'button';
    writeBtn.addEventListener('click', () => void this.write(index));
    if (!await this.showCard({ step: 'Lesson complete', progress: 1, next: 'Back to the path', body: [...doneBody(lesson, words, next?.lesson), writeBtn] })) return;
    if (token === this.run) this.back();
  }

  /** The path has come to a level above the chosen one: raises it, so its words join Today. */
  private reachLevel(level: number): boolean {
    const { progress } = this.ctx;
    if (level <= progress.data.settings.maxLevel) return false;
    progress.setMaxLevel(level);
    this.ctx.updateHud();
    return true;
  }

  /**
   * Skips lessons you already know: one question on every word of the unit's unfinished lessons. A lesson
   * with at most one word missed counts as done, and its words join the reviews, spaced as known.
   */
  private async test(unitIndex: number): Promise<void> {
    ++this.run;
    const { progress, sound } = this.ctx;
    const unit = PATH.units[unitIndex];
    const lessons = unit.lessons.filter(l => !progress.data.path.done[l.id]);
    const wordsOf = (l: Lesson) => l.words.map(id => byId.get(id)!).filter(w => w.quiz !== false);
    const words = lessons.flatMap(wordsOf);
    const label = { en: 'Test out', zh: '考', py: 'kǎo' };
    this.status = { screen: 'card', step: '', lesson: null };
    this.ctx.hud.modeLabel(label);
    $title(`Squish: test out of ${unit.title}`);
    if (!words.length) { this.back(); return; }
    if (!await this.showCard({ step: `Unit ${unitIndex + 1} · ${unit.title}`, progress: 0, next: 'Start', body: [
      el('h3', 'lh', 'Know this already?'),
      el('p', 'lp', `One question on each of ${words.length} words. Miss no more than one in a lesson and it counts as done. “I forgot” counts as a miss.`),
      el('p', 'lp small', 'If it doesn’t work out, nothing changes and the lessons are still here.')
    ] })) return;
    const known = taughtThrough(LESSONS.findIndex(x => x.lesson === lessons[lessons.length - 1])).map(id => byId.get(id)!).filter(w => w.quiz !== false);
    if (!await this.drillRun(this.checkpoint, { words, bank: known, label, all: true }, 'checkpoint')) return;
    const missed = new Set(this.checkpoint.missed);
    const list = el('ul', 'ldone');
    let passed = 0;
    for (const l of lessons) {
      const ws = wordsOf(l), slips = ws.filter(w => missed.has(w.id));
      const pass = slips.length <= TEST_SLIPS;
      if (pass) {
        passed++;
        for (const w of ws) progress.review('words', w.id, missed.has(w.id) ? Rating.Again : Rating.Easy);
        progress.completeLesson(l.id);
      }
      const li = el('li', pass ? 'pass' : 'fail');
      li.append(el('span', 'e', l.title), el('span', 'p', pass ? 'Done ✓' : `${slips.length} missed`));
      list.append(li);
      if (slips.length) { const s = el('li', 'slips'); s.append(el('span', 'e', 'To look at:'), zhEl('span', 'h', slips.map(w => w.h).join('  '))); list.append(s); }
    }
    if (passed) this.reachLevel(unit.level);
    sound.chime(passed ? 8 : 0);
    if (!await this.showCard({ step: 'Test done', progress: 1, next: 'Back to the path', body: [
      el('h3', 'lh', passed === lessons.length ? 'You know these' : passed ? 'Some of it is done' : 'Not yet'),
      el('p', 'lp', passed === lessons.length ? 'Their words join your reviews, spaced as words you already know.' : 'Lessons with more than one miss stay on the path.'),
      list
    ] })) return;
    this.back();
  }

  /**
   * The side lesson: each new character of a lesson, its stroke order played in a practice grid,
   * then traced. Each character is a review in the `write` skill, graded by the mistakes made.
   */
  private async write(index: number): Promise<void> {
    ++this.run;
    const { lesson } = LESSONS[index];
    const words = lesson.words.map(id => byId.get(id)!);
    const chars = hanziOf(words.map(w => w.h).join(''));
    const colors = strokeColors();
    const size = Math.min(260, window.innerWidth - 90);
    this.ctx.hud.modeLabel({ en: 'Write', zh: '写', py: 'xiě' });
    this.status = { screen: 'card', step: '', lesson: lesson.id };
    let clean = 0;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i], w = words.find(x => x.h.includes(ch))!;
      const box = new StrokeBox(ch, size, colors);
      const status = el('p', 'wstatus', 'Watch the strokes…');
      const again = el('button', 'hear', 'Watch again');
      again.type = 'button';
      const btns = el('div', 'hearbtns'); btns.append(again);
      const context = el('p', 'wword');
      context.append(zhEl('span', 'h', w.h), el('span', 'p', w.p), el('span', 'e', w.e));
      let done = false;
      const trace = () => box.trace({
        onStroke: (n, total) => { status.textContent = `Stroke ${n} of ${total}`; },
        onMistake: m => { status.textContent = m === 1 ? 'Not quite; try that stroke again.' : `${m} tries so far; a hint shows after two.`; },
        onComplete: m => {
          // watched and traced again: only the first time counts as a review
          if (done) { status.textContent = 'Traced again.'; return; }
          done = true;
          status.textContent = m ? `Done, with ${m} ${m === 1 ? 'slip' : 'slips'}.` : 'Clean!';
          if (!m) clean++;
          this.ctx.progress.review('write', ch, m === 0 ? Rating.Good : m <= 3 ? Rating.Hard : Rating.Again);
          this.ctx.sound.chime(m ? 0 : 4);
          this.card.enable('Next');
        }
      });
      again.addEventListener('click', () => { status.textContent = 'Watch the strokes…'; void box.watch().then(() => { status.textContent = 'Now trace it.'; trace(); }); });
      const ok = await this.showCard({ step: `Write · ${i + 1} of ${chars.length}`, progress: i / chars.length, next: 'Skip', body: [el('h3', 'lh', `Write ${ch}`), context, box.el, status, btns] },
        () => void box.watch().then(() => { status.textContent = 'Now trace it.'; trace(); }));
      box.destroy();
      if (!ok) return;
    }
    if (!await this.showCard({ step: 'Write', progress: 1, next: 'Back to the path', body: [
      el('h3', 'lh', 'Characters practised'),
      el('p', 'lp', `${chars.length} characters, ${clean} traced without a slip. Practise them again any time with Write on the path.`)
    ] })) return;
    this.back();
  }
}

const $title = (t: string) => { const h = document.getElementById('title'); if (h) h.textContent = t; };
const unitNumber = (u: Unit) => PATH.units.indexOf(u) + 1;

function noteBody(u: Unit): Node[] {
  const head = el('h3', 'lh', `${u.title} `);
  head.append(zhEl('span', 'lzh', u.zh));
  return [el('p', 'lkicker', 'Culture note'), head, ...u.notes.map(n => el('p', 'lp', n))];
}

/** A line of Chinese with each word tappable to hear it (names are read by the device's voice). */
function lineEl(tokens: readonly Token[], ctx: ModeContext, me?: string): HTMLElement {
  const p = zhEl('p', 'ex-zh dzh', '');
  for (const t of tokens) {
    if ('p' in t) {
      // punctuation stays on the line of the word before it
      const last = p.lastElementChild, pu = el('span', 'pu', t.p);
      if (last?.classList.contains('tok')) { const nb = el('span', 'nb'); last.replaceWith(nb); nb.append(last, pu); } else p.append(pu);
      continue;
    }
    const b = el('button', `tok${'id' in t && t.id === me ? ' me' : ''}`);
    b.type = 'button';
    const hz = 'id' in t ? byId.get(t.id)!.h : t.name;
    b.append(el('span', 'py', t.py), el('span', 'hz', hz));
    b.setAttribute('aria-label', `${hz}, ${t.py}${'id' in t ? `, ${byId.get(t.id)!.e}` : ''}`);
    b.addEventListener('click', () => { if ('id' in t) ctx.voice.say(byId.get(t.id)!); else ctx.speech.speak(t.name); });
    p.append(b);
  }
  return p;
}

function meetBody(w: Word, lesson: Lesson, voice: ModeContext['voice']): Node[] {
  const hear = el('button', 'hear', 'Hear it'), slow = el('button', 'hear', 'Slowly');
  hear.type = slow.type = 'button';
  hear.addEventListener('click', () => voice.say(w));
  slow.addEventListener('click', () => voice.say(w, true));
  const card = el('div', 'meet');
  card.append(zhEl('div', 'meet-h', w.h), el('p', 'meet-p', w.p), el('p', 'meet-e', w.e));
  const btns = el('div', 'hearbtns'); btns.append(hear, slow);
  const out: Node[] = [card, btns];
  // where it comes up in the lesson's dialogue
  const line = lesson.dialogue.find(d => d.tokens.some(t => 'id' in t && t.id === w.id));
  if (line) {
    const ex = el('div', 'meet-ex');
    // its English waits for a tap: the lesson asks later what these lines mean
    const show = el('button', 'hear', 'Show the English');
    show.type = 'button';
    show.addEventListener('click', () => show.replaceWith(el('p', 'meet-exen', line.en)));
    ex.append(el('p', 'lkicker', 'In this lesson'), zhEl('p', 'meet-exzh', line.text), show);
    out.push(ex);
  }
  return out;
}

/** A line with its play button. */
function playBtn(d: SpokenLine, ctx: ModeContext): HTMLButtonElement {
  const play = el('button', 'dplay', '▶');
  play.type = 'button';
  play.setAttribute('aria-label', `Play: ${d.text}`);
  // the recorded line when there is one, the device's voice otherwise
  play.addEventListener('click', () => void ctx.voice.saySentence(d as unknown as Sentence));
  return play;
}

/** The lesson's point of grammar: its explanation, then examples to hear. */
function grammarBody(lesson: Lesson, ctx: ModeContext): Node[] {
  const g = lesson.grammar!;
  const list = el('div', 'gex');
  for (const d of g.examples) {
    const row = el('div', 'gline'), text = el('div', 'gtext');
    text.append(lineEl(d.tokens, ctx), el('p', 'den', d.en));
    row.append(playBtn(d, ctx), text);
    list.append(row);
  }
  return [el('h3', 'lh gh', g.title), ...g.text.map(t => el('p', 'lp', t)), list];
}

/** The dialogue: first without its English, then (after the questions) with it. */
function dialogueBody(lesson: Lesson, ctx: ModeContext, english: boolean): Node[] {
  const speakers = [...new Set(lesson.dialogue.map(d => d.who))];
  const list = el('div', 'dlg');
  for (const d of lesson.dialogue) {
    const row = el('div', `dline side-${speakers.indexOf(d.who) % 2 ? 'r' : 'l'}`);
    const bubble = el('div', 'dbubble');
    bubble.append(lineEl(d.tokens, ctx));
    if (english) bubble.append(el('p', 'den', d.en));
    row.append(el('span', 'dwho', d.who), bubble, playBtn(d, ctx));
    list.append(row);
  }
  return [el('h3', 'lh', lesson.title), el('p', 'lp small', english ? 'The same dialogue, with its English. Were you right?' : 'Tap ▶ to hear a line, or a word to hear it. See how much you follow: the English comes after two questions.'), list];
}

/** Two lines of the dialogue to ask about: the longest ones, which carry the most. */
function quizLines(lesson: Lesson): number[] {
  const byLength = lesson.dialogue.map((d, i) => ({ i, n: d.tokens.length })).sort((a, b) => b.n - a.n);
  return shuffle(byLength.slice(0, 4).map(x => x.i)).slice(0, 2);
}

/**
 * "What does this line mean?", with four of the dialogue's English lines as options. By ear, the line
 * is played and its words are hidden until it is answered, or asked for.
 */
function quizBody(lesson: Lesson, line: number, ctx: ModeContext, byEar: boolean): { body: Node[]; onAnswer(f: () => void): void; play?(): void } {
  const d = lesson.dialogue[line];
  const others = shuffle([...new Set(lesson.dialogue.map(x => x.en).filter(e => e !== d.en))]).slice(0, 3);
  let answered: () => void = () => {};
  const words = lineEl(d.tokens, ctx), tools = el('div', 'hearbtns');
  const play = () => void ctx.voice.saySentence(d as unknown as Sentence);
  if (byEar) {
    words.hidden = true;
    const again = el('button', 'hear', 'Hear it'), slow = el('button', 'hear', 'Slowly'), show = el('button', 'hear', 'Show the words');
    again.type = slow.type = show.type = 'button';
    again.addEventListener('click', play);
    slow.addEventListener('click', () => void ctx.voice.saySentence(d as unknown as Sentence, true));
    show.addEventListener('click', () => { words.hidden = false; show.remove(); });
    tools.append(again, slow, show);
  }
  const opts = el('div', 'lopts');
  for (const en of shuffle([d.en, ...others])) {
    const b = el('button', 'lopt', en);
    b.type = 'button';
    b.addEventListener('click', () => {
      if (opts.classList.contains('done')) return;
      opts.classList.add('done');
      words.hidden = false;
      const right = en === d.en;
      b.classList.add(right ? 'yes' : 'nope');
      opts.querySelectorAll<HTMLButtonElement>('.lopt').forEach(o => { if (o.textContent === d.en) o.classList.add('yes'); });
      if (right) ctx.sound.chime(2); else { ctx.sound.thunk(); gsap.fromTo(b, { x: -8 }, { x: 0, duration: 0.4, ease: 'elastic.out(1,.3)' }); }
      answered();
    });
    opts.append(b);
  }
  return { body: [el('h3', 'lh', byEar ? 'Listen: what does it mean?' : 'What does this mean?'), ...(byEar ? [tools] : []), words, opts], onAnswer: f => { answered = f; }, ...(byEar ? { play } : {}) };
}

/**
 * Tiles for a sentence's chunks: tap them in order; the answer is checked once every tile is placed.
 * Only this lesson's words show their pinyin; the rest is a tap away.
 */
function buildBody(s: BuildSentence, ctx: ModeContext, fresh: ReadonlySet<string>): { body: Node[]; onDone(f: () => void): void } {
  let done: () => void = () => {}, misses = 0;
  const words = s.chunks.map(c => c.words.map(id => byId.get(id)!));
  let i = 0;
  const tiles = words.map((ws, k) => ({ k, h: ws.map(w => w.h).join(''), py: ws.map(() => s.py[i++]).join(' '), known: ws.every(w => !fresh.has(w.id)) }));
  const answer = zhEl('div', 'banswer', ''), pool = zhEl('div', 'bpool', ''), end = s.punct.filter(p => p.at >= s.chunks.length).map(p => p.p).join('');
  // every order that is right (我明天去, 明天我去)
  const right = validOrders({ chunks: s.chunks, alt: s.alt ?? [] }).map(o => o.join(''));
  const tileEl = (t: typeof tiles[number]) => {
    const b = el('button', 'btile');
    b.type = 'button'; b.dataset.k = String(t.k);
    b.append(el('span', `py${t.known ? ' known' : ''}`, t.py), el('span', 'hz', t.h));
    b.addEventListener('click', () => {
      if (answer.classList.contains('right')) return;
      (b.parentElement === pool ? answer : pool).append(b);
      if (!pool.querySelector('.btile')) check();
    });
    return b;
  };
  const check = () => {
    const order = [...answer.querySelectorAll<HTMLElement>('.btile')].map(b => tiles[Number(b.dataset.k)].h).join('');
    if (right.includes(order)) {
      answer.classList.add('right');
      answer.append(el('span', 'bend', end));
      ctx.sound.chime(3);
      done();
      return;
    }
    misses++;
    ctx.sound.thunk();
    gsap.fromTo(answer, { x: -10 }, { x: 0, duration: 0.45, ease: 'elastic.out(1,.3)' });
    if (misses >= 2) {
      // show the right order, and move on
      answer.replaceChildren(...tiles.map(t => { const b = tileEl(t); b.disabled = true; return b; }), el('span', 'bend', end));
      answer.classList.add('shown');
      done();
    } else setTimeout(() => [...answer.querySelectorAll('.btile')].forEach(b => pool.append(b)), 500);
  };
  // shuffled, but never already in order
  let order = shuffle(tiles.slice());
  for (let n = 0; n < 5 && tiles.length > 1 && right.includes(order.map(t => t.h).join('')); n++) order = shuffle(tiles.slice());
  pool.append(...order.map(tileEl));
  const box = el('div', 'bbox');
  box.append(answer, pool);
  if (tiles.some(t => t.known)) {
    const show = el('button', 'hear', 'Show all the pinyin');
    show.type = 'button';
    show.addEventListener('click', () => { box.classList.add('showpy'); show.remove(); });
    box.append(show);
  }
  return { body: [el('h3', 'lh', 'Put it in order'), el('p', 'bprompt', s.en), box], onDone: f => { done = f; } };
}

/**
 * A sentence to say in Chinese from its English: typed in characters or pinyin. A miss offers the
 * words, mixed up; the answer is there for the asking after that.
 */
function makeBody(s: MakeSentence, ctx: ModeContext): { body: Node[]; onDone(f: () => void): void; focus(): void } {
  let done: () => void = () => {}, over = false;
  const form = el('form', 'say'), input = el('input'), check = el('button', 'hear', 'Check');
  input.type = 'text';
  input.autocomplete = 'off'; input.spellcheck = false;
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('aria-label', 'Your sentence in Chinese');
  input.placeholder = '汉字 or pinyin';
  check.type = 'submit';
  form.append(input, check);
  const said = el('p', 'lp saysaid'), extra = el('div', 'sayextra'), tools = el('div', 'hearbtns');
  said.setAttribute('role', 'status');
  const hint = el('button', 'hear', 'Show the words'), give = el('button', 'hear', 'Show the answer');
  hint.type = give.type = 'button';
  tools.append(hint, give);
  const words = s.tokens.filter((t): t is Exclude<Token, { p: string }> => !('p' in t));
  const showHint = () => {
    hint.remove();
    const list = el('div', 'saywords');
    for (const t of shuffle(words.slice())) {
      const w = el('span', 'sayword');
      w.append(el('span', 'py', t.py), zhEl('span', 'hz', 'id' in t ? byId.get(t.id)!.h : t.name));
      list.append(w);
    }
    extra.replaceChildren(el('p', 'lp small', 'The words, mixed up:'), list);
  };
  const finish = (text: string, right: boolean) => {
    over = true;
    said.textContent = text;
    form.classList.add(right ? 'right' : 'shown');
    input.readOnly = true;
    check.remove(); tools.remove();
    const row = el('div', 'gline');
    row.append(playBtn(s, ctx), lineEl(s.tokens, ctx));
    extra.replaceChildren(row);
    void ctx.voice.saySentence(s as unknown as Sentence);
    done();
  };
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (over || !input.value.trim()) return;
    const r = checkSaid(input.value, s, id => byId.get(id)!);
    if (r !== 'wrong') {
      ctx.sound.chime(3);
      finish(r === 'right' ? 'That’s right.' : 'Right words. Check the tones against the line below.', true);
      return;
    }
    ctx.sound.thunk();
    if (!ctx.stage.reduceMotion) gsap.fromTo(form, { x: -10 }, { x: 0, duration: 0.45, ease: 'elastic.out(1,.3)' });
    said.textContent = 'Not quite what we had. Try again with the words below, or see the answer.';
    showHint();
    input.select();
  });
  hint.addEventListener('click', () => { showHint(); input.focus({ preventScroll: true }); });
  give.addEventListener('click', () => finish('One way to say it. There may be others.', false));
  return {
    body: [el('h3', 'lh', 'Say it in Chinese'), el('p', 'bprompt', s.en), el('p', 'lp small', 'Type characters or pinyin. Tones are optional: ni hao, ni3 hao3 and nǐ hǎo all work.'), form, said, extra, tools],
    onDone: f => { done = f; },
    focus: () => input.focus({ preventScroll: true })
  };
}

function doneBody(lesson: Lesson, words: Word[], next?: Lesson): Node[] {
  const list = el('ul', 'ldone');
  for (const w of words) {
    const li = el('li');
    li.append(zhEl('span', 'h', w.h), el('span', 'p', w.p), el('span', 'e', w.e));
    list.append(li);
  }
  return [el('h3', 'lh', `${lesson.title}: done`), el('p', 'lp', `These words now come back in Today's reviews.${next ? ` Next up: ${next.title}.` : ''}`), list];
}

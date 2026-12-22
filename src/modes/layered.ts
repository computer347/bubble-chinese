import type { Word } from '../content/words';
import { MAX_LAYERS, EDGES, type Edge } from '../bubble/bubble';
import { forgetLayer, arrange, placeOptions, type Question } from '../game/questions';
import { checkDictation } from '../game/pinyin';
import { Scheduler } from '../game/scheduler';
import { gradeBubble, dueLabel } from '../game/memory';
import type { Skill } from '../game/progress';
import { $ } from '../ui/dom';
import { gsap } from 'gsap';
import type { Mode, ModeContext } from './mode';

/**
 * A mode where each bubble is one word wrapped in layers, each layer a question with four answers
 * on the edges. Pull the bubble to the right answer to pop a layer; the core ends in a fortune slip.
 * Subclasses say which skill it trains, how the layers are asked, and what happens around them.
 */
/** A glass chip with a bubble's result, rising from where its core popped and fading away. */
function resultChip(text: string, at: { x: number; y: number } | null, reduceMotion: boolean): void {
  const chip = Object.assign(document.createElement('div'), { className: 'popchip', textContent: text });
  chip.setAttribute('aria-hidden', 'true');
  chip.style.left = `${at?.x ?? innerWidth / 2}px`;
  chip.style.top = `${at?.y ?? innerHeight / 2}px`;
  document.body.append(chip);
  gsap.fromTo(chip, { xPercent: -50, yPercent: -50, scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: reduceMotion ? 0.05 : 0.35, ease: 'back.out(2)' });
  gsap.to(chip, { y: -70, opacity: 0, duration: reduceMotion ? 0.3 : 0.9, delay: reduceMotion ? 0.3 : 0.55, ease: 'power2.in', onComplete: () => chip.remove() });
}

/** What a wrongly chosen answer means, so the miss teaches something: "杯子 bēizi is cup". Empty when it isn't a word of its own. */
export function whatItIs(q: Question, chosen: string, words: readonly Word[]): string {
  const w = q.chipZh ? words.find(x => x.h === chosen) : q.type === 0 || q.type === 4 ? words.find(x => x.e === chosen) : undefined;
  return !w ? '' : q.chipZh ? `${w.h} ${w.p} is “${w.e}”` : `“${w.e}” is ${w.h} ${w.p}`;
}

/** One bubble to play: a word, and the skill it trains. */
export interface NextBubble { word: Word; skill: Skill }

export abstract class LayeredMode implements Mode {
  word: Word | null = null;
  questions: Question[] = [];
  correctEdge: Edge = 'top';
  /** Wrong answers on the current layer. */
  wrongThisLayer = 0;
  /** Where the core popped on screen, so the slip (or the result chip) comes out of that point. */
  private popAt: { x: number; y: number } | null = null;
  /** Where the last right answer was, so the next one goes elsewhere. */
  private lastEdge: number | null = null;
  protected abstract readonly skill: Skill;
  protected readonly scheduler = new Scheduler();
  private cleanRun = true;
  private bubblePts = 0;
  private bubbleWrong = 0;
  private forgotUsed = false;
  private firstBubble = true;
  private lastDue = new Date();
  /**
   * The next bubble, chosen early (while the slip is up) so its sounds are ready when it arrives.
   * undefined: not chosen yet; null: nothing left to play.
   */
  private upcoming: NextBubble | null | undefined = undefined;
  /** The skill the bubble on screen trains (a mode may mix skills). */
  protected current: Skill = 'words';
  /** Show the fortune slip after each core; without it the next bubble follows straight away. */
  protected slipAfter = true;
  /** Count each finished bubble as a review of its word. */
  protected records = true;

  constructor(protected readonly ctx: ModeContext) {
    ctx.hud.forgot.addEventListener('click', () => { if (this.active) this.forgot(); });
  }

  /** The layers for a word, outermost first. */
  protected abstract makeQuestions(w: Word, bank: readonly Word[]): Question[];
  /** The next word to play. */
  protected pick(): Word {
    const pool = this.ctx.practicePool();
    return this.opening ? this.scheduler.any(pool) : this.scheduler.next(pool, this.ctx.progress.cards(this.skill));
  }
  /** True while the first bubble of a session is chosen: free practice opens on any word at random. */
  protected opening = false;
  /** The next bubble: a word and the skill it trains, or null when the session is over. */
  protected choose(): NextBubble | null { return { word: this.pick(), skill: this.skill }; }
  /** Nothing left to play: back to the home screen. */
  protected finish(): void { this.ctx.home(); }
  /** A layer has come up. `fresh` is true for the first layer and whenever the prompt changes. */
  protected onLayer(_q: Question, _fresh: boolean): void {}
  /** A wrong answer on the current layer. */
  protected onWrong(_q: Question): void {}
  /** A layer was answered; `firstTry` if with no wrong answers or "I forgot". */
  protected onLayerDone(_q: Question, _firstTry: boolean): void {}
  /** A fresh copy of a question, asked again before the core after "I forgot". */
  protected remake(q: Question, w: Word, bank: readonly Word[]): Question | undefined { return this.makeQuestions(w, bank).find(x => x.type === q.type); }
  /** "I forgot" was pressed on this layer. */
  protected onForgot(q: Question): void { if (q.type !== 0 && this.word) this.ctx.voice.say(this.word); }
  /** The bubble was tapped or poked with Space. */
  protected onPoke(): void {}
  /** The core of a word popped (its review, if any, is recorded). */
  protected onPopped(_w: Word): void {}
  /** The name shown at the top centre while playing, if any. */
  protected label(): { en: string; zh: string; py: string } | null { return null; }
  /** The page title while playing (read by screen readers, so it never gives the answer away). */
  protected title(): string { return `Squish: ${this.label()?.en ?? 'pop the bubble'}`; }

  /** The short wait before the next bubble when there is no slip. */
  private spawnTimer = 0;

  private get active(): boolean { return this.ctx.bubble.handler?.reach === this.reach; }
  private readonly reach = (edge: Edge, vi: number) => this.judge(edge, vi);

  prepare(): void {
    this.opening = true;
    try { this.upcoming = this.choose(); } finally { this.opening = false; }
  }

  start(): void {
    this.ctx.bubble.handler = { reach: this.reach, popped: () => this.showSlip(), poked: () => this.onPoke() };
    this.ctx.hud.modeLabel(this.label());
    this.ctx.chips.measure();
    // the arrow keys, F and Space work on the stage
    this.focusStage();
    this.spawn();
  }

  private focusStage(): void { this.ctx.stage.canvas.focus({ preventScroll: true }); }

  stop(): void {
    const { bubble, chips, slip, prompt, voice } = this.ctx;
    clearTimeout(this.spawnTimer);
    bubble.hide();
    bubble.handler = null;
    this.upcoming = undefined;
    slip.dismiss();
    voice.stop();
    chips.out();
    this.ctx.dictation.hide();
    this.ctx.hud.modeLabel(null);
    prompt.set('', false);
  }

  key(e: KeyboardEvent): void {
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); this.forgot(); }
  }

  private renderPips(): void {
    const { bubble, hud } = this.ctx;
    hud.layers(bubble.layers, bubble.totalLayers, !!(bubble.layers && bubble.layers < MAX_LAYERS && this.questions[0] && !this.questions[0].revealed));
  }

  private setQuestion(fresh: boolean): void {
    const { chips, hud, prompt, dictation, bubble } = this.ctx;
    const q = this.questions[0];
    if (!q.typed) {
      this.correctEdge = chips.set(placeOptions(q.choices, q.answer, this.lastEdge), q.answer, q.chipZh);
      this.lastEdge = EDGES.indexOf(this.correctEdge);
    }
    hud.ask(q.retest ? `Once more: ${q.ask.charAt(0).toLowerCase()}${q.ask.slice(1)}` : q.ask);
    this.renderPips();
    if (!fresh) prompt.kick();
    else if (q.prompt) prompt.set(q.prompt, q.zh);
    else prompt.heard();
    if (q.typed) dictation.show();
    else {
      // hiding the typed field drops the focus it had
      if (dictation.shown) { dictation.hide(); this.focusStage(); }
      chips.in();
    }
    this.ctx.fit(fresh && bubble.state === 'hidden');
    hud.say('');
    this.wrongThisLayer = 0;
    this.onLayer(q, fresh);
  }

  private spawn(): void {
    const { bubble, voice, hud, pool } = this.ctx;
    const next = this.upcoming !== undefined ? this.upcoming : this.choose();
    this.upcoming = undefined;
    if (!next) { this.finish(); return; }
    const word = this.word = next.word;
    this.current = next.skill;
    this.questions = arrange(this.makeQuestions(word, pool()), this.ctx.progress.data.settings.ask);
    voice.preload(word);
    this.cleanRun = true; this.bubblePts = 0; this.bubbleWrong = 0; this.forgotUsed = false;
    bubble.spawn(this.questions.length - 1);
    this.setQuestion(true);
    hud.tip(this.firstBubble);
    this.firstBubble = false;
    $('title').textContent = this.title();
  }

  private judge(edge: Edge, vi: number): void {
    const q = this.questions[0];
    // a typed layer can't be answered by pulling: the bubble just springs back
    if (q.typed) { this.ctx.bubble.reject(vi); return; }
    if (edge === this.correctEdge) this.right(vi, edge); else this.miss(vi, edge);
  }

  /** A typed answer, from the dictation field. */
  typed(text: string): void {
    const { bubble, dictation, hud } = this.ctx;
    const q = this.questions[0], w = this.word;
    if (!q?.typed || !w || bubble.state !== 'live') return;
    const r = checkDictation(text, w);
    if (r === 'right') { dictation.hide(); this.right(bubble.frontVertex(), null); return; }
    this.miss(bubble.frontVertex(), null);
    dictation.shake();
    hud.ask(r === 'tones' ? 'The sounds are right. Check the tones.' : 'Not quite. Listen again.');
  }

  private miss(vi: number, edge: Edge | null): void {
    const { bubble, chips, sound, session } = this.ctx;
    const q = this.questions[0];
    this.wrongThisLayer++; this.cleanRun = false; session.streak = 0;
    bubble.reject(vi);
    sound.thunk();
    if (edge) {
      chips.shake(edge);
      if (this.wrongThisLayer >= 2) chips.el(this.correctEdge).classList.add('hint');
      this.ctx.hud.say(whatItIs(q, chips.el(edge).textContent ?? '', this.ctx.pool()));
    }
    this.bubbleWrong++;
    this.ctx.updateHud();
    this.onWrong(q);
  }

  private right(vi: number, edge: Edge | null): void {
    const { bubble, chips, hud, sound, session, progress } = this.ctx;
    const q = this.questions[0];
    const first = this.wrongThisLayer === 0;
    if (first) { session.streak++; progress.recordStreak(session.streak); }
    const pts = first ? 10 + Math.min(session.streak, 10) * 4 : 3;
    session.score += pts; this.bubblePts += pts;
    sound.chime(first ? session.streak : 0);
    hud.say('');
    if (edge) {
      chips.flash(edge, 'yes', 450);
      chips.el(this.correctEdge).classList.remove('hint');
    }
    this.ctx.updateHud();
    // a revealed layer was answered with help; its retest, later in the bubble, is the real check
    if (!q.revealed) this.onLayerDone(q, first);
    if (bubble.layers > 1) this.popFilm(vi); else this.popCore(vi);
  }

  private popFilm(vi: number): void {
    const { bubble, chips } = this.ctx;
    const prev = this.questions.shift()!;
    bubble.popFilm(vi, () => this.setQuestion(this.questions[0].prompt !== prev.prompt));
    chips.out();
    this.renderPips();
  }

  private popCore(vi: number): void {
    const { bubble, chips, hud, progress } = this.ctx;
    const c = bubble.screenCircle();
    this.popAt = { x: c.x, y: c.y };
    bubble.popCore(vi);
    chips.out();
    hud.ask('Popped!');
    this.renderPips();
    if (this.word && this.records) this.lastDue = progress.review(this.current, this.word.id, gradeBubble({ wrong: this.bubbleWrong, forgot: this.forgotUsed })).due;
    if (this.word) this.onPopped(this.word);
    this.upcoming = this.choose();
    this.ctx.updateHud();
  }

  /* ---------- forgot: show the answer, add a layer so it is asked again before the core ---------- */
  private forgot(): void {
    const { bubble, chips, hud, session, pool, dictation } = this.ctx;
    const word = this.word;
    if (bubble.state !== 'live' || bubble.dragging || !this.questions[0] || this.questions[0].revealed || !word) return;
    this.ctx.sound.unlock();
    const q = this.questions[0];
    if (!bubble.addLayer()) return;
    const fresh = this.remake(q, word, pool()) ?? q;
    this.questions = forgetLayer(this.questions, fresh);
    session.streak = 0; this.cleanRun = false; this.wrongThisLayer = 1; this.forgotUsed = true;
    this.ctx.updateHud();
    if (q.typed) {
      dictation.reveal(q.answer);
      hud.ask(`It’s ${q.answer}. Type it.`);
    } else {
      chips.el(this.correctEdge).classList.add('hint', 'reveal');
      hud.ask(q.chipZh ? `It’s ${q.answer}. Pull it there.` : `It’s “${q.answer}”. Pull it there.`);
    }
    this.ctx.fit();
    this.onForgot(q);
    this.renderPips();
  }

  /* ---------- the fortune slip ---------- */
  private showSlip(): void {
    const { slip, progress, session } = this.ctx;
    if (!this.word) return;
    this.ctx.prompt.set('', false);
    if (!this.slipAfter) {
      // no slip inside a lesson: a small result chip rises from where the core popped instead
      resultChip(this.cleanRun ? `Clean · +${this.bubblePts}` : `+${this.bubblePts}`, this.popAt, this.ctx.stage.reduceMotion);
      this.spawnTimer = window.setTimeout(() => this.spawn(), this.ctx.stage.reduceMotion ? 50 : 250);
      return;
    }
    const next = dueLabel({ due: this.lastDue }, new Date()).replace('due now', 'right away');
    const result = this.cleanRun
      ? `Clean pop, ${this.bubblePts} points. Streak ${session.streak}. Next review ${next}.`
      : `${this.bubblePts} points. This word comes back ${next}.`;
    slip.show(this.word, result, progress.data.settings.maxLevel, () => this.spawn(), this.popAt ?? undefined);
  }

  /** For the end-to-end tests: the layer queue as type, revealed, retest. */
  queue(): string[] {
    return this.questions.map(q => `${q.type}${q.revealed ? 'r' : ''}${q.retest ? 't' : ''}`);
  }
}

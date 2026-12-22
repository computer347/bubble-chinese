import { gsap } from 'gsap';
import { WORDS, type Word } from '../content/words';
import { examplesFor, ROLE_NAMES, tatoebaUrl, type Sentence } from '../content/sentences';
import { FORTUNES } from '../content/fortunes';
import type { Sound } from '../audio/sound';
import type { Speech } from '../audio/speech';
import type { Voice } from '../audio/voice';
import { Bag } from '../game/scheduler';
import { rand } from '../game/random';
import { $ } from './dom';

export interface SlipDeps {
  sound: Sound;
  speech: Speech;
  voice: Voice;
  reduceMotion: boolean;
  /** Whether taps play the slow voice. */
  slow(): boolean;
}

/**
 * The fortune slip that follows a popped core: a fortune, the word to learn with its sound,
 * and an example sentence where tapping a word plays that word's own clip.
 */
export class Slip {
  open = false;
  private word: Word | null = null;
  private example: Sentence | null = null;
  private next: (() => void) | null = null;
  /** What is still to happen (saying the word, the next bubble): none of it may outlive the slip. */
  private timers: number[] = [];
  private readonly fortunes = new Bag(FORTUNES);
  private readonly wordsById = new Map(WORDS.map(w => [w.id, w]));
  private readonly noteEl = $('note');
  private readonly slipEl = $('slip');
  private readonly nextBtn = $('next') as HTMLButtonElement;

  constructor(private readonly d: SlipDeps) {
    this.nextBtn.addEventListener('click', () => this.close());
    $('hear').addEventListener('click', () => { if (this.word) d.voice.say(this.word); });
    $('hearSlow').addEventListener('click', () => { if (this.word) d.voice.say(this.word, true); });
    $('exPlay').addEventListener('click', () => { if (this.example) void d.voice.saySentence(this.example, false, i => this.highlight(i)); });
    $('exSlow').addEventListener('click', () => { if (this.example) void d.voice.saySentence(this.example, true, i => this.highlight(i)); });
    this.swipeAway();
  }

  /** A flick upward sends the slip off, like tapping the button: it follows the finger, and springs back if let go early. */
  private swipeAway(): void {
    let startY = 0, dy = 0, dragging = false;
    this.slipEl.addEventListener('pointerdown', e => {
      if (!this.open || (e.target as HTMLElement).closest('button, a')) return;
      dragging = true; startY = e.clientY; dy = 0;
      this.slipEl.setPointerCapture(e.pointerId);
    });
    this.slipEl.addEventListener('pointermove', e => {
      if (!dragging) return;
      dy = Math.min(0, e.clientY - startY);
      gsap.set(this.slipEl, { y: dy, rotation: document.body.classList.contains('style-clear') ? 0 : dy / 40 });
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      if (dy < -90) this.close();
      else gsap.to(this.slipEl, { y: 0, rotation: 0, duration: 0.5, ease: 'elastic.out(1,.5)' });
    };
    this.slipEl.addEventListener('pointerup', end);
    this.slipEl.addEventListener('pointercancel', end);
  }

  /**
   * Shows the slip for a word, unfolding from `from` (where the core popped, in page pixels) when
   * given. `next` runs shortly after it is closed.
   */
  show(word: Word, result: string, maxLevel: number, next: () => void, from?: { x: number; y: number }): void {
    const { voice, speech, sound, reduceMotion } = this.d;
    this.word = word;
    this.next = next;
    this.open = true;
    this.clearTimers();
    $('result').textContent = result;
    $('fortuneText').textContent = this.fortunes.next();
    $('zhBig').textContent = word.h;
    $('zhPy').textContent = word.p;
    $('zhEn').textContent = word.e;
    $('lucky').textContent = luckyNumbers();
    $('novoice').hidden = voice.hasClip(word) || (speech.available && speech.hasChineseVoice());
    this.renderExample(word, maxLevel);
    this.noteEl.hidden = false;
    gsap.killTweensOf([this.slipEl, this.nextBtn]);
    // unfold from the popped core: scale up out of that point, sharpening as it comes
    const r = this.slipEl.getBoundingClientRect();
    const origin = from ? `${from.x - r.left}px ${from.y - r.top}px` : '50% 60%';
    if (document.body.classList.contains('style-clear')) this.rise(from);
    else gsap.fromTo(this.slipEl,
      { scale: 0.06, rotation: -8, y: 0, opacity: 0, filter: 'blur(10px)', transformOrigin: origin },
      { scale: 1, rotation: rand(-2, 2), opacity: 1, filter: 'blur(0px)', duration: reduceMotion ? 0.2 : 1.05, ease: 'elastic.out(1,.55)', clearProps: 'filter' });
    gsap.fromTo(this.nextBtn, { opacity: 0, y: 14 }, { opacity: 1, y: 0, delay: reduceMotion ? 0 : 0.5, duration: 0.45, ease: 'power2.out' });
    sound.paper();
    this.later(() => voice.say(word), 650);
    this.later(() => this.nextBtn.focus({ preventScroll: true }), 80);
  }

  /** The Clear look: the word grows out of where the bubble was, and what it means follows, line by line. */
  private rise(from?: { x: number; y: number }): void {
    const quick = this.d.reduceMotion;
    const zh = $('zhBig'), rest = this.slipEl.querySelectorAll('.zhinfo, .slip > .hearbtns, .learnrow > .hearbtns, .example, .fortune, .result, .novoice');
    gsap.killTweensOf([zh, ...rest]);
    gsap.set(this.slipEl, { clearProps: 'transform,filter,opacity' });
    const r = zh.getBoundingClientRect();
    const dx = from ? from.x - r.left - r.width / 2 : 0, dy = from ? from.y - r.top - r.height / 2 : 0;
    gsap.fromTo(zh, { x: quick ? 0 : dx, y: quick ? 0 : dy, scale: quick ? 1 : 0.7, opacity: 0 }, { x: 0, y: 0, scale: 1, opacity: 1, duration: quick ? 0.15 : 0.7, ease: 'power3.out', clearProps: 'transform' });
    gsap.to(zh, { opacity: 1, duration: 0.12, overwrite: false });
    gsap.fromTo(rest, { opacity: 0, y: quick ? 0 : 14 }, { opacity: 1, y: 0, duration: quick ? 0.15 : 0.4, delay: quick ? 0 : 0.3, stagger: quick ? 0 : 0.06, ease: 'power2.out', clearProps: 'transform' });
  }

  private later(f: () => void, ms: number): void { this.timers.push(window.setTimeout(f, ms)); }
  private clearTimers(): void { this.timers.forEach(t => clearTimeout(t)); this.timers = []; }

  /** Folds the slip away and, a moment later, runs what comes next. */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.clearTimers();
    this.d.voice.stop();
    this.highlight(null);
    this.d.sound.paper();
    if (document.body.classList.contains('style-clear')) gsap.to(this.slipEl, { y: '-=16', opacity: 0, duration: 0.2, ease: 'power2.in' });
    else gsap.to(this.slipEl, { y: '-=120', rotation: rand(-16, 16), scale: 0.9, opacity: 0, duration: 0.42, ease: 'power2.in' });
    gsap.to(this.nextBtn, { opacity: 0, duration: 0.25, onComplete: () => { this.noteEl.hidden = true; gsap.set(this.slipEl, { scale: 1, y: 0, opacity: 1 }); } });
    const next = this.next;
    this.next = null;
    if (next) this.later(next, 250);
    ($('stage') as HTMLCanvasElement).focus({ preventScroll: true });
  }

  /** Hides the slip at once, without running what comes next. */
  dismiss(): void {
    this.open = false;
    this.next = null;
    this.clearTimers();
    this.noteEl.hidden = true;
  }

  /* ---------- example sentence: tap a word to hear it on its own ---------- */
  private renderExample(w: Word, maxLevel: number): void {
    const box = $('example'), zh = $('exZh');
    const list = examplesFor(w.id, maxLevel);
    this.example = list[Math.floor(Math.random() * Math.min(3, list.length))] ?? null;
    box.hidden = !this.example;
    if (!this.example) return;
    const s = this.example;
    zh.replaceChildren();
    let i = 0;
    s.chunks.forEach((c, ci) => {
      for (const p of s.punct.filter(x => x.at === ci)) zh.append(Object.assign(document.createElement('span'), { className: 'pu', textContent: p.p }));
      for (const id of c.words) {
        const word = this.wordsById.get(id)!, index = i++;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `tok${c.role ? ` r-${c.role}` : ''}${id === w.id ? ' me' : ''}`;
        b.dataset.i = String(index);
        const py = s.py[index] ?? word.p;
        b.setAttribute('aria-label', `${word.h}, ${py}, ${word.e}${c.role ? ` (${ROLE_NAMES[c.role]})` : ''}`);
        b.append(Object.assign(document.createElement('span'), { className: 'py', textContent: py }), Object.assign(document.createElement('span'), { className: 'hz', textContent: word.h }));
        b.addEventListener('click', () => this.d.voice.say(word, this.d.slow()));
        zh.append(b);
      }
    });
    for (const p of s.punct.filter(x => x.at >= s.chunks.length)) zh.append(Object.assign(document.createElement('span'), { className: 'pu', textContent: p.p }));
    $('exEn').textContent = s.en;
    const src = $('exSrc');
    src.replaceChildren();
    if (s.source.name === 'Tatoeba') {
      const a = Object.assign(document.createElement('a'), { href: tatoebaUrl(s.source.id), textContent: `Tatoeba #${s.source.id}`, target: '_blank', rel: 'noopener' });
      src.append('Sentence from ', a, s.source.author ? ` by ${s.source.author}` : '', ', CC BY 2.0 FR');
    }
  }

  private highlight(i: number | null): void {
    $('exZh').querySelectorAll<HTMLElement>('.tok').forEach(t => t.classList.toggle('on', t.dataset.i === String(i)));
  }
}

function luckyNumbers(): string {
  const s = new Set<number>();
  while (s.size < 6) s.add(1 + Math.floor(Math.random() * 49));
  return [...s].sort((a, b) => a - b).join('  ');
}

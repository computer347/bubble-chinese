import type { Backdrop } from '../render/backdrop';

/** Where the bubble's middle is, how much it is stretched, and its radius, in CSS pixels. */
export interface Inside { x: number; y: number; sx: number; sy: number; r: number }

/** The size the word is laid out for; it is scaled from there with the bubble. */
const LAID_FOR = 110;

/**
 * The word a layer asks about. In the ink style it is written large on the wall behind the lantern;
 * in the Clear style it rides inside the bubble, leaning and stretching with it.
 */
export class Prompt {
  private readonly el = Object.assign(document.createElement('div'), { className: 'inword' });
  private readonly text = document.createElement('span');
  private inside = false;
  private word = '';
  private zh = false;
  private spoken = false;

  constructor(private readonly wall: Backdrop) {
    this.el.append(this.text);
    this.el.hidden = true;
    document.body.append(this.el);
    document.fonts?.ready.then(() => this.fit()).catch(() => {});
  }

  /** Written inside the bubble, or on the wall. */
  setInside(on: boolean): void {
    if (on === this.inside) return;
    const { word, zh, spoken } = this;
    this.set('', false);
    this.inside = on;
    if (spoken) this.heard(); else this.set(word, zh);
  }

  /** The word is heard, not read: the bubble says how to hear it again. */
  heard(): void { this.set(this.inside ? 'Tap to hear it' : '', false); this.spoken = true; this.el.classList.add('heard'); this.fit(); }

  set(word: string, zh: boolean): void {
    this.word = word; this.zh = zh; this.spoken = false;
    this.el.classList.remove('heard');
    if (!this.inside) { this.wall.setWord(word, zh); this.el.hidden = true; return; }
    this.text.textContent = word;
    if (zh) this.text.lang = 'zh-Hans'; else this.text.removeAttribute('lang');
    this.el.classList.toggle('zh', zh);
    this.el.hidden = !word;
    // a new word fades in; the animation starts afresh each time
    this.text.style.animation = 'none'; void this.text.offsetWidth; this.text.style.animation = '';
    this.fit();
    if (zh && word) document.fonts?.load(`500 40px "Noto Sans SC"`, word).then(() => this.fit()).catch(() => {});
  }

  /** The question changed but the word stays. */
  kick(): void { if (!this.inside) this.wall.kick(); }

  /** The largest type that leaves the word clear of the bubble's rim. */
  private fit(): void {
    if (!this.inside || !this.word) return;
    const { text, zh } = this;
    for (let size = zh ? 104 : this.spoken ? 24 : 40; ; size -= zh ? 6 : 2) {
      text.style.fontSize = `${size}px`;
      const w = text.offsetWidth / 2, h = text.offsetHeight / 2 * (zh ? 0.8 : 0.9);
      if (Math.hypot(w, h) <= LAID_FOR * 0.86 || size <= 16) break;
    }
  }

  /** Follows the bubble, every frame. */
  follow(at: Inside | null): void {
    if (!this.inside || !this.word) return;
    // once the last film is gone the word holds its place until the result takes over
    if (!at) return;
    const k = at.r / LAID_FOR, clamp = (v: number) => Math.max(0.75, Math.min(1.25, v));
    this.el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) scale(${(k * clamp(at.sx)).toFixed(4)}, ${(k * clamp(at.sy)).toFixed(4)})`;
  }
}

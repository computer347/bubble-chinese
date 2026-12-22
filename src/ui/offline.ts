import audio from '../content/generated/audio.json';
import sentenceAudio from '../content/generated/sentence-audio.json';
import { WORDS } from '../content/words';
import { clipUrl, type AudioManifest, type SentenceManifest } from '../audio/voice';
import { hanziOf } from './strokes';
import { $ } from './dom';

/** The service worker's cache for sounds and strokes (see src/sw.js). */
const MEDIA_CACHE = 'squish-media';
const AT_ONCE = 8;

/** Every sound and stroke file the app can ask for. */
export function mediaUrls(base: string): string[] {
  const words = Object.values(audio as unknown as AudioManifest), lines = Object.values(sentenceAudio as unknown as SentenceManifest);
  const clips = [...words, ...lines].flatMap(e => [e.normal, e.slow]).filter(c => !!c).map(c => clipUrl(base, c));
  const strokes = hanziOf(WORDS.map(w => w.h).join('')).map(c => `${base}strokes/u${c.codePointAt(0)!.toString(16)}.json`);
  return [...new Set([...clips, ...strokes])];
}

interface InstallPrompt extends Event { prompt(): Promise<unknown> }

/** Installing the app, and keeping every sound on the device, in the You tab. */
export class Offline {
  private readonly btn = $('offlineGet') as HTMLButtonElement;
  private readonly note = $('offlineNote');
  private busy = false;
  private stop = false;

  constructor() {
    const install = $('installApp');
    let prompt: InstallPrompt | null = null;
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e as InstallPrompt; install.hidden = false; });
    window.addEventListener('appinstalled', () => { install.hidden = true; });
    install.addEventListener('click', () => { void prompt?.prompt(); prompt = null; install.hidden = true; });
    this.btn.textContent = `Download all sounds (${__MEDIA_MB__} MB)`;
    this.btn.addEventListener('click', () => { if (this.busy) this.stop = true; else void this.fetchAll(); });
    if (!('caches' in window)) { this.btn.disabled = true; this.note.textContent = 'This browser can’t keep files for offline use.'; }
  }

  /** Fetches what isn't kept yet, so a download that was stopped carries on. */
  private async fetchAll(): Promise<void> {
    this.busy = true; this.stop = false;
    let failed = 0, done = 0;
    try {
      const cache = await caches.open(MEDIA_CACHE);
      const have = new Set((await cache.keys()).map(r => r.url));
      const todo = mediaUrls(import.meta.env.BASE_URL).map(u => new URL(u, location.href).href).filter(u => !have.has(u));
      const show = () => { this.note.textContent = `${done} of ${todo.length} files…`; this.btn.textContent = 'Stop'; };
      const queue = todo.slice();
      const worker = async () => {
        for (let u = queue.shift(); u && !this.stop; u = queue.shift()) {
          try {
            const r = await fetch(u);
            if (!r.ok) throw new Error(String(r.status));
            await cache.put(u, r);
            if (++done % 10 === 0) show();
          } catch { if (++failed > 20) this.stop = true; }
        }
      };
      if (todo.length) { show(); await Promise.all(Array.from({ length: AT_ONCE }, worker)); }
      this.note.textContent = failed ? `${failed} files couldn’t be downloaded. Check your connection and try again; the rest are kept.`
        : this.stop ? `Stopped. ${done} files are kept; carry on any time.` : 'Every sound is on this device.';
    } catch { this.note.textContent = 'There isn’t room on this device for the sounds.'; }
    this.busy = false;
    this.btn.textContent = `Download all sounds (${__MEDIA_MB__} MB)`;
  }
}

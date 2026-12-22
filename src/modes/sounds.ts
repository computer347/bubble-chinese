import { WORDS, type Word } from '../content/words';
import { TONE_ROWS, TONE_PAIRS, TONE_QUIZ, TONE_QUESTIONS, LETTERS, SOUND_PAIRS } from '../content/sounds';
import { shuffle } from '../game/random';
import type { ModeContext } from './mode';

const byId = new Map(WORDS.map(w => [w.id, w]));
const word = (id: string): Word => byId.get(id)!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), { className: cls, textContent: text });
const zh = (cls: string, text: string) => { const e = el('span', cls, text); e.lang = 'zh-Hans'; return e; };

export interface SoundCard { step: string; body: Node[]; locked?: boolean; shown?(): void }

/** The line each tone draws, in a 40 × 28 box: high at the top. */
const CONTOUR: Record<number, string> = { 1: 'M4 6H36', 2: 'M4 20L36 5', 3: 'M4 15Q16 30 22 23T36 11', 4: 'M5 4L35 25' };
function contour(tone: number): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 40 28');
  svg.setAttribute('class', 'contour');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', CONTOUR[tone]);
  svg.append(path);
  return svg;
}

/** A word as a button that says it. */
function sayBtn(w: Word, ctx: ModeContext, english = true): HTMLButtonElement {
  const b = el('button', 'soundbtn');
  b.type = 'button';
  b.setAttribute('aria-label', `Hear ${w.p}, ${w.e}`);
  b.append(el('span', 'p', w.p), zh('h', w.h), ...(english ? [el('span', 'e', w.e)] : []));
  b.addEventListener('click', () => ctx.voice.say(w));
  return b;
}

/** Hear a word and pick from options; the answer is shown, and the card opens. */
function earCard(step: string, title: string, w: Word, options: { label: Node[]; right: boolean; name: string }[], ctx: ModeContext, enable: () => void): SoundCard {
  const hear = el('button', 'hear', 'Hear it'), slow = el('button', 'hear', 'Slowly'), tools = el('div', 'hearbtns');
  hear.type = slow.type = 'button';
  hear.addEventListener('click', () => ctx.voice.say(w));
  slow.addEventListener('click', () => ctx.voice.say(w, true));
  tools.append(hear, slow);
  const opts = el('div', 'lopts two'), after = el('p', 'lp');
  after.setAttribute('role', 'status');
  for (const o of options) {
    const b = el('button', 'lopt ear');
    b.type = 'button';
    if (o.right) b.dataset.right = '';
    b.setAttribute('aria-label', o.name);
    b.append(...o.label);
    b.addEventListener('click', () => {
      if (opts.classList.contains('done')) return;
      opts.classList.add('done');
      b.classList.add(o.right ? 'yes' : 'nope');
      opts.querySelector('[data-right]')!.classList.add('yes');
      if (o.right) ctx.sound.chime(2); else { ctx.sound.thunk(); ctx.voice.say(w); }
      after.textContent = `${o.right ? 'Yes' : 'It was'}: ${w.p}, ${w.e}.`;
      enable();
    });
    opts.append(b);
  }
  return { step, body: [el('h3', 'lh', title), tools, opts, after], locked: true, shown: () => ctx.voice.say(w) };
}

/** The introduction's cards, each made when it is reached. `enable` opens the way on from a question. */
export function soundsCards(ctx: ModeContext, enable: () => void): (() => SoundCard)[] {
  // every tone at least once, then two more
  const tones = shuffle([1, 2, 3, 4, ...shuffle([1, 2, 3, 4]).slice(0, TONE_QUESTIONS - 4)]);
  const asked = new Set<string>();
  const step = 'Sounds and tones';
  return [
    () => ({ step, body: [
      el('h3', 'lh', 'Pinyin: Chinese in letters'),
      el('p', 'lp', 'A Chinese character doesn’t spell out its sound. Pinyin does: it writes the sound in letters you know, and it is how people type Chinese on a phone.'),
      el('p', 'lp', 'Each character is one syllable. 你好, “hello”, is two characters and two syllables: nǐ hǎo. The marks over the vowels are the tones. Tap to hear it.'),
      row([sayBtn(word('你好|nǐhǎo'), ctx)])
    ] }),
    () => ({ step, body: [
      el('h3', 'lh', 'Four tones'),
      el('p', 'lp', 'Every syllable has a tune, and the tune is part of the word. The mark over the vowel draws it.'),
      ...TONE_ROWS.map(t => {
        const r = el('div', 'tonerow'), text = el('div', 'tonetext');
        text.append(el('strong', '', t.name), el('span', '', t.how));
        r.append(contour(t.tone), text, sayBtn(word(t.word), ctx, false));
        return r;
      }),
      el('p', 'lp small', 'Some syllables have no mark. They are short and light, like the second half of 妈妈 māma, “mum”.')
    ] }),
    () => ({ step, body: [
      el('h3', 'lh', 'The tune changes the word'),
      el('p', 'lp', 'Tap each pair, one after the other. The letters are the same; only the tone is different.'),
      ...TONE_PAIRS.map(p => row(p.map(id => sayBtn(word(id), ctx))))
    ] }),
    ...tones.map((tone, i) => () => {
      const id = shuffle(TONE_QUIZ[tone].slice()).find(x => !asked.has(x))!;
      asked.add(id);
      return earCard(`Which tone? · ${i + 1} of ${tones.length}`, 'Which tone do you hear?', word(id),
        TONE_ROWS.map(t => ({ label: [contour(t.tone), el('span', '', t.name)], right: t.tone === tone, name: t.name })), ctx, enable);
    }),
    () => ({ step, body: [
      el('h3', 'lh', 'Tones that change'),
      el('p', 'lp', 'Two third tones in a row are hard to say, so the first one rises instead: nǐ hǎo is said ní hǎo. The spelling stays the same.'),
      row([sayBtn(word('你好|nǐhǎo'), ctx)]),
      el('p', 'lp', '不 bù, “not”, becomes bú before a fourth tone: bù hǎo, but bú shì. 一 yī, “one”, changes too: yí before a fourth tone, and yì before the others. It stays yī in counting, dates and numbers like 第一, “first”. In the sentences here the pinyin already shows 不 and 一 as they are said.'),
      row([sayBtn(word('不客气|búkèqi'), ctx)])
    ] }),
    () => ({ step, body: [
      el('h3', 'lh', 'Letters that surprise'),
      el('p', 'lp', 'Most letters sound much as you’d expect. These don’t.'),
      ...LETTERS.map(l => {
        const r = el('div', 'tonerow'), text = el('div', 'tonetext');
        text.append(el('span', '', l.how));
        r.append(el('strong', 'letter', l.letters), text, sayBtn(word(l.word), ctx, false));
        return r;
      })
    ] }),
    ...shuffle(SOUND_PAIRS.slice()).map((pair, i) => () => {
      const id = pair[Math.random() < 0.5 ? 0 : 1];
      return earCard(`Which word? · ${i + 1} of ${SOUND_PAIRS.length}`, 'Which one do you hear?', word(id),
        pair.map(x => ({ label: [el('span', 'big', word(x).p)], right: x === id, name: word(x).p })), ctx, enable);
    })
  ];
}

function row(items: Node[]): HTMLElement { const r = el('div', 'soundrow'); r.append(...items); return r; }

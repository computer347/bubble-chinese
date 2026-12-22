import { PATH, LESSONS, LESSON_PARTS, lessonStates, partOf, type Unit } from '../content/path';
import type { LessonPlace } from '../game/progress';
import { SOUNDS_ID } from '../content/sounds';
import { $ } from './dom';

export interface PathViewDeps {
  reduceMotion: boolean;
  /** When each lesson was finished, by id. */
  done(): Readonly<Record<string, number>>;
  /** Where unfinished lessons were left, by id. */
  at(): Readonly<Record<string, LessonPlace>>;
  /** A lesson's bubble was popped (only open and finished lessons can be); `again`: from its beginning. */
  onLesson(index: number, from: HTMLElement, again?: boolean): void;
  /** Testing out of a unit was asked for. */
  onTest(unit: number, from: HTMLElement): void;
  /** A unit's culture note was asked for. */
  onNote(unit: Unit, from: HTMLElement): void;
  /** The side lesson: writing a finished lesson's characters. */
  onWrite(index: number, from: HTMLElement): void;
  /** The introduction to pinyin and tones. */
  onSounds(from: HTMLElement): void;
}

/**
 * The path: each unit a header (title, topic, its culture note) and its lessons as bubbles along a
 * winding trail. Finished lessons are ticked, the next one glows, later ones wait, locked.
 * Units still to be written are listed, so the whole way ahead is visible. Drawn into the Path tab.
 */
export class PathView {
  constructor(private readonly d: PathViewDeps) {}

  render(): void {
    const done = this.d.done(), at = this.d.at(), states = lessonStates(done);
    const finished = LESSONS.filter(x => done[x.lesson.id]).length;
    $('pathIntro').textContent = `${finished} of ${LESSONS.length} lessons done. Each teaches ten words, and they join your reviews in Today.`;
    let n = 0;
    $('pathUnits').replaceChildren(this.sounds(!!done[SOUNDS_ID], finished > 0), ...PATH.units.flatMap((u, ui) => {
      const parts: Node[] = [];
      if (ui > 0 && PATH.units[ui - 1].level !== u.level) parts.push(levelHead(u.level));
      const box = document.createElement('section');
      box.className = `punit${u.lessons.length ? '' : ' punit-later'}`;
      const head = document.createElement('header');
      head.className = 'punit-head';
      const zh = Object.assign(document.createElement('span'), { className: 'punit-zh', textContent: u.zh });
      zh.lang = 'zh-Hans';
      head.append(Object.assign(document.createElement('p'), { className: 'punit-no', textContent: `Unit ${ui + 1}` }),
        Object.assign(document.createElement('h3'), { className: 'punit-title', textContent: u.title }), zh,
        Object.assign(document.createElement('p'), { className: 'punit-topic', textContent: u.topic }));
      if (u.notes.length) {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'punit-note', textContent: 'Culture note' });
        b.addEventListener('click', () => this.d.onNote(u, b));
        head.append(b);
      }
      if (u.lessons.some(l => !done[l.id])) {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'punit-note punit-test', textContent: 'Test out' });
        b.dataset.test = u.id;
        b.setAttribute('aria-label', `Test out of unit ${ui + 1}, ${u.title}`);
        b.addEventListener('click', () => this.d.onTest(ui, b));
        head.append(b);
      }
      box.append(head);
      parts.push(box);
      if (!u.lessons.length) {
        box.append(Object.assign(document.createElement('p'), { className: 'punit-soon', textContent: 'Coming soon' }));
        return parts;
      }
      const trail = document.createElement('ol');
      trail.className = 'trail';
      for (const l of u.lessons) {
        const index = n++, state = states.get(l.id)!;
        const place = state === 'locked' ? undefined : at[l.id];
        const where = place ? `Part ${partOf(l, place.step)} of ${LESSON_PARTS}` : '';
        const li = document.createElement('li');
        li.className = `stop ${state}`;
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'stop-btn'; b.dataset.lesson = l.id;
        b.disabled = state === 'locked';
        b.setAttribute('aria-label', `Lesson ${index + 1}: ${l.title}, ${state === 'done' ? 'done' : state === 'open' ? 'next up' : 'locked'}${place ? `, go on from part ${partOf(l, place.step)}` : ''}`);
        const orb = Object.assign(document.createElement('span'), { className: `mode mini m-path${state === 'done' ? ' m-done' : ''}` });
        orb.append(Object.assign(document.createElement('span'), { className: 'stop-no', textContent: state === 'done' ? '✓' : String(index + 1) }));
        b.append(orb, Object.assign(document.createElement('span'), { className: 'stop-title', textContent: l.title }));
        b.addEventListener('click', () => this.d.onLesson(index, b));
        if (where) b.append(Object.assign(document.createElement('span'), { className: 'stop-place', textContent: where }));
        li.append(b);
        if (place) {
          const r = Object.assign(document.createElement('button'), { type: 'button', className: 'stop-write', textContent: 'Start again' });
          r.dataset.again = l.id;
          r.setAttribute('aria-label', `Start lesson ${index + 1} again from the beginning`);
          r.addEventListener('click', () => this.d.onLesson(index, r, true));
          li.append(r);
        }
        if (state === 'done') {
          const w = Object.assign(document.createElement('button'), { type: 'button', className: 'stop-write', textContent: 'Write' });
          w.dataset.write = l.id;
          w.setAttribute('aria-label', `Write the characters of lesson ${index + 1}`);
          w.addEventListener('click', () => this.d.onWrite(index, w));
          li.append(w);
        }
        trail.append(li);
      }
      box.append(trail);
      return parts;
    }));
  }

  /** The way into the introduction to pinyin and tones: first on the path, and a plain link once it is done. */
  private sounds(done: boolean, started: boolean): HTMLElement {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: `sounds-card${done ? ' done' : ''}` });
    b.dataset.sounds = '';
    b.append(Object.assign(document.createElement('span'), { className: 'sounds-t', textContent: 'Sounds and tones' }),
      Object.assign(document.createElement('span'), { className: 'sounds-s', textContent: done ? 'Done ✓ Go through it again any time.' : started ? 'How pinyin and the four tones work, in five minutes.' : 'New to Chinese? Start here: pinyin and the four tones, in five minutes.' }));
    b.addEventListener('click', () => this.d.onSounds(b));
    return b;
  }
}

/** Where the path moves up a level. */
function levelHead(level: number): HTMLElement {
  const h = Object.assign(document.createElement('header'), { className: 'path-level' });
  h.append(Object.assign(document.createElement('h2'), { className: 'tab-title', textContent: `HSK ${level}` }),
    Object.assign(document.createElement('p'), { className: 'path-intro', textContent: 'These lessons are a first draft, still to be checked by a Chinese speaker. It is read by your device’s voice for now.' }));
  return h;
}

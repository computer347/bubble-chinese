import { gsap } from 'gsap';
import { QUIZ_WORDS } from '../content/words';
import { Rating } from './memory';
import { setWords } from '../content/wordsets';
import { DETAILS } from '../engine/softbody';
import { Sound } from '../audio/sound';
import { Speech } from '../audio/speech';
import { Voice } from '../audio/voice';
import { Stage } from '../stage/stage';
import { Ambient } from '../render/ambient';
import { Bubble, type BubbleState, type Edge } from '../bubble/bubble';
import { Chips } from '../ui/chips';
import { Hud } from '../ui/hud';
import { Prompt } from '../ui/prompt';
import { bubblePicture } from '../render/film';
import { Slip } from '../ui/slip';
import { Dictation } from '../ui/dictation';
import { Drawer } from '../ui/drawer';
import { Shell, type Tab, type StartArg } from '../ui/shell';
import { Settings } from '../ui/menu';
import { Keep } from '../ui/keep';
import { Offline } from '../ui/offline';
import { LESSONS } from '../content/path';
import { todayLeft, TodayMode } from '../modes/today';
import { PathMode, type PathStatus } from '../modes/path';
import { ReadMode, type ReadStatus } from '../modes/read';
import { WriteMode, type WriteStatus } from '../modes/write';
import { PlugMode, type PlugStatus } from '../modes/plug';
import { MODES, type ModeId } from '../modes';
import type { Mode, ModeContext } from '../modes/mode';
import { LayeredMode } from '../modes/layered';
import type { Progress } from './progress';
import { $, fmt } from '../ui/dom';
import { fitBubble, type Rect } from '../ui/fit';
import { THEMES, type StyleId } from '../theme/themes';

export type GameState = 'home' | 'note' | Exclude<BubbleState, 'hidden'>;

export interface GameOptions {
  canvas: HTMLCanvasElement;
  progress: Progress;
  reduceMotion: boolean;
  /** End-to-end test mode: larger simulation steps so animations finish on slow software rendering. */
  e2e?: boolean;
}

/** A read-only view of the game, used by the end-to-end tests. */
export interface GameHandle {
  /** Leaves the shell and starts a mode (a lesson: mode 'path' with its start argument). */
  enter(mode: ModeId, arg?: StartArg): void;
  /** Abandons the current bubble (ungraded) and shows the home screen. */
  home(): void;
  /** Marks the first n path lessons finished, as if played (for tests of what they open). */
  finishLessons(n: number): void;
  /** Meets the first n quizzed words of the path in Words, as if popped once (for tests of what they open). */
  meetWords(n: number): void;
  snapshot(): {
    mode: ModeId | null;
    /** The shell's open tab. */
    tab: Tab;
    state: GameState; word: string | null; layers: number; totalLayers: number;
    correctEdge: Edge; score: number; streak: number; detail: number; asleep: boolean;
    /** Wrong answers on the current layer. */
    wrong: number;
    queue: string[];
    /** Words available at the chosen level, and how many are due. */
    pool: number; due: number; maxLevel: number;
    /** The last spoken prompt: how long it took to start (ms; null if it fell back), and whether the current word's clip is decoded. */
    voice: { latency: number | null; primed: boolean };
    /** The bubble's outer layer on screen, in CSS pixels. */
    ball: { x: number; y: number; r: number };
    /** Where the path is: map, a lesson card, a drill or the checkpoint. */
    path: PathStatus | null;
    read: ReadStatus | null;
    write: WriteStatus | null;
    plug: PlugStatus | null;
    /** The last fit: where the bubble was sent, when, and what it avoided. */
    lastFit: { y: number; r: number; at: number; obstacles: Array<{ l: number; t: number; r: number; b: number }> } | null;
  };
}

/** Wires the stage, the bubble, the panels and the modes together. */
export function startGame(opts: GameOptions): GameHandle {
  const { canvas, progress, reduceMotion } = opts;
  const sound = new Sound();
  const speech = new Speech();
  const voice = new Voice(speech);
  const pool = () => QUIZ_WORDS.filter(w => w.level <= progress.data.settings.maxLevel);
  // the chosen word set, when there is one with enough words to make bubbles of
  const practicePool = () => { const ids = progress.data.settings.practice; const set = ids ? setWords(ids) : []; return set.length ? set : pool(); };

  const stage = new Stage({ canvas, reduceMotion, e2e: opts.e2e });
  const chips = new Chips(reduceMotion, edge => bubble.autoPull(edge));
  const bubble = new Bubble(stage, sound, {
    thresholds: chips.thresholds,
    onTension: (edge, hot) => chips.setHot(edge, hot),
    onDetail: (idx, points) => {
      $('detailOut').textContent = fmt(points);
      $('detail').setAttribute('aria-valuetext', `${fmt(points)} points`);
      ($('detail') as HTMLInputElement).value = String(idx);
    }
  });
  stage.onResize(() => chips.measure());
  // the world behind the tabs in the ink style: lantern glows drifting
  const ambient = new Ambient(reduceMotion);
  stage.scene.add(ambient.group);
  stage.onResize(() => ambient.resize(stage.visW, stage.visH));
  stage.idle = () => bubble.asleep || bubble.state === 'hidden';
  stage.perf = {
    busy: () => bubble.state === 'popping' || bubble.dragging,
    lowerDetail: () => { if (bubble.detailIndex === 0) return false; bubble.setDetail(bubble.detailIndex - 1); return true; }
  };

  const hud = new Hud();
  const prompt = new Prompt(stage.backdrop);
  const drawer = new Drawer({ progress, voice, pool });
  const slip = new Slip({ sound, speech, voice, reduceMotion, slow: () => drawer.slow });
  const dictation = new Dictation(reduceMotion, text => { if (current instanceof LayeredMode) current.typed(text); });
  const session = { score: 0, streak: 0 };
  const updateHud = () => hud.stats({ ...session, learned: progress.learnedCount('words', pool()), total: pool().length });

  /* ---------- fit the bubble into the space the answers and panels leave ---------- */
  const shown = (el: Element): Rect | null => {
    if (!el.getClientRects().length || (el as HTMLElement).hidden) return null;
    const r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom };
  };
  let lastFit: { y: number; r: number; at: number; obstacles: Rect[] } | null = null;
  function fit(instant = false): void {
    const W = window.innerWidth, H = window.innerHeight, d = bubble.designed();
    const answers = dictation.shown ? [shown($('dictation'))] : chips.layoutRects();
    const panels = [...document.querySelectorAll('.corner, .topbar, #forgot')].map(shown);
    const obstacles = [...answers, ...panels].filter((q): q is Rect => !!q);
    // the resting bubble bobs 0.05 world units each way (none with reduced motion); a little more for spring lag
    const bob = reduceMotion ? 0 : 0.05 * 1.3 * H / stage.visH;
    const f = fitBubble({ W, H, x: W / 2, obstacles, maxR: d.r, prefY: d.y, tail: THEMES[progress.data.settings.style].tail, stay: THEMES[progress.data.settings.style].stay, bob });
    lastFit = { ...f, at: performance.now(), obstacles };
    bubble.place(f.y, f.r, instant);
  }
  stage.onResize(() => { if (playing) fit(true); });
  // re-fit whenever an answer or panel changes size after it was measured: a font arriving late
  // (Chinese characters load on demand), text wrapping, a longer question
  let refit = 0;
  const watch = new ResizeObserver(() => {
    if (!playing || refit) return;
    refit = requestAnimationFrame(() => { refit = 0; if (bubble.state !== 'popping' && bubble.state !== 'hidden') fit(); });
  });
  document.querySelectorAll('.ans, .corner, .topbar, #forgot, #dictation').forEach(el => watch.observe(el));

  const ctx: ModeContext = { stage, bubble, chips, hud, prompt, slip, dictation, sound, speech, voice, progress, session, pool, updateHud, fit, home: () => showHome(), practicePool };
  const modes = new Map<ModeId, Mode>(MODES.filter(m => m.make).map(m => [m.id, m.make!(ctx)]));
  let current: Mode | null = null;
  let currentId: ModeId | null = null;
  /** True once the chosen mode has started (after the home screen has faded). */
  let playing = false;

  /* ---------- the shell: four tabs, and the settings in You ---------- */
  const today = modes.get('today') as TodayMode;
  const home = new Shell({
    progress, voice, reduceMotion, modes: MODES, pool, practicePool,
    today: () => todayLeft(ctx, today.heardPool()),
    onEnter: (id, from, arg) => enter(id, arg, from),
    onTab: tab => { if (tab === 'you') { updateHud(); drawer.render(); } }
  });
  const settings = new Settings({
    progress,
    onStudy: () => { updateHud(); if (home.shown) home.render(); },
    onStyle: style => applyStyle(style)
  });

  /* ---------- style: Clear, or ink and lanterns; light or dark ---------- */
  const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)');
  const lookMode = (): 'light' | 'dark' => progress.data.settings.appearance ?? (systemDark?.matches ? 'dark' : 'light');
  // following the device: its switch changes the look too
  systemDark?.addEventListener?.('change', () => { if (!progress.data.settings.appearance) applyStyle(progress.data.settings.style); });
  function applyStyle(style: StyleId, instant = false): void {
    const theme = THEMES[style], mode = lookMode();
    document.body.classList.toggle('style-ink', style === 'ink');
    document.body.classList.toggle('style-clear', style !== 'ink');
    document.body.classList.toggle('look-dark', mode === 'dark');
    document.body.classList.toggle('look-light', mode === 'light');
    document.documentElement.style.colorScheme = mode;
    stage.palettes = theme.palettes[mode];
    stage.homeShare = theme.homeY;
    stage.homeY = stage.visH * theme.homeY;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.palettes[mode][0].bg);
    stage.backdrop.setStyle(theme.wallFonts, theme.paper);
    stage.commitPalette(0, instant);
    bubble.setTheme(theme);
    prompt.setInside(theme.wordInside);
    ambient.setStyle(style === 'ink', mode === 'dark');
    // the page's fonts changed, so the answers' sizes did too
    chips.measure();
    if (playing) fit();
  }
  /** Back to the shell, on the tab you left from. */
  function showHome(): void {
    if (bubble.state === 'popping') return;
    current?.stop();
    current = null; currentId = null; playing = false;
    chips.out();
    prompt.set('', false);
    home.show();
    ambient.show(true);
    updateHud();
  }
  /** Leaves the shell for a mode; `from` is the tapped button, whose orb zooms into the task. */
  function enter(id: ModeId, arg?: StartArg, from?: HTMLElement | null): void {
    const mode = modes.get(id);
    if (!home.shown || current || !mode) return;
    sound.unlock(); voice.unlock();
    sound.pop(false);
    current = mode; currentId = id;
    mode.prepare?.();
    const target = from ?? document.querySelector<HTMLElement>(`[data-mode="${id}"]`);
    ambient.show(false);
    // a game's first bubble grows out of the button it was started from
    const orb = target?.querySelector('.mode')?.getBoundingClientRect();
    const grows = orb && document.body.classList.contains('style-clear') && ['today', 'words', 'listen'].includes(id);
    bubble.comeFrom(grows ? { x: orb.left + orb.width / 2, y: orb.top + orb.height / 2, r: orb.width / 2 } : null);
    home.leave(target, () => { playing = true; mode.start(arg); });
  }
  $('homeBtn').addEventListener('click', () => showHome());

  /* ---------- controls ---------- */
  document.addEventListener('pointerdown', () => { sound.unlock(); voice.unlock(); }, { capture: true });
  document.addEventListener('keydown', () => { sound.unlock(); voice.unlock(); }, { capture: true });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (slip.open) slip.close(); else if (playing) showHome();
  });
  canvas.addEventListener('keydown', e => current?.key?.(e));
  const soundBtn = $('sound');
  function applySound(on: boolean): void {
    sound.setEnabled(on);
    speech.enabled = on;
    voice.enabled = on;
    if (!on) voice.stop();
    soundBtn.textContent = on ? 'Sound on' : 'Sound off';
    soundBtn.setAttribute('aria-pressed', String(on));
  }
  soundBtn.addEventListener('click', () => {
    sound.unlock();
    applySound(!sound.enabled);
    progress.set({ sound: sound.enabled });
  });
  $('wobble').addEventListener('input', e => bubble.setWobble(+(e.target as HTMLInputElement).value / 100));
  $('wobble').addEventListener('change', e => progress.set({ wobble: +(e.target as HTMLInputElement).value }));
  $('detail').addEventListener('input', e => {
    const input = e.target as HTMLInputElement, idx = +input.value;
    if (bubble.state === 'popping' || bubble.dragging) { input.value = String(bubble.detailIndex); return; }
    if (idx !== bubble.detailIndex) { bubble.setDetail(idx); bubble.poke(20, 0.03); progress.set({ detail: idx }); }
  });

  /* ---------- boot ---------- */
  /** Puts the saved settings in force: at the start, after a restore, and when another tab changes them. */
  function applySettings(instant = false): void {
    const s = progress.data.settings;
    ($('wobble') as HTMLInputElement).value = String(s.wobble);
    bubble.setWobble(s.wobble / 100);
    if (s.sound !== sound.enabled) applySound(s.sound);
    drawer.renderSlow();
    settings.render();
    applied = `${s.style} ${s.appearance}`;
    applyStyle(s.style, instant);
  }
  let applied = '';
  const keep = new Keep(progress, () => { applySettings(); home.render(); drawer.render(); updateHud(); });
  new Offline();
  progress.onChange = () => {
    keep.render();
    // mid-game only the numbers change; the look and lists follow on the home screen
    updateHud();
    if (playing || current) return;
    const s = progress.data.settings;
    if (applied !== `${s.style} ${s.appearance}`) applySettings(); else settings.render();
    home.render();
    if (home.tab === 'you') drawer.render();
  };

  // the round buttons wear a picture of the same soap film the game draws
  const picture = bubblePicture(stage.renderer);
  if (picture) document.documentElement.style.setProperty('--orb', `url(${picture})`);
  bubble.setDetail(progress.data.settings.detail ?? 1);
  stage.resize();
  applySettings(true);
  showHome();
  hud.modeLabel(null);
  if (!reduceMotion) gsap.from('.topbar', { opacity: 0, y: -10, duration: 0.8, delay: 0.3, ease: 'power2.out' });
  let clock = 0;
  stage.run(dt => { clock += dt; ambient.update(dt, clock); const ball = bubble.update(dt); prompt.follow(bubble.inside()); return ball; });
  document.fonts?.ready.then(() => { stage.backdrop.layout(); chips.measure(); }).catch(() => {});

  // the bubble is hidden while playing only between a burst core and the next bubble, while the slip is up
  const state = (): GameState => !playing ? 'home' : bubble.state === 'hidden' ? 'note' : bubble.state;
  // the layered mode being played, or Words while at home
  const layered = () => (current instanceof LayeredMode ? current : current instanceof PathMode ? current.layered() ?? modes.get('words') as LayeredMode : modes.get('words') as LayeredMode);
  return {
    enter,
    home: showHome,
    meetWords: n => {
      const ids = LESSONS.flatMap(x => x.lesson.words).filter(id => QUIZ_WORDS.some(w => w.id === id)).slice(0, n);
      for (const id of ids) progress.review('words', id, Rating.Good);
      if (!playing) home.render();
    },
    finishLessons: n => { for (const x of LESSONS.slice(0, n)) progress.completeLesson(x.lesson.id); if (!playing) home.render(); },
    snapshot: () => { const words = layered(); return {
      mode: currentId, tab: home.tab, state: state(), word: words.word?.h ?? null, layers: bubble.layers, totalLayers: bubble.totalLayers, correctEdge: words.correctEdge,
      score: session.score, streak: session.streak, detail: DETAILS[bubble.detailIndex].level, asleep: bubble.asleep, wrong: words.wrongThisLayer,
      queue: words.queue(),
      pool: pool().length, due: progress.dueCount('words', pool()), maxLevel: progress.data.settings.maxLevel,
      voice: { latency: voice.lastLatency, primed: !!words.word && voice.primed(words.word) },
      ball: bubble.screenCircle(),
      path: current instanceof PathMode ? current.snapshot() : null,
      read: current instanceof ReadMode ? current.snapshot() : null,
      write: current instanceof WriteMode ? current.snapshot() : null,
      plug: current instanceof PlugMode ? current.snapshot() : null,
      lastFit: lastFit && { ...lastFit, now: bubble.fitState() }
    }; }
  };
}

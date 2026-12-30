// Трейлер AI Race: 100 секунд, 1920×1080, 30 кадров в секунду — из настоящего движка игры.
// Кадры рисуются строго по порядку: promo.frame(n) двигает заезды и рисует кадр n. Всё из seed —
// один и тот же трейлер при каждом запуске. Звук синтезирует tools/promo/sound.mjs по promo.cues и promo.engine.
// Запуск — node tools/promo/render.mjs (поднимает Vite, Chromium рисует, ffmpeg склеивает).
import { Camera, drawTrack, getPalette, UI_FONT, MONO_FONT } from '../../engine/draw/render.ts';
import { drawCar, drawTraffic } from '../../engine/draw/car-draw.ts';
import { drawCockpit } from '../../engine/draw/cockpit/scene.ts';
import { Chase, viewOf, project, CHASE, type Ground, type View } from '../../engine/draw/cockpit/camera.ts';
import { Car, BODIES, maxTicksFor, SOFT_BUMPS, type BodyKind } from '../../engine/world/car.ts';
import { getTrainingTrack, generateTrack, lapOf, type Track } from '../../engine/world/track.ts';
import { withTraffic, trafficAt, type TrafficSpot } from '../../engine/world/traffic.ts';
import { groundAt } from '../../engine/world/hills.ts';
import { parseCarFile } from '../../engine/course/car-file.ts';
import { cloneBrain, type Brain } from '../../engine/net/brain.ts';
import { mulberry32, hashString } from '../../engine/core/utils.ts';
import { thinkVariants } from '../../student/think.js';
import { BOTS } from '../../app/generated/bots.js';
import { useWorld, drawWeather, type WorldName } from './worlds.ts';
import { drawPresents, presentsClicks, presentsNeon, PRESENTS } from './presents.ts';
import { skyUnder } from './sky.ts';
import { drawNet, neuronAt, type NetCam } from './brain3d.ts';
import { drawFlares, vehiclesOf, streaks, whip } from './cinema.ts';

export const FPS = 30;
export const W = 1920, H = 1080;
const BPM = 120;
const BEAT = 60 / BPM;

// ── время ──
const T = {
  intro: 0, open: PRESENTS.end, vision: 11, brain: 17, gen1: 21, gen12: 27, gen60: 31, title: 37,
  montage: 39.5, final: 81.5, logo: 90.5, sign: 96, end: 100.5,
};
export const DURATION = T.end;

// ── холсты ──
const out = document.querySelector<HTMLCanvasElement>('#promo')!;
const octx = out.getContext('2d')!;
const layer = Object.assign(document.createElement('canvas'), { width: W, height: H });
const ctx = layer.getContext('2d')!;
const rnd = mulberry32(hashString('трейлер AI Race'));

// ── звук: что и когда прозвучит (sound.mjs) ──
type Cue = { t: number; kind: string; gain?: number; dur?: number; pitch?: number };
const cues: Cue[] = [];
const engine: ({ speed: number; gas: number; hill: number; air: number; slow: number } | null)[] = [];
const cue = (t: number, kind: string, extra: Partial<Cue> = {}) => cues.push({ t, kind, ...extra });

// ── мелочи ──
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

type Bot = { name: string; color: string; body: BodyKind; brain: Brain; sensors: ReturnType<typeof parseCarFile>['sensors']; think: (typeof thinkVariants)['smooth']['think']; thinkId: string };
function bot(name: string): Bot {
  const file = BOTS.find((b) => b.name === name)!;
  const p = parseCarFile(file);
  return { name, color: file.color, body: file.body as BodyKind, brain: p.brain, sensors: p.sensors, think: thinkVariants[p.thinkId as keyof typeof thinkVariants].think, thinkId: p.thinkId };
}
const TORETTO = bot('Торетто'), BABUSHKA = bot('Бабушка');
const HERO = { ...TORETTO, color: '#ffd60a' }; // в трейлере герой — жёлтый, как «ты» в игре

/** Мозг, встряхнутый на amount: так выглядит рой на разных поколениях */
function shaken(brain: Brain, amount: number, rate = 1): Brain {
  const b = cloneBrain(brain);
  const noise = () => (rnd() + rnd() + rnd() - 1.5) * 2 * amount;
  for (const l of b.layers) {
    l.weights = l.weights.map((row) => row.map((w) => (rnd() < rate ? w + noise() : w)));
    l.biases = l.biases.map((w) => (rnd() < rate ? w + noise() : w));
  }
  return b;
}

const grounds = new WeakMap<Track, Ground>();
function groundOf(track: Track): Ground | null {
  if (!track.hills) return null;
  let g = grounds.get(track);
  if (!g) grounds.set(track, (g = (x, y) => groundAt(track, x, y)));
  return g;
}

// ── аварии: искры, обломки, дым — в координатах трассы ──
type Spark = { x: number; y: number; vx: number; vy: number; life: number; hue: number };
type Chip = { x: number; y: number; vx: number; vy: number; a: number; va: number; life: number; color: string; w: number; h: number };
type Puff = { x: number; y: number; vx: number; vy: number; r: number; life: number };
let sparks: Spark[] = [];
let chips: Chip[] = [];
let puffs: Puff[] = [];
function clearFx(): void { sparks = []; chips = []; puffs = []; wrecks.clear(); }
function burst(x: number, y: number, n = 16, power = 1): void {
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, v = (1.5 + rnd() * 5) * power;
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, hue: 20 + rnd() * 40 });
  }
}
/** Большой удар: искры веером по ходу, куски кузова цвета машины, клубы дыма */
function smash(x: number, y: number, angle: number, color: string, power = 1): void {
  for (let i = 0; i < 60 * power; i++) {
    const a = angle + (rnd() - 0.5) * 2.6, v = (2 + rnd() * 9) * power;
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1 + rnd() * 0.6, hue: 15 + rnd() * 45 });
  }
  for (let i = 0; i < 26 * power; i++) {
    const a = angle + (rnd() - 0.5) * 3.4, v = (1 + rnd() * 6) * power;
    chips.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, a: rnd() * 6, va: (rnd() - 0.5) * 0.8, life: 1, color: rnd() < 0.3 ? '#cfd8e3' : color, w: 2 + rnd() * 6, h: 2 + rnd() * 4 });
  }
  for (let i = 0; i < 14 * power; i++) {
    const a = rnd() * Math.PI * 2, v = rnd() * 1.4;
    puffs.push({ x: x + Math.cos(a) * 6, y: y + Math.sin(a) * 6, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 8 + rnd() * 10, life: 1 });
  }
}
/** Разбитая машина ещё катится и крутится — только для глаза, заезд уже кончился */
type Wreck = { dx: number; dy: number; da: number; vx: number; vy: number; spin: number };
const wrecks = new Map<object, Wreck>();
function wreck(key: object, angle: number, speed: number, spinDir = rnd() < 0.5 ? -1 : 1): void {
  const v = speed * 0.55;
  wrecks.set(key, { dx: 0, dy: 0, da: 0, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, spin: spinDir * (0.05 + speed * 0.028) });
}
function slide(w: Wreck, ticks: number): void {
  for (let k = 0; k < ticks; k++) {
    w.dx += w.vx; w.dy += w.vy; w.da += w.spin;
    w.vx *= 0.93; w.vy *= 0.93; w.spin *= 0.94;
  }
}
/** Машина с заносом: та же, но сдвинута и повёрнута */
function wrecked<C extends { x: number; y: number; angle: number }>(car: C, key: object = car): C {
  const w = wrecks.get(key);
  return w ? Object.assign(Object.create(Object.getPrototypeOf(car)), car, { x: car.x + w.dx, y: car.y + w.dy, angle: car.angle + w.da }) : car;
}
function drawSparks(c: CanvasRenderingContext2D, pace = 1): void {
  // дым — снизу, обычным смешением
  c.save();
  for (const p of puffs) {
    c.fillStyle = `rgb(60 62 70 / ${0.32 * p.life})`;
    c.beginPath(); c.arc(p.x, p.y, p.r, 0, Math.PI * 2); c.fill();
    p.x += p.vx * pace; p.y += p.vy * pace; p.vx *= 0.97; p.vy *= 0.97; p.r += 0.45 * pace; p.life -= 0.012 * pace;
  }
  for (const p of chips) {
    c.save();
    c.translate(p.x, p.y); c.rotate(p.a);
    c.globalAlpha = Math.min(1, p.life * 1.6);
    c.fillStyle = p.color; c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    c.restore();
    p.x += p.vx * pace; p.y += p.vy * pace; p.a += p.va * pace;
    const f = Math.pow(0.9, pace); p.vx *= f; p.vy *= f; p.va *= f; p.life -= 0.008 * pace;
  }
  c.restore();
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.lineCap = 'round';
  for (const s of sparks) {
    c.strokeStyle = `hsl(${s.hue} 100% ${55 + 30 * Math.min(1, s.life)}% / ${Math.min(1, s.life)})`;
    c.lineWidth = 2.2;
    c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(s.x - s.vx * 2.5, s.y - s.vy * 2.5); c.stroke();
    s.x += s.vx * pace; s.y += s.vy * pace; const f = Math.pow(0.9, pace); s.vx *= f; s.vy *= f; s.life -= 0.045 * pace;
  }
  c.restore();
  sparks = sparks.filter((s) => s.life > 0);
  chips = chips.filter((p) => p.life > 0);
  puffs = puffs.filter((p) => p.life > 0);
}

// ── удары: тряска, вспышка и «двоина» в посте; время находится по ходу заезда ──
const impacts: { t: number; power: number; roll?: number }[] = [];
function impact(t: number, power: number, sound = true, roll = 0): void {
  impacts.push({ t, power, roll });
  if (sound) cue(t, 'crash', { gain: Math.min(1.3, 0.5 + power * 0.6) });
}

// ── трюк: «мозг» перед аварией — газ в пол, тормоз забыт, руль в сторону ──
let nowTick = 0; // тик заезда, который сейчас считается: Ride ставит его перед шагом
function reckless(driver: Bot, from: number, len: number, steer: -1 | 0 | 1): Bot {
  const think: Bot['think'] = (inputs, brain) => {
    const o = driver.think(inputs, brain).slice();
    if (nowTick >= from) {
      o[0] = 1; o[1] = 0;
      const turning = nowTick < from + len;
      o[2] = turning && steer < 0 ? 1 : 0; o[3] = turning && steer > 0 ? 1 : 0;
    }
    return o;
  };
  return { ...driver, think };
}

// ── вид сверху: своя камера — двигаем её сами ──
const cam = new Camera();
function fitCam(track: Track, zoom = 1, insetTop = 0, insetBottom = 0): { x: number; y: number; scale: number } {
  cam.mode = 'fit';
  cam.inset = { top: insetTop, bottom: insetBottom };
  cam.update(layer, track, null, 1);
  cam.inset = { top: 0, bottom: 0 };
  return { x: cam.x, y: cam.y, scale: cam.scale * zoom };
}
function aim(x: number, y: number, scale: number): void {
  cam.x = x; cam.y = y; cam.scale = scale; cam.ready = true; cam.tags = [];
}
function drawTop(track: Track, tick: number, traffic = trafficAt(track, track.traffic, tick)): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = getPalette().board;
  ctx.fillRect(0, 0, W, H);
  cam.apply(ctx, layer);
  drawTrack(ctx, track, cam, tick);
  drawTraffic(ctx, traffic);
}

/** Машина в заезде с её трассой и тиком */
class Ride {
  track: Track; car: Car; tick = 0; max: number; delay: number;
  constructor(track: Track, driver: Bot, bumps = SOFT_BUMPS, delay = 0) {
    this.track = track; this.delay = delay;
    this.car = new Car(track, { brain: driver.brain, think: driver.think, sensors: driver.sensors, bumps });
    this.max = maxTicksFor(track);
  }
  step(n = 1): void {
    for (let k = 0; k < n; k++) {
      nowTick = this.tick - this.delay;
      if (!this.car.done && nowTick >= 0) this.car.step(this.track, this.max, trafficAt(this.track, this.track.traffic, this.tick));
      this.tick++;
    }
  }
}

/**
 * Камера-стабилизатор: машина стоит в кадре на одной высоте, а качается мир. В игре камера на горке
 * меняет наклон рывком — на вершине машина прыгала по кадру, и смаз рисовал её дважды
 */
const carScreenY = new WeakMap<object, number>();
function steady(chase: Chase, car: Car, ground: Ground | null): View {
  const flat = viewOf({ ...chase, bob: 0 }, layer, ground);
  const at = project(flat, car.x, car.y, 12);
  if (!at || !ground) return viewOf(chase, layer, ground);
  const want = carScreenY.get(chase) ?? at.y;
  const y = lerp(want, H * 0.8, 0.04); // медленно возвращается на своё место, без рывков
  carScreenY.set(chase, y);
  return viewOf({ ...chase, pitch: chase.pitch + (y - at.y) / flat.focal }, layer, ground);
}
/** Сколько света от фар в этом мире: ночью — во всю силу, днём — чуть-чуть */
let lights = 1;

/** Вид из машины: камера на пружине, как в игре */
class Cockpit {
  chase = new Chase();
  ride: Ride; color: string; body: BodyKind; view: View | null = null;
  constructor(ride: Ride, color: string, body: BodyKind) { this.ride = ride; this.color = color; this.body = body; }
  warm(ticks: number, before: number): void {
    // подъехать к нужному месту без рисунка; последние кадры — с камерой, чтобы она успела встать за машиной
    this.ride.step(Math.max(0, ticks - before));
    for (let k = 0; k < before; k += 2) { this.ride.step(2); this.follow(); }
  }
  follow(): void { this.chase.follow(this.ride.car, CHASE.smooth, false, groundOf(this.ride.track)); }
  draw(): void {
    const { track, car, tick } = this.ride;
    const ground = groundOf(track);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const view = (this.view = steady(this.chase, car, ground));
    const traffic = trafficAt(track, track.traffic, tick);
    drawCockpit(ctx, track, view, { me: { car, color: this.color, body: this.body }, traffic, tick, dpr: 1.4, rays: true });
    skyUnder(ctx, view, skyOf, W);
    drawFlares(ctx, view, vehiclesOf([car], traffic), lights);
  }
}

// ─────────────────────────────── сцены ───────────────────────────────

type Shot = {
  from: number; to: number; enter?: () => void; draw: (t: number, f: number) => void;
  top?: boolean; calm?: boolean; hud?: boolean;
  /** обстановка: по умолчанию ночь игры (тёмная тема) */
  world?: WorldName;
  /** кадр-плашка: без смаза; raw — ещё и без свечения и цвета «как в кино» (заставка с маркой) */
  flat?: boolean; raw?: boolean;
};
const shots: Shot[] = [];
/** Мир для последней добавленной сцены */
const inWorld = (name: WorldName): void => { shots[shots.length - 1].world = name; };
/** Чьё небо подкладывать под вид из машины — мир текущей сцены */
let skyOf: WorldName = 'night';

// 0. Заставка: «sasarik.com представляет…» — плитки-флапы, как у марки reely
shots.push({
  from: T.intro, to: T.open, flat: true, raw: true,
  enter() { engineOn = false; },
  draw(t) { ctx.setTransform(1, 0, 0, 1, 0, 0); drawPresents(ctx, t, W, H); },
});
/** Звук доски sasarik.com, начиная с from */
function presentsSound(from: number, gain = 1): void {
  for (const at of presentsClicks()) cue(from + at, 'flap', { gain: 0.55 * gain });
  cue(from + PRESENTS.litAt, 'hit', { gain: 0.45 * gain });
  cue(from + PRESENTS.litAt + 0.05, 'ping', { gain: 0.35 * gain });
  for (const [at, dur] of presentsNeon()) cue(from + at, 'neon', { dur, gain });
}
presentsSound(T.intro);

// 1. Холодное начало: машина в темноте, потом трогается — загораются лучи
const warmup = getTrainingTrack('warmup');
let heroRide: Ride;
const heroCam = { x: 0, y: 0, scale: 3.2 };
shots.push({
  from: T.open, to: T.vision, top: true, world: 'neon',
  enter() {
    heroRide = new Ride(warmup, HERO);
    heroCam.x = heroRide.car.x; heroCam.y = heroRide.car.y;
  },
  draw(t) {
    const go = t > OPEN_GO; // до этого стоит, фары горят; трогается на «ОБУЧЕННАЯ ТОБОЙ»
    if (go) heroRide.step(t > OPEN_GO + 1 ? 2 : 1);
    const car = heroRide.car;
    // камера медленно отъезжает и догоняет машину
    const zoom = lerp(3.4, 1.9, ease((t - OPEN_GO + 0.8) / 3.5));
    heroCam.x = lerp(heroCam.x, car.x + Math.cos(car.angle) * 90, 0.08);
    heroCam.y = lerp(heroCam.y, car.y + Math.sin(car.angle) * 90, 0.08);
    aim(heroCam.x, heroCam.y, zoom);
    drawTop(warmup, heroRide.tick, null);
    drawCar(ctx, go ? car : { ...car, controls: { gas: 0, brake: 1, left: 0, right: 0 } }, { color: HERO.color, body: HERO.body, sensors: t > OPEN_GO - 0.05, number: 1 });
    // темнота вокруг: виден только круг света
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const light = lerp(0.05, 1, ease((t - OPEN_GO + 1.6) / 2.4));
    const g = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, lerp(260, 1400, light));
    g.addColorStop(0, 'rgb(0 0 0 / 0)');
    g.addColorStop(1, `rgb(0 0 0 / ${lerp(0.97, 0.35, light)})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  },
});
// сердце вместо музыки: редкие удары, каждая надпись приходит на удар, к зрению удары частят,
// а под зрением бьются в темп будущей музыки — и перетекают в неё
const HEART = (() => {
  const beats: number[] = [];
  let at = T.open + 0.4, gap = 1.0;
  while (at < T.vision - 0.3) { beats.push(at); at += gap; gap = Math.max(0.62, gap - 0.055); }
  for (let b = T.vision + 0.75; b < T.gen1 - 0.4; b += BEAT) beats.push(b); // и под мозгом — тем же темпом
  return beats;
})();
const OPEN_BEATS = HEART.filter((b) => b < T.vision);
const OPEN_GO = OPEN_BEATS[5] - T.open; // на шестом ударе машина трогается
HEART.forEach((b) => cue(b, 'heart', { gain: b < T.vision ? 0.75 + 0.25 * (b - T.open) / (T.vision - T.open) : 0.6 }));
cue(T.open + OPEN_GO, 'whoosh', { gain: 0.5 });
// вокруг сердца — как в трейлерах: струны дрожат и растут, на каждую надпись — тёмная нота рояля,
// перед надписью — вдох задом наперёд, машина трогается — низ проваливается
cue(T.open + 0.3, 'tension', { dur: T.vision - T.open - 0.6 });
[1, 3, 5].forEach((k, i) => cue(OPEN_BEATS[k], 'piano', { pitch: [26, 24, 26][i], gain: [0.8, 0.9, 1.2][i] }));
cue(OPEN_BEATS[3], 'swell', { dur: 1.0, gain: 0.6 });
cue(OPEN_BEATS[5], 'swell', { dur: 1.3, gain: 0.85 });
cue(T.open + OPEN_GO, 'subdrop', { gain: 0.8 });
cue(T.vision, 'swell', { dur: 1.4, gain: 0.9 });
cue(T.vision + 0.75, 'subdrop', { gain: 0.7, dur: 1.2 });

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  if (w <= 0) return;
  c.roundRect(x, y, w, h, r);
}

// 3. Рой: поколение 1 — все в кювете, 12 — дальше, 60 — рекой
const snake = getTrainingTrack('snake');
type Swarm = { cars: Car[]; colors: string[]; bodies: BodyKind[]; crashed: boolean[]; tick: number; max: number; stagger: number };
let swarm: Swarm;
function newSwarm(amount: number, rate: number, stagger: number): Swarm {
  const cars: Car[] = [], colors: string[] = [], bodies: BodyKind[] = [];
  for (let i = 0; i < 100; i++) {
    // у каждой машины своя доза встряски: кто-то почти лучший, кто-то совсем мимо
    const brain = shaken(TORETTO.brain, amount * (0.25 + 1.5 * rnd()), rate);
    cars.push(new Car(snake, { brain, think: TORETTO.think, sensors: TORETTO.sensors, bumps: 1 }));
    colors.push(`hsl(${Math.round(rnd() * 360)} 85% 60%)`);
    bodies.push(BODIES[Math.floor(rnd() * BODIES.length)]);
  }
  return { cars, colors, bodies, crashed: cars.map(() => false), tick: 0, max: maxTicksFor(snake), stagger };
}
let swarmAcc = 0;
let fxPace = 1; // скорость частиц в этом кадре: 1 — обычная, меньше — замедление
/** pace — тиков за кадр, может быть дробным (замедление) */
function stepSwarm(pace: number, t: number): void {
  swarmAcc += pace;
  const n = Math.floor(swarmAcc);
  swarmAcc -= n;
  fxPace = pace / 2;
  for (let k = 0; k < n; k++) {
    // колонна: машина выезжает через stagger тиков после соседки — рой тянется по трассе рекой
    swarm.cars.forEach((c, i) => { if (!c.done && swarm.tick >= i * swarm.stagger) c.step(snake, swarm.max, null); });
    swarm.tick++;
    for (const c of swarm.cars) { const w = wrecks.get(c); if (w) slide(w, 1); }
  }
  let fresh = 0;
  swarm.cars.forEach((c, i) => {
    if (c.status === 'crashed' && !swarm.crashed[i]) {
      swarm.crashed[i] = true;
      wreck(c, c.angle, c.crashSpeed);
      if (c.crashSpeed > 2.5 && fresh < 3) smash(c.x, c.y, c.angle, swarm.colors[i], 0.35);
      else burst(c.x, c.y, 14);
      fresh++;
    }
  });
  if (fresh) cue(t, 'crunch', { gain: Math.min(1, 0.25 + fresh * 0.12) });
  if (fresh >= 4) impact(t, 0.35, false);
}
const swarmView = { x: 0, y: 0, scale: 1 };
function drawSwarm(): void {
  aim(swarmView.x, swarmView.y, swarmView.scale);
  drawTop(snake, swarm.tick, null);
  // сначала разбитые, сверху — едущие
  const order = swarm.cars.map((_, i) => i).sort((a, b) => Number(!swarm.cars[a].done) - Number(!swarm.cars[b].done));
  // ярко — первые десять, остальные полупрозрачные: иначе фары сотни машин сливаются в одно пятно
  for (const i of order) drawCar(ctx, wrecked(swarm.cars[i]), { color: swarm.colors[i], body: swarm.bodies[i], alpha: swarm.cars[i].done ? 0.7 : i < 10 ? 1 : 0.45 });
  drawSparks(ctx, fxPace);
}
function swarmShot(from: number, to: number, amount: number, rate: number, speed: number | ((t: number) => number), zoom: [number, number] | ((k: number) => number), stagger = 0, pre = 0): void {
  shots.push({
    from, to, top: true,
    enter() {
      swarm = newSwarm(amount, rate, stagger); clearFx(); swarmAcc = 0;
      if (pre) { const before = cues.length, hits = impacts.length; stepSwarm(pre, from); clearFx(); cues.length = before; impacts.length = hits; } // разгон — без искр и звука
      const v = fitCam(snake, 1, 0, 120);
      Object.assign(swarmView, v);
      if (pre) { // камера сразу над стаей, а не прилетает к ней
        const z = typeof zoom === 'function' ? zoom(0) : zoom[0], pull = clamp01(z - 1) * 0.8;
        const cx = swarm.cars.reduce((s, c) => s + c.x, 0) / swarm.cars.length, cy = swarm.cars.reduce((s, c) => s + c.y, 0) / swarm.cars.length;
        swarmView.x = lerp(v.x, cx, pull); swarmView.y = lerp(v.y, cy, pull);
      }
    },
    draw(t) {
      stepSwarm(typeof speed === 'number' ? speed : speed(t), from + t);
      const base = fitCam(snake, 1, 0, 120);
      const k = (t) / (to - from);
      const z = typeof zoom === 'function' ? zoom(k) : lerp(zoom[0], zoom[1], ease(k));
      swarmView.scale = base.scale * z;
      // крупнее — смотрим на середину стаи
      const alive = swarm.cars.filter((c) => !c.done);
      const lead = alive.length ? alive : swarm.cars;
      const cx = lead.reduce((s, c) => s + c.x, 0) / lead.length, cy = lead.reduce((s, c) => s + c.y, 0) / lead.length;
      const pull = clamp01(z - 1) * 0.8;
      swarmView.x = lerp(swarmView.x, lerp(base.x, cx, pull), 0.08);
      swarmView.y = lerp(swarmView.y, lerp(base.y, cy, pull), 0.08);
      drawSwarm();
    },
  });
}
// хаос: первые секунды — рапидом и крупно, видно, как машины летят в бордюр и крутятся
// хаос — в снегопад, эволюция — рекой по закатной пустыне
swarmShot(T.gen1, T.gen12, 2.0, 1, (t) => (t < 0.3 ? 2 : t < 3.8 ? 0.7 : lerp(0.7, 2.4, ease((t - 3.8) / 0.8))), (k) => lerp(2.1, 1.4, ease((k - 0.6) / 0.35)), 0, 64);
inWorld('winter');
// отбор: половина уже держит дорогу, остальные ещё вылетают — ночью, под фарами
swarmShot(T.gen12, T.gen60, 0.55, 0.8, 3, [1.6, 1.2], 2, 90);
inWorld('night');
swarmShot(T.gen60, T.title, 0.12, 0.5, 5, [1.9, 1.05], 4, 120);
inWorld('desert');
cue(T.gen1 - 1.6, 'riser', { dur: 1.6 });
cue(T.gen1, 'braam', { gain: 1 });
cue(T.gen1, 'boom', { gain: 1 });
cue(T.gen12, 'hit', { gain: 0.8 }); cue(T.gen12 - 0.18, 'whoosh', { gain: 0.6 });
cue(T.gen60, 'hit', { gain: 0.9 }); cue(T.gen60 - 0.18, 'whoosh', { gain: 0.6 });
cue(T.gen1, 'pulse', { dur: T.title - T.gen1 });
cue(T.title - 1.6, 'riser', { dur: 1.6 });

// 4. Заставка «ОНИ УЧАТСЯ САМИ» — поверх рой уходит в темноту
shots.push({
  from: T.title, to: T.montage, top: true, world: 'desert',
  draw(t) {
    stepSwarm(5, T.title + t);
    swarmView.scale *= 1.0025;
    drawSwarm();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgb(4 5 9 / ${0.55 + 0.35 * ease(t / 2)})`; ctx.fillRect(0, 0, W, H);
  },
});
cue(T.title, 'braam', { gain: 1.1 });
cue(T.title, 'boom', { gain: 1 });
cue(T.montage - 0.9, 'reverse', { dur: 0.9 });

// 5. Нарезка под барабаны: горки из кабины, встречка, развилка, серпантин, гонка
const hills = withTraffic(getTrainingTrack('hills'), 'all');
const highway = withTraffic(getTrainingTrack('highway'), 'all');
const maze = withTraffic(getTrainingTrack('maze'), 'same');
const serpentine = withTraffic(getTrainingTrack('serpentine'), 'all');
const raceTrack = withTraffic(generateTrack('гонка'), 'all');

/** Тик, на котором машина впервые сделала что-то (по предикату): подъехать к нему заранее */
function findTick(track: Track, driver: Bot, when: (c: Car, tick: number) => boolean, from = 0): number {
  const r = new Ride(track, driver);
  while (!r.car.done && r.tick < r.max) { r.step(1); if (r.tick > from && when(r.car, r.tick)) return r.tick; }
  return from;
}

let cock: Cockpit;
let engineOn = false;
let slowmo = 0;
type Look = { color: string; body: BodyKind };
type CockpitOpts = { slow?: (t: number) => number; driver?: Bot; bumps?: number; look?: Look };
function cockpitShot(from: number, to: number, track: Track, startTick: number, opts: CockpitOpts = {}): void {
  let crashAt = -1;
  shots.push({
    from, to,
    enter() {
      const look = opts.look ?? HERO;
      cock = new Cockpit(new Ride(track, opts.driver ?? HERO, opts.bumps ?? SOFT_BUMPS), look.color, look.body);
      cock.warm(startTick, 50);
      engineOn = true; crashAt = -1; screenFx.length = 0; cracks = null;
    },
    draw(t) {
      // после аварии — полсекунды замедления, потом снова как было
      const sinceCrash = crashAt < 0 ? -1 : t - crashAt;
      slowmo = opts.slow ? opts.slow(t) : sinceCrash >= 0 && sinceCrash < 0.7 ? 1 : 0;
      // замедление: тик за кадр вместо двух — плавно; через кадр было бы рывками, машина будто замирает
      const n = slowmo > 0.5 ? 1 : 2;
      for (let k = 0; k < n; k++) { cock.ride.step(1); cock.follow(); }
      const car = cock.ride.car;
      if (crashAt < 0 && car.status === 'crashed') {
        crashAt = t;
        impact(from + t, 1.5, true, (car.steer >= 0 ? 1 : -1) * 0.05);
        cue(from + t, 'slowmo', { dur: 0.7 });
        windshield(W / 2 + car.steer * 260, H * 0.6, car.crashSpeed);
      }
      cock.draw();
    },
  });
}

// ── удар в кабине: искры и стекло летят в камеру, по «объективу» — трещины ──
type Bit = { x: number; y: number; vx: number; vy: number; life: number; glass: boolean; a: number; va: number; size: number };
const screenFx: Bit[] = [];
let cracks: { x: number; y: number; lines: [number, number][][] } | null = null;
function windshield(x: number, y: number, speed: number): void {
  const power = 0.6 + speed / 6;
  for (let i = 0; i < 140 * power; i++) {
    const a = -Math.PI / 2 + (rnd() - 0.5) * Math.PI * 1.7, v = (6 + rnd() * 26) * power;
    screenFx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1 + rnd() * 0.5, glass: false, a: 0, va: 0, size: 2 + rnd() * 2 });
  }
  for (let i = 0; i < 60 * power; i++) {
    const a = rnd() * Math.PI * 2, v = (4 + rnd() * 18) * power;
    screenFx.push({ x: x + (rnd() - 0.5) * 120, y: y + (rnd() - 0.5) * 60, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6, life: 1.4, glass: true, a: rnd() * 6, va: (rnd() - 0.5) * 0.5, size: 6 + rnd() * 22 });
  }
  // трещины: лучи от точки удара, каждый — ломаная, плюс кольца-перемычки
  const lines: [number, number][][] = [];
  const rays = 13;
  const tips: [number, number][][] = [];
  for (let r = 0; r < rays; r++) {
    let a = (r / rays) * Math.PI * 2 + rnd() * 0.3, px = x, py = y;
    const ray: [number, number][] = [[px, py]];
    const len = 260 + rnd() * 520;
    for (let d = 0; d < len; d += 40 + rnd() * 50) { a += (rnd() - 0.5) * 0.35; px += Math.cos(a) * 55; py += Math.sin(a) * 55; ray.push([px, py]); }
    lines.push(ray); tips.push(ray);
  }
  for (const ring of [1, 2, 4]) {
    for (let r = 0; r < rays; r++) {
      const p = tips[r][ring], q = tips[(r + 1) % rays][ring];
      if (p && q && rnd() < 0.8) lines.push([p, [(p[0] + q[0]) / 2 + (rnd() - 0.5) * 20, (p[1] + q[1]) / 2 + (rnd() - 0.5) * 20], q]);
    }
  }
  cracks = { x, y, lines };
}
function drawScreenFx(c: CanvasRenderingContext2D, pace: number): void {
  if (cracks) {
    c.save();
    c.strokeStyle = 'rgb(230 240 255 / 0.55)'; c.lineWidth = 1.6; c.lineJoin = 'round';
    c.shadowColor = 'rgb(255 255 255 / 0.6)'; c.shadowBlur = 6;
    for (const l of cracks.lines) { c.beginPath(); l.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); }
    const g = c.createRadialGradient(cracks.x, cracks.y, 0, cracks.x, cracks.y, 90);
    g.addColorStop(0, 'rgb(255 255 255 / 0.5)'); g.addColorStop(1, 'rgb(255 255 255 / 0)');
    c.fillStyle = g; c.beginPath(); c.arc(cracks.x, cracks.y, 90, 0, Math.PI * 2); c.fill();
    c.restore();
  }
  if (!screenFx.length) return;
  c.save();
  for (const b of screenFx) {
    if (b.glass) {
      c.save(); c.translate(b.x, b.y); c.rotate(b.a);
      c.globalAlpha = Math.min(1, b.life) * 0.7;
      c.fillStyle = 'rgb(200 225 255 / 0.35)'; c.strokeStyle = 'rgb(255 255 255 / 0.9)'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(-b.size / 2, -b.size / 3); c.lineTo(b.size / 2, -b.size / 4); c.lineTo(b.size / 6, b.size / 2); c.closePath(); c.fill(); c.stroke();
      c.restore();
      b.vy += 0.9 * pace; b.a += b.va * pace;
      b.size *= 1 + 0.02 * pace; // летит в камеру
    } else {
      c.globalCompositeOperation = 'lighter';
      c.strokeStyle = `hsl(${30 + b.size * 8} 100% ${60 + 30 * Math.min(1, b.life)}% / ${Math.min(1, b.life)})`;
      c.lineWidth = b.size; c.lineCap = 'round';
      c.beginPath(); c.moveTo(b.x, b.y); c.lineTo(b.x - b.vx * 1.6, b.y - b.vy * 1.6); c.stroke();
      c.globalCompositeOperation = 'source-over';
      b.vy += 0.6 * pace;
    }
    b.x += b.vx * pace; b.y += b.vy * pace;
    const f = Math.pow(0.95, pace); b.vx *= f; b.vy *= f;
    b.life -= (b.glass ? 0.03 : 0.04) * pace;
  }
  c.restore();
  for (let i = screenFx.length - 1; i >= 0; i--) if (screenFx[i].life <= 0) screenFx.splice(i, 1);
}

/** Встречка: близнец героя чуть впереди уходит влево — в лоб встречной машине; герой едет следом */
function wipeoutShot(from: number, to: number, track: Track, startTick: number, zoom: number, doomed: Bot, heroDelay: number): void {
  let hero: Ride, twin: Ride, crashAt = -1, acc = 0;
  let hit: TrafficSpot | null = null;
  const view = { x: 0, y: 0 };
  shots.push({
    from, to, top: true,
    enter() {
      twin = new Ride(track, doomed, 1);
      hero = new Ride(track, HERO, SOFT_BUMPS, heroDelay);
      twin.step(startTick); hero.step(startTick);
      view.x = (twin.car.x + hero.car.x) / 2; view.y = (twin.car.y + hero.car.y) / 2;
      engineOn = false; clearFx(); crashAt = -1; hit = null; acc = 0;
    },
    draw(t) {
      const since = crashAt < 0 ? -1 : t - crashAt;
      const pace = since < 0 ? 2 : since < 0.75 ? 0.35 : lerp(0.35, 2, ease((since - 0.75) / 0.4));
      acc += pace;
      const n = Math.floor(acc); acc -= n;
      fxPace = pace / 2;
      for (let k = 0; k < n; k++) {
        twin.step(1); hero.step(1);
        for (const w of wrecks.values()) slide(w, 1);
        if (crashAt < 0 && twin.car.status === 'crashed') {
          crashAt = t;
          const c = twin.car;
          const near = (trafficAt(track, track.traffic, twin.tick) ?? []).slice().sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0];
          if (near && Math.hypot(near.x - c.x, near.y - c.y) < 120) { hit = { ...near }; wreck(hit, c.angle + 0.4, c.crashSpeed * 0.9, 1); }
          wreck(c, c.angle + Math.PI * 0.75, c.crashSpeed * 0.8, -1);
          smash((c.x + (hit?.x ?? c.x)) / 2, (c.y + (hit?.y ?? c.y)) / 2, c.angle, doomed.color, 1.3);
          impact(from + t, 1.3, true);
          cue(from + t, 'slowmo', { dur: 0.9 });
        }
      }
      // камера держит обоих, после удара — съезжает к обломкам
      const car = hero.car, lead = 60 + car.speed * 14;
      const fx = since < 0 ? (twin.car.x + car.x) / 2 + Math.cos(car.angle) * lead : twin.car.x;
      const fy = since < 0 ? (twin.car.y + car.y) / 2 + Math.sin(car.angle) * lead : twin.car.y;
      view.x = lerp(view.x, fx, 0.1); view.y = lerp(view.y, fy, 0.1);
      const punch = since < 0 ? 1 + 0.05 * t : 1 + 0.05 * crashAt + 0.35 * easeOut(since / 0.5);
      aim(view.x, view.y, zoom * punch);
      let traffic = trafficAt(track, track.traffic, twin.tick);
      if (hit && traffic) traffic = [...traffic.filter((o) => o.id !== hit!.id), wrecked(hit)];
      drawTop(track, twin.tick, traffic);
      drawCar(ctx, wrecked(twin.car), { color: doomed.color, body: doomed.body, sensors: since < 0, cam });
      drawCar(ctx, car, { color: HERO.color, body: HERO.body, sensors: true, number: 1, marks: true, cam });
      drawSparks(ctx, fxPace);
    },
  });
}
function topShot(from: number, to: number, track: Track, startTick: number, zoom: number, others: { driver: Bot; label: string }[] = [], ticksPerFrame = 2, look: Look = HERO): void {
  let ride: Ride, rivals: Ride[] = [];
  const view = { x: 0, y: 0 };
  shots.push({
    from, to, top: true,
    enter() {
      ride = new Ride(track, HERO);
      rivals = others.map((o) => new Ride(track, o.driver));
      ride.step(startTick); for (const r of rivals) r.step(startTick);
      view.x = ride.car.x; view.y = ride.car.y;
      engineOn = false;
    },
    draw(t) {
      ride.step(ticksPerFrame); for (const r of rivals) r.step(ticksPerFrame);
      const car = ride.car, lead = 70 + car.speed * 18;
      view.x = lerp(view.x, car.x + Math.cos(car.angle) * lead, 0.12);
      view.y = lerp(view.y, car.y + Math.sin(car.angle) * lead, 0.12);
      aim(view.x, view.y, zoom * (1 + 0.04 * t));
      drawTop(track, ride.tick);
      rivals.forEach((r, i) => drawCar(ctx, r.car, { color: others[i].driver.color, body: others[i].driver.body, label: others[i].label, cam }));
      drawCar(ctx, car, { color: look.color, body: look.body, sensors: true, number: 1, marks: true, label: others.length ? 'ты' : null, cam });
    },
  });
}

const M = T.montage, BAR = 4 * BEAT, SHOT = 2 * BAR; // такт — 2 с, сцена монтажа — 4 с
const A = M + SHOT; // первая сцена монтажа — мозг на полном ходу, за ней — трассы

// ── тишина: Бабушка на минивэне, солнечный день, никуда не торопится ──
const lane = getTrainingTrack('snake');
function calmShot(from: number, to: number): void {
  let ride: Ride;
  const view = { x: 0, y: 0 };
  shots.push({
    from, to, top: true, calm: true,
    enter() {
      ride = new Ride(lane, BABUSHKA);
      ride.step(330);
      view.x = ride.car.x; view.y = ride.car.y;
      engineOn = false; slowmo = 0; clearFx();
    },
    draw(t) {
      ride.step(1); // как есть, без спешки
      const car = ride.car;
      view.x = lerp(view.x, car.x + Math.cos(car.angle) * 40, 0.06);
      view.y = lerp(view.y, car.y + Math.sin(car.angle) * 40, 0.06);
      aim(view.x, view.y, lerp(3.4, 3.1, t / (to - from)));
      drawTop(lane, ride.tick, null);
      drawCar(ctx, car, { color: BABUSHKA.color, body: BABUSHKA.body, label: 'Бабушка', cam });
    },
  });
}

// ── пролёт: камера отъезжает от машины, облетает её слева и разворачивается — а сзади настигают соперники ──
const chaseLayer = Object.assign(document.createElement('canvas'), { width: W, height: H });
const cctx = chaseLayer.getContext('2d')!;
const FLY = { swing: 1.6, front: 5.6 }; // когда камера трогается и когда она уже впереди машины, с от начала сцены
const PACK = [
  { color: '#ff3b30', body: 'sport', delay: 40 }, { color: '#2f80ff', body: 'sedan', delay: 56 }, { color: '#f2f2f2', body: 'hatch', delay: 74 },
  { color: '#3ddc84', body: 'pickup', delay: 94 }, { color: '#ff8a00', body: 'minivan', delay: 116 },
] as const;
/**
 * Камера пролёта в осях машины: phi — откуда смотрим (π — сзади, −π/2 — слева, 0 — спереди), r — как далеко,
 * up — насколько выше обычного, fov — обзор; sx, sy — где на экране должна стоять машина
 */
type Rig = { phi: number; r: number; up: number; fov: number; sx: number; sy: number };
function rigAt(t: number): Rig {
  const k = ease((t - FLY.swing) / (FLY.front - FLY.swing)), arc = Math.sin(Math.PI * k); // arc — подъём в середине облёта
  return {
    phi: -Math.PI + Math.PI * k,
    r: lerp(CHASE.back, 118, k) + 40 * arc,
    up: 46 * arc + 14 * k,
    fov: lerp(CHASE.fov, 78, k) - 8 * arc,
    sx: lerp(W / 2, W * 0.36, k),
    sy: lerp(H * 0.82, H * 0.74, k) - H * 0.12 * arc,
  };
}
/** Поза камеры: стоит по rig вокруг машины и повёрнута так, чтобы машина попала в точку (sx, sy) кадра */
function rigPose(car: Car, rig: Rig, ground: Ground | null): View {
  const x = car.x + Math.cos(car.angle + rig.phi) * rig.r, y = car.y + Math.sin(car.angle + rig.phi) * rig.r;
  const lift = (ground ? ground(x, y) : 0) + rig.up;
  const focal = W / 2 / Math.tan((rig.fov * Math.PI) / 360);
  const angle = Math.atan2(car.y - y, car.x - x) - Math.atan((rig.sx - W / 2) / focal);
  const flat = viewOf({ x, y, angle, fov: rig.fov, lift }, chaseLayer, ground);
  const at = project(flat, car.x, car.y, 12);
  return at ? viewOf({ x, y, angle, fov: rig.fov, lift, pitch: (rig.sy - at.y) / focal }, chaseLayer, ground) : flat;
}
function flyoutShot(from: number, to: number): void {
  let hero: Ride, pack: Ride[] = [], acc = 0;
  const passed = new Set<number>();
  const START = 70;
  shots.push({
    from, to,
    enter() {
      // герой чуть сбрасывает газ — стая подтягивается и обходит его, пока камера смотрит назад
      const lazy: Bot = { ...HERO, think: (i, b) => { const o = HERO.think(i, b).slice(); if (nowTick >= 290) o[0] *= 0.78; return o; } };
      hero = new Ride(raceTrack, lazy);
      pack = PACK.map((p) => new Ride(raceTrack, TORETTO, SOFT_BUMPS, p.delay));
      for (let k = 0; k < START; k++) { hero.step(1); for (const r of pack) r.step(1); }
      engineOn = true; slowmo = 0; acc = 0; passed.clear();
      cock = { ride: hero } as Cockpit; // звук мотора берёт машину героя
    },
    draw(t) {
      // в облёте время чуть замедляется — как в кино, когда камера кружит вокруг героя
      const pace = t < FLY.swing ? 2 : t < FLY.front ? 1.25 : 1.6;
      acc += pace;
      const n = Math.floor(acc); acc -= n;
      for (let k = 0; k < n; k++) { hero.step(1); for (const r of pack) r.step(1); }
      pack.forEach((r, i) => { if (!passed.has(i) && r.car.bestS > hero.car.bestS - 10) { passed.add(i); cue(from + t, 'passby', { gain: 0.8 }); } });
      const car = hero.car, ground = groundOf(raceTrack), tick = hero.tick;
      const view = rigPose(car, rigAt(t), ground);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      drawCockpit(ctx, raceTrack, view, {
        me: { car, color: HERO.color, body: HERO.body },
        others: pack.map((r, i) => ({ car: r.car, color: PACK[i].color, body: PACK[i].body as BodyKind })),
        traffic: trafficAt(raceTrack, raceTrack.traffic, tick), tick, dpr: 1.4, rays: t < FLY.swing + 0.6,
      });
      skyUnder(ctx, view, skyOf, W);
      drawFlares(ctx, view, vehiclesOf([car, ...pack.map((r) => r.car)], trafficAt(raceTrack, raceTrack.traffic, tick)), lights);
    },
  });
  cue(from + FLY.swing, 'whoosh', { gain: 0.8, dur: 1.4 });
  cue(from + FLY.front - 0.1, 'hit', { gain: 0.7 });
}

// ── мозг на полном ходу: камера летит сквозь сеть от сенсоров к кнопкам, по связям бегут импульсы ──
// «ВИДИТ» — над входами, «ДУМАЕТ» — внутри, «ЖМЁТ» — у кнопок; машина в это время режет серпантин
function brainRush(from: number, to: number): void {
  const len = to - from, L = HERO.brain.layers.length;
  const x0 = neuronAt(HERO.brain, 0, 0).x, x1 = neuronAt(HERO.brain, L, 0).x;
  const beats: number[] = [];
  for (let b = from; b < to - 0.01; b += BEAT) beats.push(b);
  shots.push({
    from, to, hud: true, world: 'neon',
    enter() {
      cock = new Cockpit(new Ride(serpentine, HERO), HERO.color, HERO.body);
      cock.warm(900, 50);
      engineOn = false; slowmo = 0;
    },
    draw(t) {
      cock.ride.step(2); cock.follow();
      cock.draw();
      cctx.drawImage(layer, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#03030a'; ctx.fillRect(0, 0, W, H);
      ctx.filter = 'blur(10px) brightness(0.45) saturate(1.5)';
      ctx.drawImage(chaseLayer, 0, 0);
      ctx.filter = 'none';
      const u = t / len, fly = ease(u);
      const cam: NetCam = {
        dist: 1080 - 340 * Math.sin(Math.PI * u),
        yaw: lerp(0.9, -0.8, fly),
        pitch: 0.2 + 0.12 * Math.sin(Math.PI * 2 * u),
        aim: { x: lerp(x0 + 60, x1 + 160, fly), y: 0, z: 0 },
        focal: 1200,
      };
      const waves = beats.map((b) => from + t - b).filter((w) => w >= 0 && w < 1.2);
      drawNet(ctx, W, H, HERO.brain, cock.ride.car.lastInputs ?? [], cam, waves, MONO_FONT, Math.min(1, t / 0.12), { time: from + t, flow: 1, speed: 2.4, dust: 1, lines: 0.5, spark: 1.5 });
    },
  });
  beats.forEach((b, i) => { if (i % 2 === 0) cue(b, 'synapse', { gain: 0.7 }); });
  cue(from, 'hit', { gain: 1 });
  cue(from, 'braam', { gain: 1 });
  cue(to - 0.5, 'reverse', { dur: 0.5, gain: 0.7 });
}
brainRush(M, A);

const crestTick = findTick(hills, HERO, (c) => c.air > 0.9);
// горки без замедления: подъём, вершина, нырок вниз — за гребнем дорога пропадает, на рапиде кадр будто замирал
cockpitShot(A, A + SHOT, hills, crestTick - 110, { look: { color: '#ff6a00', body: 'pickup' } });
inWorld('autumn');
// встречка: близнец уходит влево на 480-м тике и через ~34 тика бьётся в лоб (подобрано перебором); удар — на ~1,8 с
const TWIN = { ...reckless(HERO, 480, 14, -1), color: '#ff3b30' };
wipeoutShot(A + SHOT, A + 2 * SHOT, highway, 404, 1.7, TWIN, 34);
inWorld('neon');
const forkTick = findTick(maze, HERO, (c) => c.zone !== null);
topShot(A + 2 * SHOT, A + 3 * SHOT, maze, Math.max(0, forkTick - 170), 1.25, [], 2, { color: '#19e3c4', body: 'sport' });
inWorld('desert');
// без тормозов: на 320-м тике газ в пол, руль замер — через ~38 тиков бордюр (подобрано перебором); удар — на ~1,9 с
cockpitShot(A + 3 * SHOT, A + 4 * SHOT, serpentine, 244, { driver: reckless(HERO, 320, 0, 0), bumps: 1, look: { color: '#2f7bff', body: 'hatch' } });
inWorld('winter');
// посреди рёва — тишина: солнечный день, Бабушка едет не спеша (два такта), потом скрежет пластинки — и обратно
const CALM = A + 4 * SHOT, CALM_END = CALM + 2 * BAR;
calmShot(CALM, CALM_END);
flyoutShot(CALM_END, CALM_END + 5 * BAR);
inWorld('neon');
// нарезка в конце: по такту на кадр
const FAST = CALM_END + 5 * BAR;
cockpitShot(FAST, FAST + BAR, hills, 1700, { look: { color: '#e8e8e8', body: 'sport' } });
inWorld('winter');
topShot(FAST + BAR, FAST + 2 * BAR, highway, 2400, 1.8, [], 3, { color: '#ff2bd6', body: 'sport' });
inWorld('neon');
cockpitShot(FAST + 2 * BAR, FAST + 3 * BAR, serpentine, 3100, { look: { color: '#c81e1e', body: 'minivan' } });
inWorld('desert');
topShot(FAST + 3 * BAR, FAST + 4 * BAR, maze, 1200, 1.6, [], 3);
inWorld('autumn');

cue(M, 'drums', { dur: CALM - M });
cue(CALM_END, 'drums', { dur: T.final - CALM_END - 0.5 });
for (const at of [A, A + SHOT, A + 2 * SHOT, A + 3 * SHOT, FAST]) { cue(at, 'hit', { gain: at === A ? 1 : 0.75 }); cue(at - 0.18, 'whoosh', { gain: 0.6 }); }
for (let k = 1; k < 4; k++) { cue(FAST + k * BAR, 'hit', { gain: 0.6 }); cue(FAST + k * BAR - 0.18, 'whoosh', { gain: 0.45 }); }
cue(CALM + 0.12, 'calm', { dur: CALM_END - CALM - 0.12 });
cue(CALM_END - 0.42, 'scratch', { gain: 1 });
cue(CALM_END, 'braam', { gain: 1.1 });
cue(CALM_END, 'boom', { gain: 1 });
cue(T.final - 2, 'riser', { dur: 2 });


// ── зрение машины: кадр из кабины глазами мозга — красный экран, рамки на машинах, вывод в терминал ──
// миг, когда к окну «анализ цели» издалека идёт встречная: сцену начинаем так, чтобы окно открылось на ней
const aimTick = findTick(highway, HERO, (c, tick) => (trafficAt(highway, highway.traffic, tick) ?? []).some((o) => {
  const dx = o.x - c.x, dy = o.y - c.y, ahead = dx * Math.cos(c.angle) + dy * Math.sin(c.angle);
  return o.oncoming && ahead > 440 && ahead < 540 && Math.abs(-dx * Math.sin(c.angle) + dy * Math.cos(c.angle)) < 240;
}), 300);
const scanlines = (() => {
  const c = Object.assign(document.createElement('canvas'), { width: 4, height: 4 });
  const x = c.getContext('2d')!;
  x.fillStyle = 'rgb(0 0 0 / 0.28)'; x.fillRect(0, 0, 4, 1);
  return ctx.createPattern(c, 'repeat')!;
})();
const pct = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
const num = (v: number) => v.toFixed(2);
type Line = { at: number; text: () => string; frozen?: string };
/** Как сцена устроена во времени (секунды от начала кадра) */
const SEE = {
  boot: 0.75, // чёрный экран, загрузка зрения
  open: 1.05, // кинескоп раскрывается из полоски
  lines: 1.15, // терминал начинает печатать
  aim: 2.7, // окно «анализ цели»
  off: 0.28, // кинескоп гаснет перед склейкой
};
const MACHINE = 'grayscale(1) contrast(1.45) brightness(1.25) sepia(1) hue-rotate(-48deg) saturate(5.5)';
/** Окно «анализ цели»: справа внизу, над ним — заголовок, под ним — вывод */
const INSET = { w: 620, h: 380, x: W - 664, y: H - 530 };
const KIND: Record<string, string> = { car: 'ЛЕГКОВАЯ', minivan: 'МИНИВЭН', van: 'ФУРГОН', truck: 'ГРУЗОВИК', bus: 'АВТОБУС' };
function visionShot(from: number, to: number): void {
  const locked = new Map<number, number>(); // какая машина когда взята в рамку
  let lines: Line[] = [];
  type Target = { id: number; x: number; y: number; size: number; d: number; spot: TrafficSpot; at: number };
  let target: Target | null = null;
  const near = () => {
    const c = cock.ride.car, tr = trafficAt(highway, highway.traffic, cock.ride.tick) ?? [];
    return tr.map((o) => ({ o, d: Math.round(Math.hypot(o.x - c.x, o.y - c.y)) })).sort((a, b) => a.d - b.d);
  };
  const sense = (i: number) => cock.ride.car.lastInputs?.[i] ?? 0;
  const out = (i: number) => cock.ride.car.lastOutputs?.[i] ?? 0;
  const len = to - from;
  shots.push({
    from, to, hud: true,
    enter() {
      cock = new Cockpit(new Ride(highway, HERO), HERO.color, HERO.body);
      cock.warm(Math.max(60, aimTick - Math.round(SEE.aim * FPS)), 50);
      engineOn = false; slowmo = 0; locked.clear(); target = null; // мотор молчит: под зрением — только сердце
      const at = (k: number) => SEE.lines + k * 0.42;
      lines = [
        { at: at(0), text: () => '> ВОДИТЕЛЬ: НЕ ОБНАРУЖЕН' },
        { at: at(1), text: () => '> СКАН: 7 ЛУЧЕЙ · 180 PX' },
        { at: at(2), text: () => `  S4 ВПЕРЕДИ   ${num(sense(3))}  ${sense(3) < 0.15 ? 'ЧИСТО' : 'ПРЕПЯТСТВИЕ'}` },
        { at: at(3), text: () => `  S1 СЛЕВА    ${num(sense(0))}  ${sense(0) > 0.4 ? 'БОРДЮР' : 'ЧИСТО'}` },
        { at: at(4), text: () => { const n = near().filter((x) => x.d < 600); return `  ОБЪЕКТОВ: ${n.length} · БЛИЖЕ ВСЕХ ${n[0]?.d ?? '—'} PX`; } },
        { at: at(5), text: () => { const n = near().find((x) => x.o.oncoming); return `> УГРОЗА: ${n && n.d < 400 ? 'ВСТРЕЧНАЯ · ' + n.d + ' PX' : 'НИЗКАЯ'}`; } },
        { at: at(6.3), text: () => '> РЕШЕНИЕ:' },
        { at: at(7), text: () => `  ГАЗ ${pct(out(0))} · ${out(2) > out(3) ? 'ВЛЕВО ' + pct(out(2)) : 'ВПРАВО ' + pct(out(3))}` },
        { at: at(7.8), text: () => `  ТОРМОЗ ${out(1) < 0.3 ? '— НЕ НУЖЕН' : pct(out(1))}` },
      ];
      for (const l of lines) cue(from + l.at, 'type', { dur: 0.3 });
    },
    draw(t) {
      // вдвое медленнее остальных кадров из кабины: успеть прочитать
      cock.ride.step(1); cock.follow();
      cock.draw();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (t < SEE.boot) { bootScreen(t); return; }
      cctx.drawImage(layer, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      // машинный цвет: всё в красном, контраст жёстче
      ctx.filter = MACHINE;
      ctx.drawImage(chaseLayer, 0, 0);
      if (t < SEE.open + 0.25) {
        // помеха на входе: строки рвутся вбок
        const k = 1 - (t - SEE.boot) / (SEE.open + 0.25 - SEE.boot);
        for (let b = 0; b < 16; b++) {
          const y = Math.floor(rnd() * H), h = 10 + rnd() * 70, dx = (rnd() - 0.5) * 300 * k;
          ctx.drawImage(chaseLayer, 0, y, W, h, dx, y, W, h);
        }
      }
      ctx.filter = 'none';
      ctx.fillStyle = scanlines; ctx.fillRect(0, 0, W, H);
      const sweep = ((t * 0.9) % 1.3) * H;
      const band = ctx.createLinearGradient(0, sweep - 90, 0, sweep + 30);
      band.addColorStop(0, 'rgb(255 60 40 / 0)'); band.addColorStop(0.8, 'rgb(255 120 90 / 0.16)'); band.addColorStop(1, 'rgb(255 60 40 / 0)');
      ctx.fillStyle = band; ctx.fillRect(0, sweep - 90, W, 120);

      if (t > SEE.open) hud(t);
      // кинескоп: на входе раскрывается из полоски, на выходе схлопывается в точку
      const opening = ease((t - SEE.boot) / (SEE.open - SEE.boot));
      const closing = clamp01((t - (len - SEE.off)) / SEE.off);
      if (opening < 1) crt(opening, 1);
      else if (closing > 0) crt(1 - ease(closing * 1.6), 1 - ease((closing - 0.55) / 0.45));
    },
  });

  /** Чёрный экран: зрение грузится */
  function bootScreen(t: number): void {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = scanlines; ctx.fillRect(0, 0, W, H);
    const ink = 'rgb(255 70 50)', hot = 'rgb(255 225 215)';
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const title = 'ЗРЕНИЕ МАШИНЫ';
    ctx.font = `700 76px ${MONO_FONT}`; ctx.fillStyle = hot;
    ctx.shadowColor = 'rgb(255 40 20)'; ctx.shadowBlur = 30;
    ctx.fillText(title.slice(0, Math.ceil(clamp01(t / 0.3) * title.length)), W / 2, H * 0.44);
    ctx.shadowBlur = 0;
    // полоса загрузки
    const k = ease((t - 0.18) / 0.45), bw = 640, bx = W / 2 - bw / 2, by = H * 0.52;
    ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.strokeRect(bx, by, bw, 34);
    const cells = 24, filled = Math.floor(k * cells);
    ctx.fillStyle = ink;
    for (let i = 0; i < filled; i++) ctx.fillRect(bx + 6 + i * ((bw - 12) / cells), by + 6, (bw - 12) / cells - 5, 22);
    ctx.font = `600 30px ${MONO_FONT}`; ctx.fillStyle = ink;
    ctx.fillText(k < 1 ? `ЗАГРУЗКА ${pct(k)}` : 'ОНЛАЙН', W / 2, by + 90);
    ctx.textAlign = 'left';
  }

  /** Кинескоп: видна полоса высотой h (0…1) и шириной w (0…1), вокруг — чёрное, по краю — свечение */
  function crt(h: number, w: number): void {
    const vh = Math.max(3, H * h), vw = Math.max(3, W * w), y0 = (H - vh) / 2, x0 = (W - vw) / 2;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, y0); ctx.fillRect(0, y0 + vh, W, H - y0 - vh);
    ctx.fillRect(0, y0, x0, vh); ctx.fillRect(x0 + vw, y0, W - x0 - vw, vh);
    if (h < 0.98) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgb(255 200 190 / ${0.9 * (1 - h)})`;
      ctx.fillRect(x0, H / 2 - 2, vw, 4);
      const glow = ctx.createLinearGradient(0, H / 2 - 60, 0, H / 2 + 60);
      glow.addColorStop(0, 'rgb(255 60 40 / 0)'); glow.addColorStop(0.5, `rgb(255 60 40 / ${0.6 * (1 - h)})`); glow.addColorStop(1, 'rgb(255 60 40 / 0)');
      ctx.fillStyle = glow; ctx.fillRect(x0, H / 2 - 60, vw, 120);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  /** Рамки, прицел, терминал, сенсоры и окно «анализ цели» */
  function hud(t: number): void {
    const ink = 'rgb(255 236 228)', dim = 'rgb(255 170 150 / 0.8)';
    const car = cock.ride.car, view = cock.view ?? viewOf(cock.chase, layer, groundOf(highway));
    const all = near(), seen: Target[] = [];
    // рамки-прицелы на машинах потока
    ctx.lineWidth = 3; ctx.font = `700 24px ${MONO_FONT}`; ctx.textBaseline = 'alphabetic';
    for (const { o, d } of all) {
      if (d > 620 || t < SEE.open + 0.15) continue;
      const p = project(view, o.x, o.y, 12);
      if (!p || p.x < 40 || p.x > W - 40 || p.y < 80 || p.y > H - 80) continue;
      if (!locked.has(o.id)) { locked.set(o.id, t); cue(from + t, 'lock', { gain: 0.7 }); }
      const since = t - locked.get(o.id)!, snap = lerp(2.4, 1, easeOut(since / 0.22));
      const size = Math.max(46, Math.min(260, (view.focal / p.f) * 30)) * snap, half = size / 2, arm = size * 0.28;
      const danger = o.oncoming && d < 420, aimed = target?.id === o.id;
      if (aimed) Object.assign(target!, { x: p.x, y: p.y, size, d, spot: o });
      seen.push({ id: o.id, x: p.x, y: p.y, size, d, spot: o, at: t });
      ctx.strokeStyle = (danger || aimed) && Math.floor(t * 8) % 2 ? 'rgb(255 255 255)' : ink;
      ctx.lineWidth = aimed ? 5 : 3;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const cx = p.x + sx * half, cy = p.y + sy * half * 0.7;
        ctx.beginPath(); ctx.moveTo(cx - sx * arm, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy - sy * arm); ctx.stroke();
      }
      const underInset = target && p.x + half > INSET.x - 20 && p.y + half > INSET.y - 60; // подпись не лезет на окно анализа
      if (since > 0.15 && !underInset) {
        ctx.fillStyle = ink; ctx.textAlign = 'left';
        ctx.fillText(`ОБЪЕКТ ${String(o.id % 100).padStart(2, '0')} · ${o.oncoming ? 'ВСТРЕЧНАЯ' : 'ПОПУТНАЯ'}`, p.x - half, p.y - half * 0.7 - 12);
        ctx.fillStyle = dim;
        ctx.fillText(`${d} PX${danger ? ' · ОПАСНО' : ''}`, p.x - half, p.y + half * 0.7 + 28);
      }
    }
    // цель для окна «анализ»: машина на среднем расстоянии, лучше встречная; проехала мимо — берём следующую
    if (t >= SEE.aim && (!target || !seen.some((s) => s.id === target!.id) || target.d < 120)) {
      const fit = seen.filter((s) => s.d > 140 && s.d < 560 && s.id !== target?.id).sort((a, b) => Number(b.spot.oncoming) - Number(a.spot.oncoming) || a.d - b.d)[0];
      if (fit) { target = fit; if (t > SEE.aim + 0.05) cue(from + t, 'lock', { gain: 1 }); }
    }
    // прицел по курсу
    const aimAt = project(view, car.x + Math.cos(car.angle) * 300, car.y + Math.sin(car.angle) * 300, 10);
    if (aimAt) {
      ctx.strokeStyle = dim; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(aimAt.x, aimAt.y, 34, 0, Math.PI * 2); ctx.stroke();
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + t; ctx.beginPath(); ctx.moveTo(aimAt.x + Math.cos(a) * 42, aimAt.y + Math.sin(a) * 42); ctx.lineTo(aimAt.x + Math.cos(a) * 58, aimAt.y + Math.sin(a) * 58); ctx.stroke(); }
    }
    terminal(t, ink, dim);
    sensors(ink, dim, car.speed);
    if (target) analysis(t, ink, dim);
  }

  /** Терминал слева: строки печатаются, числа — настоящие, из сенсоров и выходов мозга в этот миг */
  function terminal(t: number, ink: string, dim: string): void {
    ctx.fillStyle = 'rgb(12 0 0 / 0.66)'; // подложка: иначе текст теряется на светлых домах
    const rows = lines.filter((l) => t >= l.at).length;
    if (rows) { roundRect(ctx, 46, 96, 840, 34 + rows * 50, 10); ctx.fill(); }
    ctx.font = `600 36px ${MONO_FONT}`; ctx.textAlign = 'left';
    let y = 140, lastEnd = 0;
    for (const l of lines) {
      if (t < l.at) break;
      l.frozen ??= l.text();
      const shown = l.frozen.slice(0, Math.floor((t - l.at) * 44));
      ctx.fillStyle = l.frozen.startsWith('>') ? ink : dim;
      ctx.fillText(shown, 70, y);
      lastEnd = 70 + ctx.measureText(shown).width;
      y += 50;
    }
    if (rows && Math.floor(t * 3) % 2 === 0) { ctx.fillStyle = ink; ctx.fillRect(lastEnd + 6, y - 50 - 28, 18, 32); }
  }

  /** Справа сверху: столбики сенсоров и скорость */
  function sensors(ink: string, dim: string, speed: number): void {
    ctx.fillStyle = 'rgb(12 0 0 / 0.66)';
    roundRect(ctx, W - 404, 96, 360, 238, 10); ctx.fill();
    const bx = W - 380, by = 136;
    ctx.font = `600 22px ${MONO_FONT}`; ctx.fillStyle = dim; ctx.textAlign = 'left';
    ctx.fillText('СЕНСОРЫ S1…S7', bx, by);
    for (let i = 0; i < 7; i++) {
      const v = sense(i), h = 8 + 110 * v;
      ctx.fillStyle = v > 0.5 ? 'rgb(255 255 255)' : ink;
      ctx.fillRect(bx + i * 44, by + 130 - h, 30, h);
    }
    ctx.fillStyle = ink; ctx.font = `600 28px ${MONO_FONT}`;
    ctx.fillText(`V ${speed.toFixed(2)} PX/ТИК`, bx, by + 180);
    ctx.fillText(`ТИК ${cock.ride.tick}`, bx, by + 216);
  }

  /** Окно «анализ цели»: увеличенная машина, сетка, совпадение растёт до 97% */
  function analysis(t: number, ink: string, dim: string): void {
    const tg = target!, since = t - SEE.aim;
    if (since < 0.02) { cue(from + t, 'lock', { gain: 1 }); cue(from + t, 'type', { dur: 0.6 }); }
    const { w: iw, h: ih, x: ix, y: iy } = INSET;
    const grow = easeOut(since / 0.25), gh = Math.max(4, ih * grow);
    const top = iy + (ih - gh) / 2;
    // нить от цели к окну
    ctx.strokeStyle = dim; ctx.lineWidth = 2; ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.moveTo(tg.x, tg.y); ctx.lineTo(ix, iy + ih / 2); ctx.stroke(); ctx.setLineDash([]);
    // увеличенная картинка — из того же кадра, в машинном цвете
    const zoom = 3.2, sw = iw / zoom, sh = ih / zoom;
    const sx = Math.max(0, Math.min(W - sw, tg.x - sw / 2)), sy = Math.max(0, Math.min(H - sh, tg.y - sh / 2));
    ctx.save();
    ctx.beginPath(); ctx.rect(ix, top, iw, gh); ctx.clip();
    ctx.fillStyle = '#000'; ctx.fillRect(ix, top, iw, gh);
    ctx.filter = `${MACHINE} contrast(1.2)`;
    ctx.drawImage(chaseLayer, sx, sy, sw, sh, ix, iy, iw, ih);
    ctx.filter = 'none';
    ctx.fillStyle = scanlines; ctx.fillRect(ix, top, iw, gh);
    // сетка и перекрестие
    ctx.strokeStyle = 'rgb(255 200 190 / 0.25)'; ctx.lineWidth = 1;
    for (let gx = ix; gx <= ix + iw; gx += iw / 8) { ctx.beginPath(); ctx.moveTo(gx, iy); ctx.lineTo(gx, iy + ih); ctx.stroke(); }
    for (let gy = iy; gy <= iy + ih; gy += ih / 6) { ctx.beginPath(); ctx.moveTo(ix, gy); ctx.lineTo(ix + iw, gy); ctx.stroke(); }
    const cx = ix + (tg.x - sx) * zoom, cy = iy + (tg.y - sy) * zoom;
    ctx.strokeStyle = ink; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx - 60, cy); ctx.lineTo(cx - 20, cy); ctx.moveTo(cx + 20, cy); ctx.lineTo(cx + 60, cy);
    ctx.moveTo(cx, cy - 60); ctx.lineTo(cx, cy - 20); ctx.moveTo(cx, cy + 20); ctx.lineTo(cx, cy + 60); ctx.stroke();
    const box = Math.min(300, tg.size * zoom * 0.8);
    ctx.strokeRect(cx - box / 2, cy - box * 0.35, box, box * 0.7);
    ctx.restore();
    ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.strokeRect(ix, top, iw, gh);
    if (grow < 1) return;
    // подписи: заголовок над окном, вывод под ним
    ctx.textAlign = 'left';
    ctx.font = `700 30px ${MONO_FONT}`;
    ctx.fillStyle = Math.floor(t * 4) % 2 ? ink : 'rgb(255 255 255)';
    ctx.fillText('АНАЛИЗ ЦЕЛИ', ix, iy - 14);
    const match = Math.round(97 * ease((t - Math.max(tg.at, SEE.aim + 0.3)) / 0.9));
    ctx.fillStyle = 'rgb(12 0 0 / 0.72)'; roundRect(ctx, ix, iy + ih + 12, iw, 118, 8); ctx.fill();
    ctx.font = `600 28px ${MONO_FONT}`;
    ctx.fillStyle = dim;
    ctx.fillText(`ТИП: ${KIND[tg.spot.kind] ?? 'МАШИНА'} · КУРС: ${tg.spot.oncoming ? 'НАВСТРЕЧУ' : 'ПОПУТНО'}`, ix + 20, iy + ih + 50);
    ctx.fillStyle = ink; ctx.font = `700 34px ${MONO_FONT}`;
    ctx.fillText(`СОВПАДЕНИЕ: ${String(match).padStart(2, '0')}%`, ix + 20, iy + ih + 100);
    // полоска совпадения
    const bx = ix + 380, bw = iw - 400;
    ctx.strokeStyle = dim; ctx.lineWidth = 2; ctx.strokeRect(bx, iy + ih + 74, bw, 30);
    ctx.fillStyle = match >= 97 && Math.floor(t * 6) % 2 ? 'rgb(255 255 255)' : ink;
    ctx.fillRect(bx + 4, iy + ih + 78, (bw - 8) * match / 100, 22);
  }

  cue(from, 'boot', { gain: 1 });
  cue(from + SEE.boot, 'glitch', { gain: 1 });
  cue(from + SEE.boot, 'vision', { dur: len - SEE.boot });
  cue(to - SEE.off, 'crtoff', { gain: 1 });
}
visionShot(T.vision, T.brain);
brainShot(T.brain, T.gen1);

// ── мозг крупным планом: экран зрения схлопнулся в точку — точка распускается в сеть; на удар сердца по ней бежит волна ──
function brainShot(from: number, to: number): void {
  const len = to - from;
  const beats = HEART.filter((b) => b >= from - 0.01 && b < to);
  const gas = neuronAt(HERO.brain, HERO.brain.layers.length, 0); // в конце камера влетает в нейрон «газ»
  shots.push({
    from, to, hud: true,
    enter() {
      cock = new Cockpit(new Ride(highway, HERO), HERO.color, HERO.body);
      cock.warm(aimTick + Math.round((T.brain - T.vision - SEE.aim) * FPS), 50);
      engineOn = false; slowmo = 0;
    },
    draw(t) {
      cock.ride.step(2); cock.follow();
      cock.draw();
      // машина — за сетью, в расфокусе и в тени: сеть на переднем плане
      cctx.drawImage(layer, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#04040a'; ctx.fillRect(0, 0, W, H);
      const show = ease((t - 0.25) / 0.8);
      ctx.filter = `blur(14px) brightness(${(0.42 * show).toFixed(2)}) saturate(1.4)`;
      ctx.drawImage(chaseLayer, 0, 0);
      ctx.filter = 'none';
      // камера: из точки — облёт сети — в конце нырок в нейрон «газ»
      const bloom = easeOut(t / 0.9), dive = ease((t - (len - 0.7)) / 0.7);
      const cam: NetCam = {
        dist: lerp(lerp(26000, 1320, bloom), 160, dive ** 1.6),
        yaw: lerp(-0.5, 0.36, ease(t / len)),
        pitch: lerp(0.18, 0.06, ease(t / len)),
        aim: { x: lerp(0, gas.x, dive), y: lerp(-75, gas.y, dive), z: lerp(0, gas.z, dive) }, // сеть чуть ниже середины: сверху — надпись
        focal: 1250,
      };
      const waves = beats.map((b) => from + t - b).filter((w) => w >= 0 && w < 1.2);
      drawNet(ctx, W, H, HERO.brain, cock.ride.car.lastInputs ?? [], cam, waves, MONO_FONT, Math.min(1, t / 0.15), { time: from + t, flow: 0.45 * ease((t - 0.6) / 1.2), speed: 1.2, dust: 0.6 * bloom });
    },
  });
  beats.forEach((b) => cue(b, 'synapse', { gain: 0.9 }));
  cue(from + 0.05, 'whoosh', { gain: 0.7, dur: 0.9 });
  cue(to - 0.7, 'reverse', { dur: 0.7, gain: 0.8 });
}

// 6. Финал: сорок машин, табло, полоса прогресса
const FINAL_SEED = 'поток';
const finalTrack = withTraffic(generateTrack(FINAL_SEED), 'all');
const NICK_A = ['turbo', 'neo', 'red', 'fast', 'lazy', 'pixel', 'dark', 'happy', 'mad', 'tiny', 'mega', 'cool', 'silent', 'crazy', 'retro'];
const NICK_B = ['fox', 'coder', 'cat', 'driver', 'bot', 'moose', 'panda', 'wolf', 'duck', 'rider', 'dev', 'owl', 'tiger', 'yak', 'otter'];
type Racer = { nick: string; color: string; body: BodyKind; ride: Ride };
let racers: Racer[] = [];
const finalView = { x: 0, y: 0, scale: 1 };
const flaps = new Map<number, { shown: string; target: string; spin: number }>();
let boardSnap: Racer[] = [];
shots.push({
  from: T.final, to: T.logo, top: true, world: 'neon',
  enter() {
    const fr = mulberry32(hashString(FINAL_SEED));
    const used = new Set<string>();
    racers = Array.from({ length: 40 }, (_, i) => {
      const b = i % 2 ? TORETTO : BABUSHKA;
      const driver = { ...b, brain: shaken(b.brain, 0.04 + fr() * 0.08, 0.1) };
      let nick; do nick = `${NICK_A[Math.floor(fr() * NICK_A.length)]}-${NICK_B[Math.floor(fr() * NICK_B.length)]}`; while (used.has(nick));
      used.add(nick);
      return { nick, color: `hsl(${Math.round(fr() * 360)} 80% 60%)`, body: BODIES[i % BODIES.length], ride: new Ride(finalTrack, driver) };
    });
    Object.assign(finalView, fitCam(finalTrack, 1));
    engineOn = false;
  },
  draw(t) {
    for (const r of racers) r.ride.step(t < 1 ? 3 : 6);
    const ranked = racers.slice().sort((a, b) => b.ride.car.bestS - a.ride.car.bestS);
    const tick = racers[0].ride.tick;
    // камера: вся трасса, ближе к концу — наезд на лидеров
    const fit = fitCam(finalTrack, 1);
    const shiftX = -150; // справа — табло
    const lead = ranked[0].ride.car;
    const push = ease((t - 4.2) / 3.2);
    finalView.scale = lerp(fit.scale * 0.92, fit.scale * 2.4, push);
    finalView.x = lerp(fit.x - shiftX / fit.scale, lead.x, push);
    finalView.y = lerp(fit.y, lead.y, push);
    aim(finalView.x, finalView.y, finalView.scale);
    drawTop(finalTrack, tick);
    for (let k = ranked.length - 1; k >= 0; k--) {
      const r = ranked[k], top = k < 3;
      drawCar(ctx, r.ride.car, { color: r.color, body: r.body, alpha: top ? 1 : 0.6, label: top ? `${k + 1} ${r.nick}` : null, cam });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // табло переворачивает строки раз в ~2/3 секунды, иначе флапы крутятся без остановки
    const f = Math.floor(t * FPS);
    if (!boardSnap.length || f % 30 === 0) boardSnap = ranked.slice(0, 7);
    drawFlapBoard(boardSnap, t);
    drawStrip(ranked);
  },
});
cue(T.final, 'braam', { gain: 1.1 });
cue(T.final, 'boom', { gain: 1.1 });
cue(T.final, 'pulse', { dur: T.logo - T.final });
cue(T.final + 2.3, 'hit', { gain: 0.7 });
cue(T.final + 5, 'hit', { gain: 0.8 });
cue(T.logo - 2.2, 'riser', { dur: 2.2 });
cue(T.logo - 0.6, 'reverse', { dur: 0.6 });

const FLAP_CHARS = 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЭЮЯABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
function drawFlapBoard(ranked: Racer[], t: number): void {
  const x = W - 560, y = 150, w = 500, rowH = 58, rows = 7;
  const show = ease(t / 0.6);
  ctx.save();
  ctx.globalAlpha = show;
  ctx.translate(40 * (1 - show), 0);
  ctx.fillStyle = 'rgb(10 12 18 / 0.9)';
  roundRect(ctx, x, y, w, 120 + rows * rowH, 22); ctx.fill();
  ctx.strokeStyle = 'rgb(255 255 255 / 0.08)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.font = `700 30px ${MONO_FONT}`; ctx.fillStyle = '#ffd60a'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '8px';
  ctx.fillText('ФИНАЛ · ЭТАП 1', x + 30, y + 46);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
  const frame = Math.floor(t * FPS);
  for (let k = 0; k < rows; k++) {
    const r = ranked[k], cy = y + 110 + k * rowH;
    const lap = lapOf(finalTrack, r.ride.car.bestS);
    const target = `${k + 1} ${r.nick.toUpperCase().padEnd(13)} ${lap}/${finalTrack.laps}`;
    let f = flaps.get(k);
    if (!f) flaps.set(k, (f = { shown: target, target, spin: 8 }));
    if (f.target !== target) { f.target = target; f.spin = 5; }
    let text = target;
    if (f.spin > 0) {
      f.spin--;
      text = target.split('').map((ch, i) => (ch === ' ' || (f!.spin < 3 && i % 3 === frame % 3) ? ch : FLAP_CHARS[(i * 7 + frame * 5 + k) % FLAP_CHARS.length])).join('');
    }
    // клетки
    ctx.fillStyle = 'rgb(255 255 255 / 0.045)';
    for (let c = 0; c < 20; c++) { roundRect(ctx, x + 40 + c * 22.4, cy - 22, 20, 44, 3); ctx.fill(); }
    ctx.fillStyle = r.color; roundRect(ctx, x + 22, cy - 18, 6, 36, 3); ctx.fill();
    ctx.font = `600 28px ${MONO_FONT}`;
    ctx.fillStyle = k < 3 ? '#ffd60a' : 'rgb(240 240 240)';
    ctx.fillText(text, x + 44, cy + 1);
  }
  ctx.restore();
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
}
function drawStrip(ranked: Racer[]): void {
  const left = 120, right = W - 680, base = H - 70;
  ctx.save();
  ctx.fillStyle = 'rgb(10 12 18 / 0.75)'; roundRect(ctx, left - 90, base - 60, right - left + 180, 96, 18); ctx.fill();
  ctx.fillStyle = 'rgb(255 255 255 / 0.25)'; ctx.fillRect(left, base + 8, right - left, 3);
  ctx.font = `700 16px ${UI_FONT}`; ctx.fillStyle = 'rgb(255 255 255 / 0.6)'; ctx.textBaseline = 'middle';
  ctx.textAlign = 'right'; ctx.fillText('СТАРТ', left - 14, base + 9);
  ctx.textAlign = 'left'; ctx.fillText('ФИНИШ', right + 14, base + 9);
  const len = finalTrack.finishS - finalTrack.startS;
  const bins = new Map<number, number>();
  for (const r of ranked.slice().reverse()) {
    const share = clamp01((r.ride.car.bestS - finalTrack.startS) / len);
    const x = left + (right - left) * share, bin = Math.round(x / 9), k = bins.get(bin) ?? 0;
    bins.set(bin, k + 1);
    ctx.fillStyle = r.ride.car.status === 'crashed' ? 'rgb(255 255 255 / 0.3)' : '#ffd60a';
    ctx.fillRect(x - 3.5, base - 6 - (k % 6) * 8, 7, 7);
  }
  ctx.restore();
}

// 7. Логотип
const logo = new Image();
logo.src = '/app/icon.svg';
shots.push({
  from: T.logo, to: T.sign, flat: true,
  enter() { engineOn = false; },
  draw(t) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const bg = ctx.createRadialGradient(W / 2, H * 0.45, 50, W / 2, H * 0.45, 1100);
    bg.addColorStop(0, '#1a1020'); bg.addColorStop(1, '#030305');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // веер лучей-сенсоров за буквами
    const cx = W / 2, cy = H * 0.43;
    const open = easeOut(t / 1.2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.32 * open;
      const len = 900 * open;
      const g = ctx.createLinearGradient(cx, cy, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      g.addColorStop(0, 'rgb(255 214 10 / 0.0)'); g.addColorStop(0.15, 'rgb(255 214 10 / 0.35)'); g.addColorStop(1, 'rgb(255 214 10 / 0)');
      ctx.strokeStyle = g; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(cx, cy + 260); ctx.lineTo(cx + Math.cos(a) * len, cy + 260 + Math.sin(a) * len); ctx.stroke();
    }
    ctx.restore();
    // знак и название
    const pop = easeOut(t / 0.35), size = 190;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(lerp(1.35, 1, pop), lerp(1.35, 1, pop));
    ctx.globalAlpha = pop;
    ctx.font = `800 ${size}px ${UI_FONT}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
    const word = 'AI RACE', ww = ctx.measureText(word).width, icon = 180, gap = 40;
    const total = icon + gap + ww;
    ctx.shadowColor = 'rgb(255 61 127 / 0.6)'; ctx.shadowBlur = 60;
    if (logo.complete) ctx.drawImage(logo, -total / 2, -icon / 2 - 10, icon, icon);
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.shadowColor = 'rgb(255 214 10 / 0.35)'; ctx.shadowBlur = 40;
    ctx.fillText(word, -total / 2 + icon + gap, 6);
    ctx.restore();
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    // подписи
    const line = (text: string, y: number, at: number, font: string, color: string, spacing = 0) => {
      const k = ease((t - at) / 0.5);
      if (!k) return;
      ctx.save();
      ctx.globalAlpha = k;
      ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
      ctx.fillText(text, W / 2, y + 16 * (1 - k));
      ctx.restore();
    };
    line('НАУЧИ. ВЫПУСТИ. ОБГОНИ.', H * 0.66, 0.6, `800 64px ${UI_FONT}`, '#fff', 10);
    line('нейросеть · эволюция · JavaScript', H * 0.735, 1.1, `500 32px ${MONO_FONT}`, 'rgb(255 255 255 / 0.6)', 4);
    line('jspowwow.github.io/ai-race', H * 0.84, 1.7, `700 44px ${MONO_FONT}`, '#ffd60a', 2);
    // в конце — в черноту
    ctx.fillStyle = `rgb(0 0 0 / ${ease((t - (T.sign - T.logo - 0.9)) / 0.9)})`; ctx.fillRect(0, 0, W, H);
  },
});

// 8. Подпись: та же доска sasarik.com, что в начале, — из черноты и обратно в черноту
shots.push({
  from: T.sign, to: T.end, flat: true, raw: true,
  draw(t) { ctx.setTransform(1, 0, 0, 1, 0, 0); drawPresents(ctx, t, W, H, { line: false, out: T.end - T.sign - 1.1, end: T.end - T.sign, fadeIn: 0.5 }); },
});
presentsSound(T.sign, 0.9);
cue(T.logo, 'stinger', { gain: 1.2 });
cue(T.logo, 'boom', { gain: 1.2 });
cue(T.logo + 1.7, 'ping', { gain: 0.6 });

// ─────────────────────────────── надписи ───────────────────────────────

type Title = { at: number; until: number; text: string; style: 'whisper' | 'slam' | 'mega'; x?: number; y?: number; color?: string; light?: boolean };
const titles: Title[] = [
  { at: OPEN_BEATS[1], until: OPEN_BEATS[3] - 0.08, text: 'ЗА РУЛЁМ —', style: 'whisper', y: H * 0.74 },
  { at: OPEN_BEATS[3], until: OPEN_BEATS[5] - 0.08, text: 'ТОЛЬКО НЕЙРОСЕТЬ', style: 'whisper', y: H * 0.74 },
  { at: OPEN_BEATS[5], until: T.vision - 0.1, text: 'ОБУЧЕННАЯ ТОБОЙ', style: 'whisper', y: H * 0.74, color: '#ffd60a' },
  { at: T.brain + 0.75, until: T.brain + 2.0 - 0.05, text: '60 РЕШЕНИЙ', style: 'slam', y: H * 0.13 },
  { at: T.brain + 2.0, until: T.gen1 - 0.3, text: 'В СЕКУНДУ', style: 'slam', y: H * 0.13 },
  { at: T.gen1 + 0.15, until: T.gen12 - 0.05, text: 'ХАОС', style: 'slam', y: H * 0.8 },
  { at: T.gen12 + 0.1, until: T.gen60 - 0.05, text: 'ОТБОР', style: 'slam', y: H * 0.8 },
  { at: T.gen60 + 0.1, until: T.title - 0.05, text: 'ЭВОЛЮЦИЯ', style: 'slam', y: H * 0.8 },
  { at: T.title, until: T.montage - 0.05, text: 'ОНИ УЧАТСЯ САМИ', style: 'mega' },
  { at: M + 0.05, until: M + 1.3, text: 'ВИДИТ', style: 'slam', y: H * 0.86 },
  { at: M + 1.35, until: M + 2.6, text: 'ДУМАЕТ', style: 'slam', y: H * 0.86 },
  { at: M + 2.65, until: A - 0.05, text: 'ЖМЁТ', style: 'slam', y: H * 0.86, color: '#ffd60a' },
  { at: A + 0.05, until: A + SHOT - 0.05, text: 'ГОРКИ', style: 'slam', y: H * 0.2 },
  { at: A + SHOT, until: A + 2 * SHOT - 0.05, text: 'ВСТРЕЧКА', style: 'slam', y: H * 0.2 },
  { at: A + 2 * SHOT, until: A + 3 * SHOT - 0.05, text: 'РАЗВИЛКИ', style: 'slam', y: H * 0.2 },
  { at: A + 3 * SHOT, until: A + 4 * SHOT - 0.05, text: 'БЕЗ ТОРМОЗОВ', style: 'slam', y: H * 0.2 },
  { at: CALM + 0.5, until: CALM + 1.9, text: 'ТЕМ ВРЕМЕНЕМ', style: 'whisper', y: H * 0.8, color: '#2a2620', light: true },
  { at: CALM + 2.0, until: CALM_END - 0.45, text: 'БАБУШКА НЕ СПЕШИТ', style: 'whisper', y: H * 0.8, color: '#2a2620', light: true },
  { at: CALM_END + FLY.front + 0.4, until: FAST - 0.05, text: 'БОТЫ НЕ ЖДУТ', style: 'slam', y: H * 0.14 },
  { at: FAST + 0.1, until: FAST + 2 * BAR - 0.05, text: 'ТВОЙ КОД', style: 'slam', y: H * 0.2 },
  { at: FAST + 2 * BAR + 0.1, until: T.final - 0.05, text: 'ТВОИ ПРАВИЛА', style: 'slam', color: '#ffd60a', y: H * 0.2 },
  { at: T.final + 0.2, until: T.final + 2.6, text: 'СОТНИ МАШИН', style: 'slam', x: (W - 600) / 2, y: H * 0.42 },
  { at: T.final + 2.7, until: T.final + 5.0, text: 'ОДНА ТРАССА', style: 'slam', x: (W - 600) / 2, y: H * 0.42 },
  { at: T.final + 5.2, until: T.logo - 0.1, text: 'КТО ПЕРВЫЙ?', style: 'mega', color: '#ffd60a', x: (W - 600) / 2, y: H * 0.42 },
];

function drawTitles(time: number): void {
  for (const tt of titles) {
    if (time < tt.at || time > tt.until) continue;
    const t = time - tt.at, left = tt.until - time;
    const fadeOut = clamp01(left / 0.18);
    octx.save();
    octx.textAlign = 'center'; octx.textBaseline = 'middle';
    if (tt.style === 'whisper') {
      // тихо и широко: разрядка растёт, пока надпись на экране
      const k = ease(t / 0.35) * fadeOut;
      octx.globalAlpha = k;
      octx.font = `700 64px ${UI_FONT}`;
      if ('letterSpacing' in octx) octx.letterSpacing = `${18 + 10 * t}px`;
      octx.shadowColor = tt.light ? 'rgb(255 250 235 / 0.9)' : 'rgb(0 0 0 / 0.9)'; octx.shadowBlur = 24; // тёмный текст на светлом дне — светлая тень
      octx.fillStyle = tt.color ?? '#fff';
      octx.fillText(tt.text, W / 2, tt.y ?? H / 2);
    } else {
      const mega = tt.style === 'mega';
      const pop = easeOut(t / 0.16);
      const size = mega ? 168 : 150;
      octx.globalAlpha = Math.min(1, t / 0.06) * fadeOut;
      octx.translate(tt.x ?? W / 2, tt.y ?? H / 2);
      const s = lerp(mega ? 1.6 : 1.45, 1, pop) * (1 + 0.025 * t);
      octx.scale(s, s);
      octx.font = `800 ${size}px ${UI_FONT}`;
      if ('letterSpacing' in octx) octx.letterSpacing = mega ? '10px' : '6px';
      const room = tt.x ? Math.min(tt.x, W - tt.x) * 2 * 0.9 : W * 0.82;
      const fit = Math.min(1, room / (octx.measureText(tt.text).width * 1.06));
      octx.scale(fit, fit);
      // тень-обводка, потом заливка с цветной подсветкой
      octx.lineJoin = 'round';
      octx.lineWidth = 14; octx.strokeStyle = 'rgb(0 0 0 / 0.55)';
      octx.strokeText(tt.text, 0, 0);
      octx.shadowColor = tt.color ?? 'rgb(255 59 48)'; octx.shadowBlur = 50;
      octx.fillStyle = tt.color ?? '#fff';
      octx.fillText(tt.text, 0, 0);
    }
    octx.restore();
  }
}

/** Счётчик поколений роя: сверху слева, крупно — 001, потом щёлкает к 012 и к 060 */
function drawGeneration(time: number): void {
  if (time < T.gen1 || time >= T.title) return;
  const stage = time >= T.gen60 ? [T.gen60, 12, 60] : time >= T.gen12 ? [T.gen12, 1, 12] : [T.gen1, 1, 1];
  const since = time - stage[0];
  const shown = Math.round(lerp(stage[1], stage[2], easeOut(since / 0.35)));
  octx.save();
  octx.fillStyle = 'rgb(8 10 16 / 0.82)';
  roundRect(octx, 50, 46, 430, 170, 22); octx.fill();
  octx.font = `600 24px ${MONO_FONT}`; octx.fillStyle = 'rgb(255 255 255 / 0.6)'; octx.textBaseline = 'alphabetic';
  if ('letterSpacing' in octx) octx.letterSpacing = '8px';
  octx.fillText('ПОКОЛЕНИЕ', 84, 96);
  if ('letterSpacing' in octx) octx.letterSpacing = '4px';
  octx.font = `800 104px ${MONO_FONT}`; octx.fillStyle = '#ffd60a';
  octx.shadowColor = 'rgb(255 214 10 / 0.5)'; octx.shadowBlur = since < 0.4 ? 40 : 12;
  octx.fillText(String(shown).padStart(3, '0'), 78, 196);
  octx.restore();
}

// ─────────────────────────────── «как снято камерой» ───────────────────────────────
// Игра рисует чистую игрушечную картинку; в трейлере поверх — то, что даёт настоящая камера:
// смаз движения, свечение ярких мест, малая глубина резкости сверху (как макросъёмка), цвет «как в кино»
const half = Object.assign(document.createElement('canvas'), { width: W / 2, height: H / 2 });
const hctx = half.getContext('2d')!;
const tilt = Object.assign(document.createElement('canvas'), { width: W, height: H });
const tctx = tilt.getContext('2d')!;
const glowA = Object.assign(document.createElement('canvas'), { width: W / 4, height: H / 4 });
const gactx = glowA.getContext('2d')!;
const glowB = Object.assign(document.createElement('canvas'), { width: W / 4, height: H / 4 });
const gbctx = glowB.getContext('2d')!;
const prev = Object.assign(document.createElement('canvas'), { width: W, height: H });
const pctx = prev.getContext('2d')!;
let prevReady = false;

function lens(top: boolean, blur: number, glow = 0.55, streak = 0): void {
  // 1. глубина резкости: сверху и снизу кадра — размыто, середина резкая
  if (top) {
    hctx.filter = 'blur(5px)';
    hctx.drawImage(layer, 0, 0, W / 2, H / 2);
    hctx.filter = 'none';
    tctx.globalCompositeOperation = 'source-over';
    tctx.clearRect(0, 0, W, H);
    tctx.drawImage(half, 0, 0, W, H);
    const m = tctx.createLinearGradient(0, 0, 0, H);
    m.addColorStop(0, 'rgb(0 0 0 / 1)'); m.addColorStop(0.3, 'rgb(0 0 0 / 0)');
    m.addColorStop(0.72, 'rgb(0 0 0 / 0)'); m.addColorStop(1, 'rgb(0 0 0 / 1)');
    tctx.globalCompositeOperation = 'destination-in';
    tctx.fillStyle = m; tctx.fillRect(0, 0, W, H);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(tilt, 0, 0);
  }
  // 2. смаз движения: прошлый кадр просвечивает — быстрые места чуть тянутся
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (prevReady && blur > 0) { ctx.globalAlpha = blur; ctx.drawImage(prev, 0, 0); ctx.globalAlpha = 1; }
  pctx.drawImage(layer, 0, 0);
  prevReady = true;
  // 3. свечение: оставляем только яркое (фары, искры, окна), размываем и кладём поверх «экраном»
  if (glow <= 0) return;
  gactx.filter = 'brightness(0.7) contrast(3.2) saturate(1.4)';
  gactx.drawImage(layer, 0, 0, W / 4, H / 4);
  gactx.filter = 'none';
  gbctx.clearRect(0, 0, W / 4, H / 4);
  gbctx.filter = 'blur(7px)';
  gbctx.drawImage(glowA, 0, 0);
  gbctx.filter = 'none';
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = glow;
  ctx.drawImage(glowB, 0, 0, W, H);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  // 4. анаморфные полосы от фар и искр
  streaks(ctx, glowA, W, H, streak);
}

/** Цвет «как в кино» — у каждого мира свой: ночью бирюза с оранжевым, в неоне — циан с розовым */
function grade([from, to]: [string, string]): void {
  octx.save();
  octx.globalCompositeOperation = 'soft-light';
  const g = octx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, from); g.addColorStop(1, to);
  octx.fillStyle = g; octx.fillRect(0, 0, W, H);
  octx.restore();
}

// ─────────────────────────────── кадр ───────────────────────────────

// зерно плёнки: несколько заготовок, по кадру — своя
const grains = Array.from({ length: 6 }, () => {
  const g = Object.assign(document.createElement('canvas'), { width: 480, height: 270 });
  const c = g.getContext('2d')!, img = c.createImageData(480, 270);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.floor(rnd() * 255);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return g;
});

const cutTimes = [T.vision, T.gen1, T.gen12, T.gen60, T.title, T.final, T.logo, M, A, A + SHOT, A + 2 * SHOT, A + 3 * SHOT, CALM_END, FAST, FAST + BAR, FAST + 2 * BAR, FAST + 3 * BAR]; // в тишину режем без вспышки
/** Склейки «вжик» — между сценами одного ряда: этапы роя, трассы монтажа, нарезка в конце */
const whips = [T.gen12, T.gen60, A + SHOT, A + 2 * SHOT, A + 3 * SHOT, FAST + BAR, FAST + 2 * BAR, FAST + 3 * BAR];
const WHIP = 0.14;
const bigHits = [T.gen1, T.title, T.final, T.logo, M, CALM_END];
let current: Shot | null = null;
const shotStarted = new Set<Shot>();

function frame(n: number, encode = true): string {
  const time = n / FPS;
  const shot = shots.find((s) => time >= s.from && time < s.to) ?? shots[shots.length - 1];
  if (shot !== current) {
    current = shot;
    cracks = null; screenFx.length = 0; prevReady = false;
    if (!shotStarted.has(shot)) { shotStarted.add(shot); shot.enter?.(); }
  }
  // обстановка: тихая сцена — солнечный день, остальное — ночь игры или свой мир
  skyOf = shot.world ?? (shot.calm ? 'day' : 'night');
  const world = useWorld(skyOf);
  lights = world.theme === 'dark' ? 1 : 0.3;
  const local = time - shot.from;
  ctx.save();
  shot.draw(local, n);
  ctx.restore();
  // кадр-плашка (заставка, логотип) — без смаза: там текст
  if (!shot.raw) lens(!!shot.top, shot.flat || shot.calm || shot.hud ? 0 : slowmo > 0.5 ? 0.45 : 0.28, shot.flat ? 0.55 : world.glow, shot.flat || shot.calm ? 0 : lights * 0.55);
  if (!shot.flat && !shot.hud) drawWeather(ctx, world, W, H, !!shot.top, slowmo > 0.5 ? 0.35 : 1);
  // звук мотора — только в кабине
  const car = engineOn && cock ? cock.ride.car : null;
  engine[n] = car ? { speed: car.speed, gas: car.controls.gas, hill: car.hill, air: car.air, slow: slowmo } : null;

  // ── пост: тряска, вспышка, виньетка, зерно, полосы ──
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H);
  // удары: склейки на сильную долю и аварии, найденные по ходу заезда
  let shake = 0, punch = 0, chroma = 0, flash = 0, roll = 0;
  for (const h of [...bigHits.map((t) => ({ t, power: 1, roll: 0 })), ...impacts]) {
    const d = time - h.t;
    if (d < 0 || d > 1.2) continue;
    if (d < 0.5) shake = Math.max(shake, (1 - d / 0.5) * 18 * h.power);
    if (d < 0.4) punch = Math.max(punch, 0.05 * Math.min(1.4, h.power) * (1 - d / 0.4));
    if (d < 0.25) chroma = Math.max(chroma, (1 - d / 0.25) * 10 * h.power);
    if (d < 0.3) flash = Math.max(flash, 0.85 * Math.min(1, h.power) * (1 - d / 0.3) ** 2);
    if (h.roll) roll += h.roll * Math.exp(-d * 3) * Math.cos(d * 9);
  }
  const sinceCut = Math.min(...cutTimes.map((h) => (time >= h ? time - h : 99)));
  if (!shake && sinceCut < 0.2) shake = (1 - sinceCut / 0.2) * 6;
  const sx = shake ? Math.sin(n * 2.7) * shake : 0, sy = shake ? Math.cos(n * 3.1) * shake : 0;
  octx.save();
  octx.translate(W / 2 + sx, H / 2 + sy); octx.scale(1 + punch, 1 + punch); octx.rotate(roll); octx.translate(-W / 2, -H / 2);
  if (roll) octx.scale(1 + Math.abs(roll) * 1.2, 1 + Math.abs(roll) * 1.2); // повёрнутый кадр не открывает углы
  // склейка «вжик»: вокруг смены сцены кадр смазан вбок
  const near = whips.map((c, i) => ({ d: time - c, dir: i % 2 ? -1 : 1 })).find((w) => Math.abs(w.d) < WHIP);
  const whipK = near ? 1 - Math.abs(near.d) / WHIP : 0;
  if (whipK > 0.05) whip(octx, layer, whipK, near!.dir);
  // хроматическая «двоина» на ударе
  else if (chroma > 0.5) {
    octx.globalAlpha = 0.5;
    octx.drawImage(layer, -chroma, 0);
    octx.globalCompositeOperation = 'lighter';
    octx.globalAlpha = 0.35;
    octx.drawImage(layer, chroma, 0);
    octx.globalCompositeOperation = 'source-over';
    octx.globalAlpha = 1;
  } else octx.drawImage(layer, 0, 0);
  drawScreenFx(octx, slowmo > 0.5 ? 0.5 : 1);
  octx.restore();

  if (!shot.raw) grade(world.grade);
  drawGeneration(time);
  drawTitles(time);

  // виньетка и тёплый тон
  const v = octx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 1.05);
  v.addColorStop(0, 'rgb(0 0 0 / 0)'); v.addColorStop(1, 'rgb(0 0 0 / 0.6)');
  octx.fillStyle = v; octx.fillRect(0, 0, W, H);
  // вспышка на склейке
  if (flash > 0.01) { octx.fillStyle = `rgb(255 250 240 / ${flash})`; octx.fillRect(0, 0, W, H); }
  else if (sinceCut < 0.08 && !whipK) { octx.fillStyle = `rgb(255 255 255 / ${0.25 * (1 - sinceCut / 0.08)})`; octx.fillRect(0, 0, W, H); }
  // зерно
  octx.save();
  octx.globalCompositeOperation = 'overlay'; octx.globalAlpha = 0.09;
  octx.drawImage(grains[n % grains.length], 0, 0, W, H);
  octx.restore();
  // кинорамка: полосы сверху и снизу в начале и на заставках
  // полосы не выскакивают, а наезжают и уходят — как шторки
  const bars = Math.max(...[[-1, T.vision], [T.title, T.montage], [T.logo, T.end + 1]].map(([a, b]) => Math.min(ease((time - a) / 0.4), ease((b - time) / 0.3))));
  if (bars > 0.01) { const h = 70 * bars; octx.fillStyle = '#000'; octx.fillRect(0, 0, W, h); octx.fillRect(0, H - h, W, h); }
  // начало из черноты
  if (time < 0.6) { octx.fillStyle = `rgb(0 0 0 / ${1 - time / 0.6})`; octx.fillRect(0, 0, W, H); }
  return encode ? out.toDataURL('image/jpeg', 0.92) : '';
}

async function ready(): Promise<void> {
  await Promise.all([
    document.fonts.load(`800 100px ${UI_FONT}`, 'ОНИ УЧАТСЯ САМИ AI RACE'),
    document.fonts.load(`600 60px ${UI_FONT}`, 'Семь лучей видят дорогу'),
    document.fonts.load(`700 60px ${MONO_FONT}`, 'ПОКОЛЕНИЕ 0123 jspowwow'),
    document.fonts.load(`500 30px ${MONO_FONT}`, 'abc'),
    document.fonts.load(`500 44px ${UI_FONT}`, 'представляет…'),
    new Promise((r) => { if (logo.complete) r(null); else logo.onload = () => r(null); }),
  ]);
}

declare global { interface Window { promo: unknown } }
window.promo = { FPS, W, H, DURATION, BPM, frames: Math.round(DURATION * FPS), frame, cues, engine, T, ready: false };
ready().then(() => { (window.promo as { ready: boolean }).ready = true; });

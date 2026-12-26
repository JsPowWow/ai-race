// Титульная: витрина большого финала — «гонка всех участников» вживую.
// Сорок выдуманных участников едут одну трассу сразу, как на стриме финала: стая полупрозрачная,
// первая тройка ярко и подписана, табло-флапы с лидерами и полоса прогресса, где каждый — точка.
// Участники — три бота игры с чуть встряхнутыми весами; всё из seed, поэтому заезд у всех одинаковый.
import { mount, signal } from '@reely/dommy';
import { size } from '@reely/dommy-kit';
import { Camera, fitCanvas, clear, drawTrack, cssColor, UI_FONT } from '../../engine/draw/render.ts';
import { drawTraffic, drawCar, drawPack } from '../../engine/draw/car-draw.ts';
import { withTraffic, trafficAt } from '../../engine/world/traffic.ts';
import { Car, maxTicksFor, SOFT_BUMPS } from '../../engine/world/car.ts';
import { lapOf } from '../../engine/world/track.ts';
import { parseCarFile } from '../../engine/course/car-file.ts';
import { cloneBrain, type Brain } from '../../engine/net/brain.ts';
import { mulberry32, hashString } from '../../engine/core/utils.ts';
import { thinkVariants } from '../../student/think.js';
import { FlapBoard, type FlapColumn, type FlapRow } from '../components/flap-board.tsx';
import { BOTS } from '../generated/bots.js';
import { seedTrack } from '../tracks.ts';
import { element } from '../dom.ts';
import { num, plural } from '../format.ts';
import { onLook } from '../look.ts';

const SEED = 'поток';
const RACERS = 40;
const SPEED = 5;            // тиков за кадр: этап целиком — секунд за 15
const TOP = 3;              // первая тройка — ярко и с подписью
const LABEL_GAP = 90;       // px мира: ближе к подписанной машине — свою подпись не рисуем
const BOARD_ROWS = 6;
const FLAPS_EVERY = 40;     // табло листаем раз в ~0,7 с: чаще — строки не успевают долистаться и не читаются
const OVERTIME = 1.5;       // лидер доехал — ждём остальных ещё половину его времени
const HOLD_MS = 3500;       // этап кончился — постоять с итогами и начать снова

// логины как на GitHub: финал подписывает машины тем, кто их сдал
const A = ['turbo', 'neo', 'red', 'fast', 'lazy', 'pixel', 'dark', 'happy', 'mad', 'tiny', 'mega', 'cool', 'silent', 'crazy', 'retro'];
const B = ['fox', 'coder', 'cat', 'driver', 'bot', 'moose', 'panda', 'wolf', 'duck', 'rider', 'dev', 'owl', 'tiger', 'yak', 'otter'];

type Racer = { nick: string; color: string; brain: Brain; sensors: ReturnType<typeof parseCarFile>['sensors']; think: (typeof thinkVariants)[keyof typeof thinkVariants]['think'] };

// Дедушка учился на одной трассе — на секретной он сходит на старте, и треть поля стояла бы у черты
const FIELD = BOTS.filter((bot) => bot.name !== 'Дедушка');

/** Участники: бот игры, а веса чуть встряхнуты — как у игроков, которые учили каждый по-своему */
function makeRacers(): Racer[] {
  const rnd = mulberry32(hashString(SEED));
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const used = new Set<string>();
  return Array.from({ length: RACERS }, (_, i) => {
    const bot = parseCarFile(FIELD[i % FIELD.length]);
    const rate = 0.02 + rnd() * 0.12;
    const shake = (w: number) => (rnd() < rate ? w + (rnd() - 0.5) * 0.4 : w);
    const brain = cloneBrain(bot.brain);
    for (const layer of brain.layers) {
      layer.weights = layer.weights.map((row) => row.map(shake));
      layer.biases = layer.biases.map(shake);
    }
    let nick;
    do nick = `${pick(A)}-${pick(B)}`; while (used.has(nick));
    used.add(nick);
    const color = `hsl(${Math.round(rnd() * 360)} 75% 58%)`;
    return { nick, color, brain, sensors: bot.sensors, think: thinkVariants[bot.thinkId as keyof typeof thinkVariants].think };
  });
}

const racers = makeRacers();
const track = withTraffic(seedTrack(SEED), 'all');
const maxTicks = maxTicksFor(track);

let cars: Car[] = [];
let tick = 0;
let leaderTicks = 0;
let holdUntil = 0;
let frames = 0;

function start(): void {
  cars = racers.map((r) => new Car(track, { ...r, bumps: SOFT_BUMPS })); // как в настоящем финале: удар — не конец заезда
  tick = 0;
  leaderTicks = 0;
  holdUntil = 0;
}
start();

const over = () => cars.every((c) => c.done) || (leaderTicks > 0 && tick > leaderTicks * OVERTIME);

/** Порядок как в финале: доехавшие — по времени, дальше — кто проехал дальше (сошедший тоже) */
function order(): number[] {
  return cars.map((_, i) => i).sort((a, b) => {
    const ca = cars[a], cb = cars[b];
    const fa = ca.status === 'finished', fb = cb.status === 'finished';
    if (fa !== fb) return fa ? -1 : 1;
    return fa ? ca.ticks - cb.ticks : cb.bestS - ca.bestS;
  });
}

// ── табло ──

type Key = 'place' | 'name' | 'lap' | 'time';
const COLUMNS: readonly FlapColumn<Key>[] = [
  { key: 'place', title: '№', width: 2, align: 'end' },
  { key: 'name', title: 'Участник', width: 12 },
  { key: 'lap', title: 'Круг', width: 3 },
  { key: 'time', title: 'Время', width: 5, align: 'end' },
];

const rows = signal<readonly FlapRow<Key>[]>([]);
const stageTitle = signal('Финал · этап 1');
const counts = signal({ driving: RACERS, finished: 0, out: 0 });

function resultText(car: Car): string {
  if (car.status === 'finished') return num(car.ticks / 60);
  if (car.status === 'crashed') return 'сход';
  if (car.done) return 'стоп';
  return '';
}

function publish(): void {
  rows.value = order().slice(0, BOARD_ROWS).map((i, place) => {
    const car = cars[i];
    return {
      id: i, color: racers[i].color, rank: place + 1,
      cells: {
        place: String(place + 1),
        name: racers[i].nick,
        lap: car.status === 'finished' ? 'фин' : `${lapOf(track, car.bestS)}/${track.laps}`,
        time: resultText(car),
      },
    };
  });
  const finished = cars.filter((c) => c.status === 'finished').length;
  const driving = holdUntil ? 0 : cars.filter((c) => !c.done).length;
  counts.value = { driving, finished, out: RACERS - finished - driving };
  stageTitle.value = holdUntil ? 'Итоги этапа 1' : 'Финал · этап 1';
}

const counter = () => {
  const { driving, finished, out } = counts.value;
  return `Едут ${driving} · доехали ${finished} · ${out} ${plural(out, 'сошёл', 'сошли', 'сошли')}`;
};

mount(element('#introFlaps'), () => (
  <FlapBoard label="Табло финала: первая шестёрка" title={() => stageTitle.value} columns={COLUMNS} rows={() => rows.value} fill={() => BOARD_ROWS} />
));
mount(element('#introFinalCount'), () => <>{counter}</>);

// ── трасса и полоса прогресса ──

const canvas = element<HTMLCanvasElement>('#introFinal');
const canvasSize = size(canvas);
const ctx = canvas.getContext('2d');
const strip = element<HTMLCanvasElement>('#introFinalStrip');
const stripSize = size(strip);
const sctx = strip.getContext('2d');
const cam = new Camera();
cam.mode = 'fit';

// не на экране — не считаем и не рисуем: сорок машин зря крутят процессор
let visible = false;
new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);

let colors = { driving: '', finished: '', out: '' };
const readColors = () => {
  colors = { driving: cssColor('--hud-digit'), finished: cssColor('--hud-up'), out: cssColor('--hud-muted') };
};
readColors();
onLook(readColors);

function step(): void {
  if (holdUntil) {
    if (performance.now() > holdUntil) start();
    return;
  }
  for (let k = 0; k < SPEED; k++) {
    const traffic = trafficAt(track, track.traffic, tick);
    for (const car of cars) if (!car.done) car.step(track, maxTicks, traffic);
    tick++;
    if (!leaderTicks && cars.some((c) => c.status === 'finished')) leaderTicks = tick;
    if (over()) {
      holdUntil = performance.now() + HOLD_MS;
      publish();
      return;
    }
  }
}

function drawField(ranked: number[]): void {
  if (!ctx) return;
  const dpr = fitCanvas(canvas, canvasSize.value);
  cam.update(canvas, track, null, dpr);
  clear(ctx, canvas);
  cam.apply(ctx, canvas);
  drawTrack(ctx, track, cam);
  drawTraffic(ctx, trafficAt(track, track.traffic, tick));
  const top = new Set(ranked.slice(0, TOP));
  // сзади — стая: сошедшие едва видны, едущие полупрозрачные; поверх — первая тройка
  drawPack(ctx, cars.flatMap((car, i) => (top.has(i) ? [] : [{ x: car.x, y: car.y, angle: car.angle, color: racers[i].color, alpha: car.status === 'crashed' ? 0.2 : 0.55 }])));
  // подписи — от лидера вниз; кто едет вплотную к уже подписанному — без подписи, чтобы буквы не слиплись
  const labeled: Car[] = [];
  const labels = ranked.slice(0, TOP).map((i) => {
    const car = cars[i];
    const free = labeled.every((other) => Math.hypot(other.x - car.x, other.y - car.y) > LABEL_GAP);
    if (free) labeled.push(car);
    return free ? `${ranked.indexOf(i) + 1} ${racers[i].nick}` : null;
  });
  for (let k = TOP - 1; k >= 0; k--) {
    const i = ranked[k];
    if (i !== undefined) drawCar(ctx, cars[i], { color: racers[i].color, label: labels[k], cam });
  }
}

function drawStrip(ranked: number[]): void {
  if (!sctx) return;
  const dpr = fitCanvas(strip, stripSize.value);
  const W = strip.width, H = strip.height;
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, W, H);
  const left = 52 * dpr, right = W - 52 * dpr, base = H - 12 * dpr;
  sctx.globalAlpha = 0.45;
  sctx.fillStyle = colors.out;
  sctx.fillRect(left, base + 5 * dpr, right - left, 2 * dpr);
  sctx.globalAlpha = 1;
  sctx.font = `700 ${10 * dpr}px ${UI_FONT}`;
  sctx.textBaseline = 'middle';
  sctx.fillStyle = colors.out;
  sctx.textAlign = 'right';
  sctx.fillText('СТАРТ', left - 8 * dpr, base + 5 * dpr);
  sctx.textAlign = 'left';
  sctx.fillText('ФИНИШ', right + 8 * dpr, base + 5 * dpr);
  // точки в одном месте — столбиком, а не друг на друга
  const dot = 4 * dpr, stepY = 4.5 * dpr, maxRows = Math.max(1, Math.floor((H - 18 * dpr) / stepY));
  const bins = new Map<number, number>();
  const length = track.finishS - track.startS;
  for (const i of [...ranked].reverse()) {
    const car = cars[i];
    const share = Math.max(0, Math.min(1, (car.bestS - track.startS) / length));
    const x = left + (right - left) * share;
    const bin = Math.round(x / (dot + dpr));
    const k = bins.get(bin) ?? 0;
    bins.set(bin, k + 1);
    sctx.fillStyle = car.status === 'finished' ? colors.finished : car.done ? colors.out : colors.driving;
    sctx.fillRect(x - dot / 2, base - (k % maxRows) * stepY - dot / 2, dot, dot);
  }
}

export const introFinal = {
  frame(): void {
    if (!visible) return;
    step();
    const ranked = order();
    drawField(ranked);
    drawStrip(ranked);
    if (frames++ % FLAPS_EVERY === 0) publish();
  },
};

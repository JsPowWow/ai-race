// Титульная страница: о чём игра, живое демо бота, «потрогай мозг» (стенд + табло), дорожка уроков.
// Почти вся страница — статичный текст в app/markup.html: его удобно читать и править как документ.
// Здесь — то, что живёт: демо-заезд, стенд с табло мозга и фрагмент настоящего файла бота (он строится из данных бота).
import { mount, effect } from '@reely/dommy';
import { Camera, fitCanvas, clear, drawTrack } from '../../engine/draw/render.ts';
import { drawTraffic, drawCar } from '../../engine/draw/car-draw.ts';
import { withTraffic, trafficAt } from '../../engine/world/traffic.ts';
import { Car, maxTicksFor } from '../../engine/world/car.ts';
import { parseCarFile } from '../../engine/course/car-file.ts';
import { thinkVariants } from '../../student/think.js';
import { createStand } from '../brain-stand.ts';
import { createBrainBoard } from '../brain-board/board.js';
import { seedTrack } from '../tracks.ts';
import { BOTS } from '../generated/bots.js';
import { size } from '@reely/dommy-kit';
import { element } from '../dom.ts';
import { onLook } from '../look.ts';
import { bytes, plural } from '../format.ts';
import { lessonProgress } from '../lesson.tsx';
import { LESSONS } from '../lessons.ts';
import { $$ } from '../ui.ts';
import { introFinal } from './intro-final.tsx';

const DEMO_SEED = 'витрина';
const DEMO_SPEED = 3; // тиков за кадр
const PAUSE_AFTER_FINISH = 1200; // мс: доехал — постоял, поехал снова

type BotFile = (typeof BOTS)[number];
const toretto: BotFile = BOTS.find((b) => b.name === 'Торетто') ?? BOTS[0];
// Демо едет на исходном think.js, а не на правках игрока: титульная работает, даже если код на «Коде» сломан
const bot = parseCarFile(toretto);
const demoDriver = { brain: bot.brain, sensors: bot.sensors, think: thinkVariants[bot.thinkId as keyof typeof thinkVariants].think };

// ── демо: бот едет по трассе, которую видит впервые ──

const canvas = element<HTMLCanvasElement>('#introCanvas');
const canvasSize = size(canvas);
const ctx = canvas.getContext('2d');
const cam = new Camera();
cam.mode = 'follow'; // крупно за ботом: видно, как он сам смотрит сенсорами и рулит (вся трасса со стаей — ниже, в финале)
const track = withTraffic(seedTrack(DEMO_SEED), 'all');
let car = new Car(track, demoDriver);
let pauseUntil = 0;

function drawDemo(): void {
  if (!car.done) {
    for (let k = 0; k < DEMO_SPEED && !car.done; k++) car.step(track, maxTicksFor(track), trafficAt(track, track.traffic, car.ticks));
  } else {
    pauseUntil ||= performance.now() + PAUSE_AFTER_FINISH;
    if (performance.now() > pauseUntil) {
      car = new Car(track, demoDriver);
      pauseUntil = 0;
      cam.ready = false; // снова на старт — камера прыгает, а не летит через всю трассу
    }
  }
  if (!ctx) return;
  const dpr = fitCanvas(canvas, canvasSize.value);
  cam.update(canvas, track, car, dpr);
  clear(ctx, canvas);
  cam.apply(ctx, canvas);
  drawTrack(ctx, track, cam);
  drawTraffic(ctx, trafficAt(track, track.traffic, car.ticks));
  drawCar(ctx, car, { color: toretto.color, body: bot.body, sensors: true, label: toretto.name, cam });
}

// ── «Потрогай мозг»: стенд и табло одного бота, зажатый сенсор общий ──

const stand = createStand(element<HTMLCanvasElement>('#standCanvas'), toretto);
const board = createBrainBoard({
  canvas: element<HTMLCanvasElement>('#brainBoard'), card: element('#brainFormula'), zoomBar: element<HTMLElement>('.intro-brain .zoom'), brain: stand.brain,
  onSensor: (i: number, down: boolean) => stand.press(i, down),
});
let lastFrame = performance.now();

function drawBrain(): void {
  const now = performance.now();
  const trace = stand.tick();
  stand.draw();
  board.frame(trace, stand.pressed, (now - lastFrame) / 1000);
  lastFrame = now;
}

// ── файл мозга: настоящий фрагмент файла с весами того же бота, что на стенде ──

const round = (x: number) => Math.round(x * 100) / 100;
const short = (list: number[], n = 3) => `[${list.slice(0, n).map(round).join(', ')}, …]`;

/** Начало файла бота, как его видно в редакторе: всё, кроме тысяч весов. Строки — не длиннее ~42 знаков: так фрагмент
 *  целиком влезает в телефон и не прячет конец строки за прокруткой */
function preview(file: BotFile): string {
  const [first] = file.brain.layers;
  return [
    '{',
    `  "format": "${file.format}",`,
    `  "name": "${file.name}",`,
    '  "sensors": {',
    `    "count": ${file.sensors.count}, "spread": ${file.sensors.spread},`,
    `    "length": ${file.sensors.length}`,
    '  },',
    `  "think": "${file.think}",`,
    `  "layers": [${file.layers.join(', ')}],`,
    '  "brain": { "layers": [',
    '    {',
    `      "weights": [${short(first.weights[0], 2)}, …],`,
    `      "biases": ${short(first.biases, 2)}`,
    '    },',
    '    …',
    '  ] }',
    '}',
  ].join('\n');
}

function BrainFile({ file }: { file: BotFile }): Node {
  const numbers = file.brain.layers.reduce((n, l) => n + l.biases.length + l.weights.flat().length, 0);
  const size = bytes(JSON.stringify(file).length);
  return (
    <>
      <p>Весь «мозг» машины — это маленький файл: <b>{size}</b>, в нём <b>{`${numbers} ${plural(numbers, 'число', 'числа', 'чисел')}`}</b>. Обучение — это поиск правильных чисел. Этот файл ты и приносишь на гонку.</p>
      <pre tabIndex={0} aria={{ ariaLabel: 'Фрагмент файла с весами' }}>{preview(file)}</pre>
    </>
  );
}

mount(element('#brainFile'), () => <BrainFile file={toretto} />);

// ── карта пути: где ты в игре ──
// У каждого урока на титульной — сколько шагов отмечено и достигнута ли цель; кнопка «Поехали» ведёт туда,
// где остановился. Пришёл впервые — всё как для новичка: «Начнём с урока 1».

const PATH = ['teach', 'train', 'code', 'exam', 'race'] as const;
const passed = (tab: string) => {
  const p = lessonProgress(tab);
  return !!p && (p.reached === true || p.done === p.total);
};

function PathStatus({ tab }: { tab: string }): Node {
  const text = () => {
    const p = lessonProgress(tab);
    if (!p || (!p.done && !p.reached)) return '';
    const goal = p.reached ? ' · цель достигнута' : '';
    return `Шаги: ${p.done} из ${p.total}${goal}`;
  };
  return <>{text}</>;
}
for (const el of $$('#introPage [data-status]')) {
  const tab = el.dataset.status ?? '';
  mount(el, () => <PathStatus tab={tab} />);
  effect(() => el.closest('li')?.toggleAttribute('data-passed', passed(tab)));
}

// «Поехали»: с урока, где остановился (первый не пройденный); всё пройдено — на гонку
effect(() => {
  const started = PATH.some((tab) => { const p = lessonProgress(tab); return !!p && (p.done > 0 || p.reached === true); });
  const next = PATH.find((tab) => !passed(tab)) ?? 'race';
  const n = PATH.indexOf(next) + 1;
  const title = LESSONS[next].title;
  for (const button of $$('#introPage [data-start]')) {
    button.dataset.go = next;
    button.textContent = started ? (PATH.every(passed) ? 'На гонку' : `Продолжить: ${title}`) : 'Поехали';
  }
  element('#introNext').textContent = !started ? 'Начнём с урока 1 — «Я учу»'
    : PATH.every(passed) ? 'Все пять уроков пройдены — дальше гонка и большой финал'
    : `Урок ${n} из 5 — «${title}»`;
});

export const introTab = {
  enter() {
    car = new Car(track, demoDriver); // каждый раз смотрим заезд с начала
    pauseUntil = 0;
    cam.ready = false;
    lastFrame = performance.now(); // табло не «догоняет» время, пока вкладка была закрыта
  },
  frame() {
    drawDemo();
    drawBrain();
    introFinal.frame();
  },
};

/** После смены темы: табло берёт цвета из токенов */
onLook(() => board.readColors());

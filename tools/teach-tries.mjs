// Опыт: почему «Я учу» учит сразу несколько попыток (TRIES в app/tabs/teach-learn.tsx).
// Водитель едет «Разминку» с клавиатуры: газ в пол (с помощником газа), руль — стрелками. Три чистых круга, каждый
// чуть позже нажат (на 0, 1 и 2 тика), — примеры. На них учим мозг 15 → 6 → 7 «Плавный» (20 эпох) с разных случайных весов и смотрим, доехал
// ли он сам. Водители: записанный на сайте заезд и модели — держат стрелку или стучат по ней.
// Запуск: node tools/teach-tries.mjs
//
// Что вышло: у моделей почти любая попытка доезжает, а на записи с сайта — только 4 из 10 (43%): остальные глохнут
// у старта или бьются в первый поворот. Руль там — рывки по 5 тиков, на каждом помощник отпускает газ, и мозг
// путает «рулю» с «не газую». Лучшая из пяти доезжает в 88% — столько попыток и учим.
import { Car, maxTicksFor, DEFAULT_SENSORS, rayCount } from '../engine/world/car.ts';
import { getTrainingTrack, pointAt } from '../engine/world/track.ts';
import { mulberry32 } from '../engine/core/utils.ts';
import { createBrain, layerSizes } from '../engine/net/brain.ts';
import { sampleOf, worthLearning, trainEpoch } from '../engine/learn/imitation.ts';
import { assistGas } from '../app/drive-assist.ts';
import { thinkVariants } from '../student/think.js';

const track = getTrainingTrack('warmup');
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const press = (key, speed) => assistGas({ gas: 1, brake: 0, left: key < 0 ? 1 : 0, right: key > 0 ? 1 : 0 }, speed);

/**
 * Заезд по «Разминке», записанный на сайте: стрелки по тикам («R5» — вправо 5 тиков, «.7» — ничего 7 тиков).
 * Так рулят с клавиатуры: стучат по стрелке короткими нажатиями. Круг — 32 с, без аварий.
 */
const RECORDED = [
  '.96 R5 .7 R5 .5 R5 .5 R5 .5 R5 .7 R5 .7 R5 .7 R5 .13 R5 .21 R5 .6 R5 .5 R5 .6 R5 .7 R5 .7 R5 .7 R5 .9 R5 .11',
  'R5 .42 R5 .27 L5 .5 R5 .5 R7 .5 R8 .5 R5 .5 R5 .7 R5 .8 R5 .8 R5 .16 R5 .17 R5 .6 R5 .5 R5 .6 R5 .7 R5 .7 R5',
  '.8 R5 .8 R5 .15 R5 .49 R5 .35 R11 .5 R10 .5 R5 .5 R5 .7 R5 .9 R5 .12 R5 .21 R5 .6 R5 .6 R5 .5 R5 .7 R5 .8 R5',
  '.7 R5 .8 R5 .13 R5 .43 R5 .24 L5 .5 R5 .5 R8 .5 R6 .5 R5 .5 R5 .5 R5 .7 R5 .9 R5 .12 R5 .21 R5 .6 R5 .6 R5 .6',
  'R5 .7 R5 .6 R5 .8 R5 .7 R5 .12 R5 .34 R5 .30 L5 .7 R5 .5 R5 .5 R6 .5 R8 .5 R5 .5 R5 .6 R5 .9 R5 .10 R5 .24 R5',
  '.7 R5 .6 R5 .7 R5 .5 R5 .8 R5 .7 R5 .8 R5 .11 R5 .30 R5 .35 L5 .8 R5 .6 R5 .5 R7 .5 R8 .5 R5 .5 R5 .7 R5 .8 R5',
  '.10 R5 .24 R5 .7 R5 .6 R5 .6 R5 .6 R5 .8 R5 .7 R5 .8 R5 .11 R5 .31 R5 .18',
].join(' ');
const recorded = RECORDED.split(' ').flatMap((part) => Array(+part.slice(1)).fill(part[0] === 'R' ? 1 : part[0] === 'L' ? -1 : 0));

/**
 * Круг водителя-модели: смотрит на look px вперёд, рулит, когда мимо дороги больше dead. Держит стрелку не меньше
 * minPress тиков — или (tap > 0) постукивает по ней: tap тиков нажата, gap отпущена. late — на сколько тиков
 * опаздывает (у человека круги не одинаковые). Возвращает чем кончилось и примеры.
 */
function lap(look, dead, minPress, tap = 0, gap = 0, keys = null, late = 0) {
  const car = new Car(track, {});
  const max = maxTicksFor(track);
  const samples = [];
  const seen = [];
  let key = 0, held = 0;
  while (!car.done) {
    const p = pointAt(track, car.s + look);
    seen.push(wrap(Math.atan2(p.y - car.y, p.x - car.x) - car.angle));
    const err = seen[Math.max(0, seen.length - 1 - late)];
    const want = err > dead ? 1 : err < -dead ? -1 : 0;
    if (keys) key = keys[car.ticks - late] ?? 0;
    else if (tap) { // постукивает: нажал на tap тиков, отпустил хотя бы на gap — и снова, пока надо
      held++;
      if (key !== 0 && held >= tap) { key = 0; held = 0; } else if (key === 0 && held >= gap && want !== 0) { key = want; held = 0; }
    } else if (++held >= minPress && want !== key) { key = want; held = 0; }
    Object.assign(car.controls, press(key, car.speed));
    car.step(track, max);
    const s = sampleOf(car);
    if (worthLearning(s)) samples.push(s);
  }
  return { status: car.status, samples };
}

/** Доехал ли мозг сам и за сколько тиков (не доехал — Infinity) */
function drive(brain) {
  const car = new Car(track, { brain, think: thinkVariants.smooth.think, sensors: DEFAULT_SENSORS });
  const max = maxTicksFor(track);
  while (!car.done) car.step(track, max);
  return car.status === 'finished' ? car.ticks : Infinity;
}

const sizes = layerSizes(rayCount(DEFAULT_SENSORS), [6]);
const TRIALS = 40;
const DRIVERS = [
  { name: 'запись с сайта', keys: recorded },
  { name: 'держит стрелку', look: 100, dead: 0.1, minPress: 5 },
  { name: 'держит, смотрит ближе', look: 80, dead: 0.05, minPress: 3 },
  ...[2, 4].flatMap((gap) => [80, 120].map((look) => ({ name: `стучит 5/${gap}, смотрит на ${look}`, look, dead: 0.05, minPress: 0, tap: 5, gap }))),
];
for (const { name, look = 0, dead = 0, minPress = 0, tap = 0, gap = 0, keys = null } of DRIVERS) {
  const laps = [0, 1, 2].map((late) => lap(look, dead, minPress, tap, gap, keys, late));
  if (laps.some((l) => l.status !== 'finished')) { console.log(`${name}: сам не доехал`); continue; }
  const samples = laps.flatMap((l) => l.samples);
  const ticks = [];
  for (let seed = 1; seed <= TRIALS; seed++) {
    const rnd = mulberry32(seed * 7919);
    const brain = createBrain(sizes, rnd);
    for (let e = 0; e < 20; e++) trainEpoch(brain, samples, 0.05, rnd);
    ticks.push(drive(brain));
  }
  const best = (tries) => {
    let wins = 0, groups = 0;
    for (let i = 0; i + tries <= TRIALS; i += tries, groups++) if (ticks.slice(i, i + tries).some(Number.isFinite)) wins++;
    return `${Math.round((100 * wins) / groups)}%`;
  };
  console.log(`${name}: одна попытка ${best(1)}, лучшая из 3 — ${best(3)}, из 5 — ${best(5)}`);
}

// Опыт к ценам сборки (#22, ADR 0003): есть ли у каждой покупки трасса, где она выигрывает, и нет ли сборки «лучше везде».
// Запуск: node tools/price-check.mjs [поколений=60] [опытов=2]
// Каждая сборка — свой процесс, сколько ядер, столько сразу: 100 × 3 на четырёх ядрах — минут двадцать, на одном — около часа.
//
// Сборки на границе бюджета учатся одинаково: рой по умолчанию на «Миксе» (как на вкладке: три поколения из пяти —
// учебные трассы, два — новые по seed), с попутными и встречными. Потом лучший мозг едет «экзамен»:
// учебные трассы и незнакомые трассы по seed, мягкие удары — как на «Экзамене» и гонке.
// Печатает долю финишей и среднее время финиша по группам трасс.
import { TRAINING_TRACKS, getTrainingTrack, generateTrack, withCoins } from '../engine/world/track.ts';
import { withTraffic } from '../engine/world/traffic.ts';
import { Evolution } from '../engine/learn/evolution.ts';
import { Car, carReport, maxTicksFor, rayCount, SOFT_BUMPS } from '../engine/world/car.ts';
import { layerSizes } from '../engine/net/brain.ts';
import { mulberry32 } from '../engine/core/utils.ts';
import { thinkVariants, DEFAULT_THINK } from '../student/think.js';
import { fitnessOf, MUTATIONS, DEFAULT_RECIPE, crossover } from '../engine/learn/recipes.ts';
import { cost, BUDGET } from '../engine/course/build.ts';
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const GENERATIONS = Number(process.argv[2] ?? 60), RUNS = Number(process.argv[3] ?? 2);
const POPULATION = 100, RATE = 0.1;
const fitness = fitnessOf(DEFAULT_RECIPE.parts), { mutate } = MUTATIONS[DEFAULT_RECIPE.mutation];
const { think } = thinkVariants[DEFAULT_THINK];

/** Сборки: по умолчанию (50 очков) и четыре «всё в одно» у потолка бюджета */
const BUILDS = {
  'по умолчанию': { sensors: { count: 5, spread: 90, length: 160 }, hidden: [6] },
  'много глаз': { sensors: { count: 13, spread: 120, length: 160 }, hidden: [6] },
  'дальние глаза': { sensors: { count: 7, spread: 90, length: 260 }, hidden: [16] },
  'глаза назад': { sensors: { count: 7, spread: 90, length: 160, back: 3, backLength: 80, backSpread: 30 }, hidden: [12] },
  'большой мозг': { sensors: { count: 5, spread: 90, length: 160 }, hidden: [16, 12] },
};

const mixTrack = (g) => (g % 5 < 3 ? getTrainingTrack(TRAINING_TRACKS[g % 5].id) : generateTrack(`микс-${g}`));
const EXAM = {
  'учебные': TRAINING_TRACKS.map(({ id }) => getTrainingTrack(id)),
  'новые': ['экзамен-1', 'экзамен-2', 'экзамен-3', 'экзамен-4', 'экзамен-5', 'экзамен-6'].map((s) => generateTrack(s)),
};

function train(build, seed) {
  const saved = Math.random;
  Math.random = mulberry32(seed);
  try {
    const evo = new Evolution({ sizes: layerSizes(rayCount(build.sensors), build.hidden), sensors: build.sensors, think, mutate, crossover, fitness, population: POPULATION, rate: RATE });
    for (let g = 0; g < GENERATIONS; g++) {
      evo.spawn(withCoins(withTraffic(mixTrack(g), 'all'), g));
      while (evo.step() > 0 && evo.tick < evo.maxTicks);
      evo.evaluate();
    }
    return evo.parent;
  } finally {
    Math.random = saved;
  }
}

/** Заезд мозга, как на «Экзамене»: с машинами, мягкие удары */
function drive(brain, build, base) {
  const track = withCoins(withTraffic(base, 'all'), 0);
  const car = new Car(track, { brain, think, sensors: build.sensors, bumps: SOFT_BUMPS });
  const max = maxTicksFor(track);
  while (!car.done) car.step(track, max);
  return { car, track };
}

/** Одна сборка: учится RUNS раз и едет экзамен → строка таблицы */
function measure(name) {
  const build = BUILDS[name];
  const rows = { 'учебные': [], 'новые': [] };
  for (let k = 0; k < RUNS; k++) {
    const brain = train(build, k + 1);
    for (const [group, tracks] of Object.entries(EXAM)) for (const t of tracks) rows[group].push(drive(brain, build, t));
  }
  const text = Object.entries(rows).map(([group, runs]) => {
    const cars = runs.map((r) => r.car);
    const done = cars.filter((c) => c.status === 'finished');
    const time = done.length ? done.reduce((s, c) => s + c.finishTick, 0) / done.length / 60 : NaN;
    const pct = runs.reduce((sum, r) => sum + carReport(r.car, r.track).progressPct, 0) / runs.length;
    return `${group}: ${done.length}/${cars.length} доехали${done.length ? ` за ${time.toFixed(1)} с` : ''}, в среднем ${pct.toFixed(0)}%`;
  });
  return `${name.padEnd(14)} ${String(cost(build)).padStart(3)} очк.  ${text.join('  |  ')}`;
}

/** Сборку считает отдельный процесс (этот же файл с --one=имя): рой занимает ядро целиком */
const inChild = (name) => new Promise((done, fail) => {
  const args = [fileURLToPath(import.meta.url), String(GENERATIONS), String(RUNS), `--one=${name}`];
  execFile(process.execPath, args, { maxBuffer: 1 << 20 }, (error, stdout) => (error ? fail(error) : done(stdout.trim())));
});

const one = process.argv.find((a) => a.startsWith('--one='));
if (one) {
  console.log(measure(one.slice('--one='.length)));
} else {
  console.log(`Бюджет ${BUDGET}. Рой ${POPULATION} × ${GENERATIONS} поколений на «Миксе» с машинами, ${RUNS} опыта на сборку.\n`);
  const names = Object.keys(BUILDS), lines = new Array(names.length);
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const i = next++;
      lines[i] = await inChild(names[i]);
      console.error(`готово: ${names[i]}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), names.length) }, worker));
  for (const line of lines) console.log(line);
}

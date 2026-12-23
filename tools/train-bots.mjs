// Обучить ботов-соперников для вкладки «Гонка» и сохранить в tools/bots.json.
// Запуск: node tools/train-bots.mjs   (несколько минут), потом npm run build
import { writeFileSync } from 'node:fs';
import { getTrainingTrack, generateTrack, withCoins } from '../engine/world/track.ts';
import { layerSizes } from '../engine/net/brain.ts';
import { rayCount } from '../engine/world/car.ts';
import { FORMAT } from '../engine/course/car-file.ts';
import { withTraffic } from '../engine/world/traffic.ts';
import { thinkVariants } from '../student/think.js';
import { fitnessOf } from '../engine/learn/recipes.ts';
import { drive, evolveOnTracks, resultText } from './sim.mjs';

const training = (id, traffic = 'all') => withTraffic(getTrainingTrack(id), traffic);
const random = (seed, traffic = 'all') => withTraffic(generateTrack(seed), traffic);

const byDistance = fitnessOf([]);
const bySpeed = fitnessOf(['finish']);

const RECIPES = [
  {
    // учился на одной трассе и без машин — пример переобучения
    name: 'Дедушка', color: '#b5651d', body: 'pickup', think: 'step',
    sensors: { count: 5, spread: 90, length: 160 }, hidden: [6],
    generations: 8, population: 80, rate: 0.1, fitness: byDistance,
    tracksFor: () => [training('warmup', 'none')],
  },
  {
    name: 'Торетто', color: '#1c7ed6', body: 'sport', think: 'smooth',
    sensors: { count: 7, spread: 120, length: 180 }, hidden: [8],
    generations: 120, population: 60, rate: 0.1, fitness: bySpeed,
    // сначала попутные, потом и встречные на половине трасс: только с попутными он не доезжал гонку со встречными
    tracksFor: (g) => {
      const traffic = g < 40 ? 'same' : 'all';
      return [training('snake', 'same'), training('hairpin', traffic), random(`bot-t-${g}`, 'same'), random(`bot-t2-${g}`, traffic)];
    },
  },
  {
    name: 'Бабушка', color: '#2f9e44', body: 'minivan', think: 'smooth',
    sensors: { count: 7, spread: 120, length: 200 }, hidden: [8, 6],
    generations: 160, population: 60, rate: 0.08, fitness: bySpeed,
    // сначала только попутные — со встречными с нуля рой не выбирается; «Развилка» — чтобы читала знак
    tracksFor: (g) => {
      const traffic = g < 60 ? 'same' : 'all';
      const tracks = [training('snake', traffic), training('hairpin', traffic), training('maze', traffic), random(`bot-s-${g}`, traffic), random(`bot-s2-${g}`, traffic), random(`bot-s3-${g}`, traffic)];
      return tracks.map((t) => withCoins(t, g + 1)); // как рой на сайте: монетку не заучишь
    },
  },
];

const bots = RECIPES.map(({ name, color, body, think, sensors, hidden, ...plan }) => {
  const sizes = layerSizes(rayCount(sensors), hidden);
  const brain = evolveOnTracks({
    ...plan, sizes, sensors, think: thinkVariants[think].think,
    log: (gen, score) => gen % 10 === 0 && console.log(`${name}: поколение ${gen}, фитнес ${Math.round(score)}`),
  });
  return { format: FORMAT, name, color, body, think, sensors, layers: sizes, brain, trainedGenerations: plan.generations };
});

writeFileSync(new URL('./bots.json', import.meta.url), JSON.stringify(bots));

console.log('\nКонтрольные гонки со встречными:');
for (const seed of ['урок-1', 'финал', '42']) {
  const track = random(seed);
  const results = bots.map((b) => `${b.name}: ${resultText(drive(track, { brain: b.brain, think: thinkVariants[b.think].think, sensors: b.sensors }))}`);
  console.log(`  ${seed.padEnd(8)} ${results.join(' | ')}`);
}

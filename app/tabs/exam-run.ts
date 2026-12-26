// «Экзамен», сам расчёт: чемпион проезжает знакомые трассы и незнакомые (по seed) — сразу до конца, без показа.
import { TRAINING_TRACKS, getTrainingTrack } from '../../engine/world/track.ts';
import type { Track } from '../../engine/world/track.ts';
import { Car, carReport, maxTicksFor, SOFT_BUMPS } from '../../engine/world/car.ts';
import type { CarStatus } from '../../engine/world/car.ts';
import { withTraffic } from '../../engine/world/traffic.ts';
import { state, thinkFn } from '../state.ts';
import { seedTrack } from '../tracks.ts';

const UNKNOWN_SEEDS = ['экзамен-1', 'экзамен-2', 'экзамен-3'];
export const KNOWN_COUNT = TRAINING_TRACKS.length;
export const UNKNOWN_COUNT = UNKNOWN_SEEDS.length;

/** Итог на одной трассе. into — во что врезался (у аварий) */
export type ExamResult = {
  title: string; track: Track; known: boolean;
  status: CarStatus; into: 'car' | 'wall' | null; pct: number; ticks: number; bumps: number;
};

/** Как на гонке: всегда с попутными и встречными машинами */
const examTracks = () => [
  ...TRAINING_TRACKS.map(({ id }) => ({ track: withTraffic(getTrainingTrack(id), 'all'), known: true })),
  ...UNKNOWN_SEEDS.map((seed) => ({ track: withTraffic(seedTrack(seed), 'all'), known: false })),
];

/** Машина с текущим мозгом (его формой, сенсорами и вариантом think) */
export const championCar = (track: Track): Car =>
  new Car(track, { brain: state.champion, think: thinkFn(), sensors: state.config.sensors, bumps: SOFT_BUMPS });

/** Проехать все трассы экзамена. Мозг должен быть обучен */
export function runExam(): ExamResult[] {
  let unknown = 0;
  return examTracks().map(({ track, known }) => {
    const car = championCar(track);
    const maxTicks = maxTicksFor(track);
    while (!car.done) car.step(track, maxTicks);
    return {
      title: known ? track.name : `Незнакомая ${++unknown}`,
      track, known, status: car.status, into: car.crashedInto, pct: carReport(car, track).progressPct, ticks: car.ticks, bumps: car.bumps,
    };
  });
}

/** Итог экзамена: что сказать и куда идти дальше (кнопка ведёт на вкладку — провал без дороги дальше это тупик) */
/** kind — какой это случай: 'all' доехал везде, 'none' нигде, 'overfit' только знакомые, 'cars' / 'curb' — чаще машины или бордюр */
export type Verdict = { kind: 'all' | 'none' | 'overfit' | 'cars' | 'curb'; text: string; go: { tab: 'train' | 'profile' | 'race'; label: string } };

/** Что сказать игроку по итогам */
export function verdict(results: readonly ExamResult[]): Verdict {
  const known = results.filter((r) => r.known && r.status === 'finished').length;
  const unknown = results.filter((r) => !r.known && r.status === 'finished').length;
  const failed = results.filter((r) => r.status !== 'finished');
  const intoCars = failed.filter((r) => r.status === 'crashed' && r.into === 'car').length;
  const toTrain = { tab: 'train', label: 'Учить рой' } as const;
  if (!failed.length) return { kind: 'all', text: 'Доехал везде. Можно на гонку. Теперь выжимай скорость через фитнес.', go: { tab: 'race', label: 'На гонку' } };
  if (known + unknown === 0) {
    return { kind: 'none', text: 'Пока не доехал ни разу: среди машин мозг теряется. На «Учится само» выбери трассу «Микс» и машины «Попутные и встречные», поучи 50–100 поколений — мозг лучше прежнего возьмётся сам.', go: toTrain };
  }
  const score = `Знакомые трассы: ${known} из ${KNOWN_COUNT}, незнакомые: ${unknown} из ${UNKNOWN_COUNT}.`;
  if (unknown === 0) {
    return { kind: 'overfit', text: `${score} Похоже на переобучение: мозг выучил трассу, а не умение ездить. На «Учится само» выбери «Микс: разные трассы» — рой будет учиться на новых дорогах.`, go: toTrain };
  }
  // в основном врезается в машины — учить с машинами; в основном бордюр — глаза дальше
  if (intoCars * 2 >= failed.length) {
    return { kind: 'cars', text: `${score} Чаще всего — авария с машиной: поучи рой с «Попутные и встречные». На гонке будет незнакомая трасса.`, go: toTrain };
  }
  return { kind: 'curb', text: `${score} Чаще всего — бордюр: нажми на строку и посмотри, где он теряется. Дай ему глаза дальше — «Профиль» → «Сборка», сенсоры длиннее, — и поучи снова.`, go: { tab: 'profile', label: 'К сборке' } };
}

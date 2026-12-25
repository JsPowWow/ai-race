// Контрольный заезд — честная мерка «стал мозг лучше или хуже».
// Прежний мозг и новый вариант едут один и тот же заезд: те же трассы, тот же трафик, та же серия знаков.
// Мир детерминирован, поэтому разница во времени — только от мозга, а не от везения.
import { Car, maxTicksFor, type CarStatus, type Driver } from '../world/car.ts';
import { lapOf, type Track } from '../world/track.ts';
import { trafficSnapshot } from '../world/rally.ts';

const TICKS_PER_SECOND = 60;

/** Как проехал одну трассу контрольного */
export type ControlLeg = {
  track: string;
  status: CarStatus | 'error';
  /** Время финиша в секундах (не доехал — null) */
  seconds: number | null;
  /** Какую долю трассы проехал, 0…1 */
  progress: number;
  /** На каком круге сошёл (доехал — null) */
  lap: number | null;
};

export type ControlResult = {
  legs: ControlLeg[];
  /** Итог в секундах, чем меньше, тем лучше. Не доехал — штраф, как в финале: любой финиш лучше любого схода */
  score: number;
};

/** Проехать все трассы контрольного. Ошибка в think() не роняет страницу: машина просто сходит */
export function controlRun(tracks: readonly Track[], driver: Driver): ControlResult {
  const legs = tracks.map((track) => drive(track, driver));
  const score = legs.reduce((sum, leg, i) => sum + legScore(leg, tracks[i]), 0);
  return { legs, score };
}

function drive(track: Track, driver: Driver): ControlLeg {
  const car = new Car(track, driver);
  const limit = maxTicksFor(track);
  let failed = false;
  try {
    while (!car.done) car.step(track, limit, trafficSnapshot(track, car.ticks));
  } catch {
    failed = true;
  }
  const progress = Math.min(1, Math.max(0, (car.bestS - track.startS) / (track.finishS - track.startS)));
  const finished = !failed && car.status === 'finished';
  return {
    track: track.name,
    status: failed ? 'error' : car.status,
    seconds: finished ? (car.finishTick ?? car.ticks) / TICKS_PER_SECOND : null,
    progress,
    lap: finished ? null : lapOf(track, car.bestS),
  };
}

const legScore = (leg: ControlLeg, track: Track): number =>
  leg.seconds ?? (maxTicksFor(track) / TICKS_PER_SECOND) * (2 - leg.progress);

/**
 * Сила на одной трассе контрольного, 0…1 — чтобы прогресс можно было нарисовать. Не доехал — половина пройденной
 * доли (до 0,5), доехал — от 0,5 до 1, чем быстрее, тем больше. Любой финиш сильнее любого схода.
 */
export function legPower(leg: Pick<ControlLeg, 'seconds' | 'progress'>, track: Track): number {
  if (leg.seconds === null) return Math.max(0, Math.min(1, leg.progress)) / 2;
  return 0.5 + Math.max(0, 1 - leg.seconds / (maxTicksFor(track) / TICKS_PER_SECOND)) / 2;
}

/** Сила на всём контрольном — средняя по трассам */
export function controlPower(result: { legs: Pick<ControlLeg, 'seconds' | 'progress'>[] }, tracks: readonly Track[]): number {
  return result.legs.reduce((sum, leg, i) => sum + legPower(leg, tracks[i]), 0) / Math.max(1, result.legs.length);
}

/**
 * Сила 0…1 → очки 0…100 с десятыми — ровно то число, что видно на табло «Рост мозга». Вердикт считает по ним же:
 * иначе выходит «87,8 против 87,8 — хуже». Десятая очка — это примерно 0,15 с на одной трассе.
 */
export const powerPoints = (power: number): number => Math.round(power * 1000) / 10;

/** ▲ лучше, ▼ хуже, = так же */
export type Mark = 'better' | 'worse' | 'same';
export type Verdict = { mark: Mark; text: string };

const sec = (s: number): string => `${s.toFixed(1).replace('.', ',')} с`;
const why = (leg: ControlLeg): string =>
  leg.status === 'crashed' ? `разбился на ${leg.lap}-м круге` : leg.status === 'error' ? 'ошибка в think()' : 'не успел доехать';

/**
 * Сравнить вариант с прежним мозгом по силе на табло (очки с десятыми): совпали — «так же».
 * Текст — самое заметное отличие, коротко: «быстрее на 2,1 с», «трасса «Змейка»: разбился на 2-м круге»,
 * «трасса «Змейка»: доехал, а прежний разбивался».
 */
export function verdict(now: ControlResult, before: ControlResult, tracks: readonly Track[]): Verdict {
  const diff = powerPoints(controlPower(now, tracks)) - powerPoints(controlPower(before, tracks));
  if (diff === 0) return { mark: 'same', text: 'сила та же, разница меньше 0,1' };
  const mark: Mark = diff > 0 ? 'better' : 'worse';
  const better = mark === 'better';
  // сначала — трасса, где один доехал, а другой нет: это важнее секунд. Только в сторону вердикта:
  // «хуже — доехал, а прежний разбивался» сбивает с толку
  const i = now.legs.findIndex((leg, k) => (leg.seconds !== null) === better && (before.legs[k]?.seconds !== null) !== better);
  if (i !== -1) {
    const leg = now.legs[i];
    return leg.seconds === null
      ? { mark, text: `трасса «${leg.track}»: ${why(leg)}` }
      : { mark, text: `трасса «${leg.track}»: доехал, а прежний ${before.legs[i].status === 'crashed' ? 'разбивался' : 'не доезжал'}` };
  }
  const faster = before.score - now.score;
  if (now.legs.every((leg) => leg.seconds !== null) && faster !== 0 && (faster > 0) === better) {
    return { mark, text: `${better ? 'быстрее' : 'медленнее'} на ${sec(Math.abs(faster))}` };
  }
  // иначе — трасса, где разница в силе больше всего в сторону вердикта: «в сумме» секунды и проценты
  // разных трасс складывать нечестно (короткая трасса весит в силе больше), а одну трассу видно в таблице
  const gains = now.legs.map((leg, j) => legPower(leg, tracks[j]) - legPower(before.legs[j], tracks[j]));
  const k = gains.indexOf(better ? Math.max(...gains) : Math.min(...gains));
  const [a, b] = [now.legs[k], before.legs[k]];
  if (a.seconds !== null && b.seconds !== null) {
    return { mark, text: `трасса «${a.track}»: ${better ? 'быстрее' : 'медленнее'} на ${sec(Math.abs(b.seconds - a.seconds))}` };
  }
  const far = (leg: ControlLeg) => `${Math.round(leg.progress * 100)}%`;
  return { mark, text: `трасса «${a.track}»: сход на ${far(a)} трассы, а прежний — на ${far(b)}` };
}

/** Итог контрольного одной строкой: «42,3 с», «финиш на 1 трассе из 2» или «проехал 60%» */
export function controlText(result: ControlResult): string {
  if (result.legs.every((leg) => leg.seconds !== null)) return sec(result.legs.reduce((sum, leg) => sum + (leg.seconds ?? 0), 0));
  const done = result.legs.filter((leg) => leg.seconds !== null).length;
  const far = Math.round((result.legs.reduce((sum, leg) => sum + leg.progress, 0) / result.legs.length) * 100);
  return done ? `финиш на ${done} ${done === 1 ? 'трассе' : 'трассах'} из ${result.legs.length}` : `проехал ${far}%`;
}

// Свет машин на асфальте. Фары — светлое пятно впереди: в тёмной теме трасса ночная, и по свету видно, кто куда едет.
// Стоп-сигналы — красный отсвет сзади: тормозишь — горит ярко (и днём), ночью задние фонари чуть тлеют всегда.
// Здесь только где лежит пятно на столе и как ярко; рисуют его оба вида: сверху (car-draw.ts) и из машины (cockpit/scene.ts).
import type { Point } from '../world/track.ts';
import { local } from '../core/tilt.ts';
import { parseColor } from '../core/paint.ts';

/** Как далеко бьёт свет (px от бампера) и насколько расходится к концу: машина 44 px — свет на три корпуса */
export const BEAM = { reach: 120, spread: 1.7 };
/** Отсвет стоп-сигналов: короткий, меньше корпуса; пятно шире, чем свет, — края тают кругом, а не обрываются */
export const TAIL = { reach: 34, spread: 1.5 };
/** Насколько тлеют задние фонари ночью, когда не тормозишь: доля от яркости тормоза */
const TAIL_IDLE = 0.35;

/** Пятно света: трапеция на столе (у бампера уже, вдали шире) и линия «откуда — докуда» для градиента */
export type Beam = { quad: Point[]; from: Point; to: Point };

/** Пятно фар машины длиной length и шириной width; машина смотрит по angle. light — какой свет: фары или стоп-сигналы */
export function beamOf(car: Point & { angle: number }, length: number, width: number, light = BEAM): Beam {
  const nose = length / 2, w = width / 2, { reach, spread } = light;
  return {
    quad: [local(car, nose, -w * 0.7), local(car, nose + reach, -w * spread * 1.6), local(car, nose + reach, w * spread * 1.6), local(car, nose, w * 0.7)],
    from: local(car, nose, 0),
    to: local(car, nose + reach, 0),
  };
}

/** Отсвет стоп-сигналов — то же пятно, только назад от заднего бампера */
export const tailOf = (car: Point & { angle: number }, length: number, width: number): Beam =>
  beamOf({ x: car.x, y: car.y, angle: car.angle + Math.PI }, length, width, TAIL);

/**
 * Как ярко отсвет стоп-сигналов (0 — не рисовать): тормоз — полностью, ночью без тормоза — тлеет.
 * brake — нажат ли тормоз (у машин потока — нет); night — включены ли фары в этой теме
 */
export const tailGlow = (brake: number, night: boolean): number => (brake > 0.5 ? 1 : night ? TAIL_IDLE : 0);

/** Светят ли фары в этой теме: в светлой цвет света прозрачный — днём их не видно */
export const lightsOn = (color: string): boolean => (parseColor(color)?.[3] ?? 0) > 0.01;

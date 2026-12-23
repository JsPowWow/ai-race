// Фары: светлое пятно на асфальте перед машиной — в тёмной теме трасса ночная, и по свету видно, кто куда едет.
// Здесь только где лежит пятно на столе; рисуют его оба вида: сверху (car-draw.ts) и из машины (cockpit/scene.ts).
import type { Point } from '../world/track.ts';
import { local } from '../core/tilt.ts';
import { parseColor } from '../core/paint.ts';

/** Как далеко бьёт свет (px от бампера) и насколько расходится к концу: машина 44 px — свет на три корпуса */
export const BEAM = { reach: 120, spread: 1.7 };

/** Пятно света: трапеция на столе (у бампера уже, вдали шире) и линия «откуда — докуда» для градиента */
export type Beam = { quad: Point[]; from: Point; to: Point };

/** Пятно фар машины длиной length и шириной width; машина смотрит по angle */
export function beamOf(car: Point & { angle: number }, length: number, width: number): Beam {
  const nose = length / 2, w = width / 2;
  return {
    quad: [local(car, nose, -w * 0.7), local(car, nose + BEAM.reach, -w * BEAM.spread * 1.6), local(car, nose + BEAM.reach, w * BEAM.spread * 1.6), local(car, nose, w * 0.7)],
    from: local(car, nose, 0),
    to: local(car, nose + BEAM.reach, 0),
  };
}

/** Светят ли фары в этой теме: в светлой цвет света прозрачный — днём их не видно */
export const lightsOn = (color: string): boolean => (parseColor(color)?.[3] ?? 0) > 0.01;

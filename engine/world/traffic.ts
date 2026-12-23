// Трафик: машины, которые едут по своим полосам с постоянной скоростью.
// Положение каждой зависит только от тика, поэтому у всех участников гонки поток одинаковый.
import { mulberry32, hashString } from '../core/utils.ts';
import { pointAt, type Track, type RoadPoint } from './track.ts';
import { CAR } from './car.ts';

/** Уровень трафика */
export type TrafficLevel = 'none' | 'same' | 'all';
/**
 * Кто едет в потоке. Размер — настоящий: длинный автобус дольше обгонять, его видят сенсоры и чувствуют бока.
 * Ширина у всех меньше полосы с запасом: даже автобус на крутом повороте не вылезает на соседнюю.
 * Как выглядят — engine/draw/bodies.ts.
 */
export const VEHICLES = {
  car: { length: 44, width: 24 }, // как CAR: car.ts и traffic.ts берут друг у друга, поэтому числом (проверяет vehicles.test)
  minivan: { length: 50, width: 25 },
  van: { length: 58, width: 25 },
  truck: { length: 68, width: 26 },
  bus: { length: 96, width: 27 },
} as const;
export type VehicleKind = keyof typeof VEHICLES;
/** Сколько каких в потоке (из 20): легковых больше всех */
const MIX: [VehicleKind, number][] = [['car', 9], ['minivan', 3], ['van', 3], ['truck', 3], ['bus', 2]];
/** Машина трафика в расписании: где стоит на старте (s0), полоса, скорость (минус — встречная) и кто это */
type TrafficCar = { s0: number; lane: number; v: number; kind: VehicleKind };
/** Расписание трафика трассы */
export type Traffic = { level: TrafficLevel; cars: TrafficCar[] };
/** Машина трафика на тике: номер в потоке, кто это, где она, куда смотрит, скорость и углы корпуса (x0, y0, x1, y1, …) */
export type TrafficSpot = { id: number; kind: VehicleKind; x: number; y: number; angle: number; speed: number; oncoming: boolean; poly: number[] };

export const TRAFFIC_LEVELS: { id: TrafficLevel; title: string }[] = [
  { id: 'none', title: 'Без машин' },
  { id: 'same', title: 'Попутные' },
  { id: 'all', title: 'Попутные и встречные' },
];

// Полоса 0 (левая) — встречная, остальные — попутные: чем правее, тем медленнее.
const ONCOMING_SPEED = -1.6;
const SAME_SPEEDS = [2.3, 1.5, 1.1];
// Промежуток между машинами одной полосы, px. На кольце одних и тех же обгоняешь каждый круг — поэтому редко
const GAP = { min: 800, spread: 700 };

/** Расписание трафика для трассы-кольца: машины стоят по кругу и едут круг за кругом. level: 'none' | 'same' | 'all' */
export function makeTraffic(track: Track, level: TrafficLevel | null | undefined): Traffic | null {
  if (!level || level === 'none') return null;
  const rng = mulberry32(hashString(`${track.id}|${level}`));
  const cars: TrafficCar[] = [];
  const lanes = track.lanes, end = track.startS + track.lap;
  for (let lane = 1; lane < lanes; lane++) {
    const v = SAME_SPEEDS[(lane - 1) % SAME_SPEEDS.length];
    // впереди старта — с запасом, позади — тоже: машины трафика не должны стоять на стартовой черте
    for (let s = track.startS + 320 + rng() * 300; s < end - 250; s += GAP.min + rng() * GAP.spread) cars.push({ s0: s, lane, v, kind: 'car' });
  }
  if (level === 'all' && lanes > 1) {
    for (let s = track.startS + 520 + rng() * 300; s < end - 150; s += GAP.min + rng() * GAP.spread) cars.push({ s0: s, lane: 0, v: ONCOMING_SPEED, kind: 'car' });
  }
  // кто есть кто — своим генератором: места и скорости остаются те же, что и без автобусов
  const pick = mulberry32(hashString(`${track.id}|${level}|kinds`));
  for (const c of cars) c.kind = kindAt(pick());
  return { level, cars };
}

/** Где машины трафика на тике tick: { id, kind, x, y, angle, speed, oncoming, poly } */
export function trafficAt(track: Track, traffic: Traffic | null | undefined, tick: number): TrafficSpot[] | null {
  if (!traffic) return null;
  const out: TrafficSpot[] = [];
  const lanes = track.lanes, w = track.width;
  for (let id = 0; id < traffic.cars.length; id++) {
    const c = traffic.cars[id];
    const off = -w / 2 + (w * (c.lane + 0.5)) / lanes;
    const p = lanePoint(track, c.s0 + c.v * tick, off);
    const nx = -Math.sin(p.angle), ny = Math.cos(p.angle);
    const x = p.x + nx * off, y = p.y + ny * off;
    const angle = c.v < 0 ? p.angle + Math.PI : p.angle;
    out.push({ id, kind: c.kind, x, y, angle, speed: Math.abs(c.v), oncoming: c.v < 0, poly: rectPoly(x, y, angle, VEHICLES[c.kind]) });
  }
  return out;
}

/**
 * Точка на центральной линии, вдоль которой едет машина трафика в полосе со сдвигом off.
 * На острове поток расходится, как вода: полоса со стороны второго пути уходит на него, остальные — по кольцу.
 */
function lanePoint(track: Track, s: number, off: number): RoadPoint {
  const at = ((s % track.lap) + track.lap) % track.lap;
  for (const isl of track.islands) {
    if (at < isl.forkS || at > isl.mergeS || Math.sign(off) !== -isl.side) continue;
    const road = track.roads[isl.road];
    return pointAt(road, ((at - isl.forkS) / (isl.mergeS - isl.forkS)) * road.total);
  }
  return pointAt(track, s);
}

/** Вид машины по числу от 0 до 1 — по долям MIX */
function kindAt(r: number): VehicleKind {
  const total = MIX.reduce((n, [, w]) => n + w, 0);
  let left = r * total;
  for (const [kind, w] of MIX) if ((left -= w) < 0) return kind;
  return 'car';
}

/** Углы прямоугольника машины размера size с серединой (x, y), повёрнутой на angle */
export function rectPoly(x: number, y: number, angle: number, size: { length: number; width: number } = CAR): number[] {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const hl = size.length / 2, hw = size.width / 2;
  return [
    x + cos * hl - sin * hw, y + sin * hl + cos * hw,
    x + cos * hl + sin * hw, y + sin * hl - cos * hw,
    x - cos * hl + sin * hw, y - sin * hl - cos * hw,
    x - cos * hl - sin * hw, y - sin * hl + cos * hw,
  ];
}

const cache = new Map<string, Track>();
/** Та же трасса, но с трафиком нужного уровня */
export function withTraffic(track: Track, level: TrafficLevel | null | undefined): Track {
  if (!level || level === 'none') return track;
  const key = `${track.id}|${level}`;
  let t = cache.get(key);
  if (!t) {
    t = { ...track, trafficLevel: level, traffic: makeTraffic(track, level) };
    cache.set(key, t);
  }
  return t;
}

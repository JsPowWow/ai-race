// Кузова: одна выкройка на оба вида — сверху (car-draw.ts) и из машины (cockpit/).
// Размер машины задаёт мир (своя — CAR, поток — VEHICLES), здесь — только облик: где кабина, какой высоты крыша, что сзади.
// Вдоль машины — доли длины от середины (−0.5 — зад, 0.5 — нос), поперёк — доли ширины от середины, высоты — в px.
import { CAR, type BodyKind } from '../world/car.ts';
import type { TrafficSpot, VehicleKind } from '../world/traffic.ts';

/** Кабина: низ стёкол на корпусе и крыша поменьше — так лобовое и заднее стекло наклонены */
export type Cabin = {
  back: number; front: number; width: number;
  roofBack: number; roofFront: number; roofWidth: number;
  /** высота крыши, px */
  roof: number;
  /** где стёкла: всюду (по умолчанию), только лобовое (фургон), лобовое и бока, а зад — железо (автобус) */
  glass?: 'front' | 'sides';
  /** окон по бокам — между ними простенки (автобус) */
  windows?: number;
};

/** Стекло ли грань кабины: 0 — лобовое, 1 и 3 — бока, 2 — зад */
export const isGlass = (cabin: Cabin, side: number): boolean =>
  side === 0 || !cabin.glass || (cabin.glass === 'sides' && side !== 2);

export type Body = {
  /** верх корпуса, px; нос ниже на nose, скат капота начинается с hood */
  deck: number; nose: number; hood: number;
  cabin: Cabin;
  /** пикап: открытый кузов от зада до этой доли */
  bed?: number;
  /** грузовичок: будка от back до front, верх — top px; светлая, как у настоящих */
  box?: { back: number; front: number; top: number };
  /** спорткар: антикрыло над задом */
  wing?: boolean;
};

const SEDAN: Body = {
  deck: 11.2, nose: 4.8, hood: 0.3,
  cabin: { back: -0.31, front: 0.17, width: 0.36, roofBack: -0.21, roofFront: 0.03, roofWidth: 0.29, roof: 17.5 },
};

/** Кузова своей машины: размер у всех один (CAR), поэтому выбор облика ничего не меняет в заезде */
export const BODY_PLANS: Record<BodyKind, Body> = {
  sedan: SEDAN,
  sport: {
    deck: 9.6, nose: 4.6, hood: 0.12, wing: true,
    cabin: { back: -0.24, front: 0.12, width: 0.36, roofBack: -0.13, roofFront: 0, roofWidth: 0.28, roof: 14.8 },
  },
  hatch: {
    deck: 11.4, nose: 4.4, hood: 0.28,
    cabin: { back: -0.45, front: 0.16, width: 0.37, roofBack: -0.41, roofFront: 0.02, roofWidth: 0.31, roof: 18.6 },
  },
  pickup: {
    deck: 12.4, nose: 3.4, hood: 0.32, bed: -0.1,
    cabin: { back: -0.09, front: 0.2, width: 0.38, roofBack: -0.07, roofFront: 0.1, roofWidth: 0.33, roof: 20.5 },
  },
  minivan: {
    deck: 12, nose: 4.6, hood: 0.36,
    cabin: { back: -0.46, front: 0.3, width: 0.39, roofBack: -0.45, roofFront: 0.1, roofWidth: 0.35, roof: 21.5 },
  },
};

/** Кузова потока, которых у игрока нет: они длиннее, и размер им задаёт VEHICLES */
const BIG: Record<Exclude<VehicleKind, 'car'>, Body> = {
  minivan: BODY_PLANS.minivan,
  van: {
    deck: 12.4, nose: 4, hood: 0.4,
    cabin: { back: -0.48, front: 0.32, width: 0.42, roofBack: -0.48, roofFront: 0.16, roofWidth: 0.4, roof: 24, glass: 'front' },
  },
  truck: {
    deck: 11.6, nose: 3, hood: 0.43, box: { back: -0.49, front: 0.12, top: 28 },
    cabin: { back: 0.15, front: 0.37, width: 0.4, roofBack: 0.15, roofFront: 0.3, roofWidth: 0.37, roof: 23 },
  },
  bus: {
    deck: 10, nose: 1.4, hood: 0.48,
    cabin: { back: -0.49, front: 0.48, width: 0.45, roofBack: -0.49, roofFront: 0.46, roofWidth: 0.43, roof: 27, glass: 'sides', windows: 6 },
  },
};

/** Легковые потока — каждая своего кузова: по номеру в потоке, а не по случаю, чтобы машина не меняла облик от кадра к кадру */
const CARS: Body[] = [SEDAN, BODY_PLANS.hatch, SEDAN, BODY_PLANS.pickup, BODY_PLANS.sport, BODY_PLANS.hatch];

/** Кузов своей машины (неизвестный — седан: старые файлы без кузова) */
export const bodyOf = (kind: BodyKind | null | undefined): Body => (kind && BODY_PLANS[kind]) || SEDAN;

/** Кузов машины потока */
export const trafficBody = (o: Pick<TrafficSpot, 'id' | 'kind'>): Body => (o.kind === 'car' ? CARS[o.id % CARS.length] : BIG[o.kind]);

/** Сколько от середины до осей колёс: свесы у всех как у своей машины — у автобуса длинная база */
export const axleOf = (length: number): number => length / 2 - CAR.length * 0.2;

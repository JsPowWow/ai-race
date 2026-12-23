// Следы шин в заносе и искры при аварии — «сок» ручной езды. Только картинка: заезд от них не меняется.
// Память — у рисунка (WeakMap по машине), а время — в тиках машины: пауза следы не стирает, новый заезд — стирает.
// Рисуют оба вида: сверху (car-draw.ts) и из машины (cockpit/scene.ts) — здесь только где что лежит.
import type { Point } from '../world/track.ts';
import { CAR } from '../world/car.ts';
import { local } from '../core/tilt.ts';
import { mulberry32 } from '../core/utils.ts';

/** Машина, за которой тянутся следы: где она, куда смотрит, руль, газ-тормоз, тик заезда */
export type MarkCar = Point & {
  angle: number; speed?: number; steer?: number; ticks?: number; status?: string;
  controls?: { brake: number };
};
/** Пара следов от задних колёс на тике tick */
export type Tread = { l: Point; r: Point; tick: number };
/** Искра: откуда вылетела, скорость по столу и вверх, сколько живёт (тиков) */
export type Spark = { x: number; y: number; vx: number; vy: number; vz: number; life: number };

/** Сколько тиков след виден: за 4 секунды тает */
export const TREAD_LIFE = 240;
/** Сколько тиков летят искры */
export const SPARK_LIFE = 45;

/** Память машины: следы, тик, искры и сколько кадров прошло с удара (после аварии тики стоят, а искры летят) */
export type Memory = { treads: (Tread | null)[]; tick: number; sparks: Spark[]; sparkAge: number };
const memory = new WeakMap<object, Memory>();

/** Задние колёса: где они на столе сейчас */
function rearWheels(car: MarkCar): { l: Point; r: Point } {
  const back = -CAR.length * 0.3, side = CAR.width * 0.38;
  return { l: local(car, back, -side), r: local(car, back, side) };
}

/** Визжат ли шины: руль почти до упора на скорости или резкий тормоз на ходу */
const squeals = (car: MarkCar): boolean => {
  const fast = car.speed ?? 0;
  return (Math.abs(car.steer ?? 0) > 0.6 && fast > 2.6) || ((car.controls?.brake ?? 0) > 0.5 && fast > 2.2);
};

/** Искры от удара: летят вперёд и в стороны, разлёт одинаковый у одного и того же удара */
function burst(car: MarkCar): Spark[] {
  const rnd = mulberry32(Math.round(car.x * 31 + car.y * 17));
  const nose = local(car, CAR.length / 2, 0);
  const hit = Math.max(1.5, car.speed ?? 3);
  return Array.from({ length: 22 }, () => {
    const a = car.angle + Math.PI + (rnd() - 0.5) * 2.6; // отскакивают назад-вбок от препятствия
    const v = (0.6 + rnd()) * hit * 1.1;
    return { x: nose.x, y: nose.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: 1 + rnd() * 2.5, life: SPARK_LIFE * (0.5 + rnd() * 0.5) };
  });
}

/**
 * Обновить память машины по её тику и вернуть, что рисовать. Зови раз в кадр:
 * пока тик тот же, следы не меняются; тик назад — это новый заезд, следы стираются
 */
export function marksOf(car: MarkCar & object): Memory {
  let m = memory.get(car);
  const tick = car.ticks ?? 0;
  if (!m || tick < m.tick) {
    m = { treads: [], tick: -1, sparks: [], sparkAge: -1 };
    memory.set(car, m);
  }
  if (car.status === 'crashed') { // разбитая стоит: тики не идут, искры считают кадры
    if (m.sparkAge < 0) m.sparks = burst(car);
    m.sparkAge++;
    return m;
  }
  if (tick === m.tick) return m; // этот тик уже записан
  m.tick = tick;
  const last = m.treads.at(-1);
  const now = squeals(car) ? { ...rearWheels(car), tick } : null;
  if (now || last) m.treads.push(now); // пустые подряд не копим: одна пустая — разрыв следа
  while (m.treads.length && (m.treads[0] === null || tick - (m.treads[0] as Tread).tick > TREAD_LIFE)) m.treads.shift();
  return m;
}

/** Где искра через age тиков после удара: летит, падает на стол и гаснет. null — погасла */
export function sparkAt(s: Spark, age: number): (Point & { z: number; tail: Point & { z: number }; fade: number }) | null {
  if (age > s.life) return null;
  const drag = (t: number): number => (1 - 0.94 ** t) / 0.06; // тормозится о воздух
  const at = (t: number): Point & { z: number } => ({
    x: s.x + s.vx * drag(t), y: s.y + s.vy * drag(t), z: Math.max(0, 4 + s.vz * t - 0.12 * t * t),
  });
  return { ...at(age), tail: at(Math.max(0, age - 2.5)), fade: 1 - age / s.life };
}

/** Точка стола → холст: где она и сколько px холста в одном px стола там (вдали — меньше). null — не видно */
export type ToCanvas = (x: number, y: number, z: number) => (Point & { k: number }) | null;
const TREAD_W = 2.6, SPARK_W = 1.8;

/** Следы шин: четыре ступени прозрачности — четыре заливки на кадр, а не сотня */
export function paintTreads(ctx: CanvasRenderingContext2D, m: Memory, to: ToCanvas, color: string): void {
  if (m.treads.length < 2) return;
  ctx.save();
  ctx.fillStyle = color;
  const hw = TREAD_W / 2;
  for (let level = 0; level < 4; level++) {
    ctx.globalAlpha = 0.6 * ((level + 1) / 4);
    // след — полоска на асфальте: четыре угла по отдельности, так из машины ближний конец шире дальнего, как и должно быть
    const path = new Path2D();
    for (let i = 1; i < m.treads.length; i++) {
      const a = m.treads[i - 1], b = m.treads[i];
      if (!a || !b || Math.min(3, Math.floor((1 - (m.tick - b.tick) / TREAD_LIFE) * 4)) !== level) continue;
      for (const side of ['l', 'r'] as const) {
        const p = a[side], q = b[side], len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const nx = (-(q.y - p.y) / len) * hw, ny = ((q.x - p.x) / len) * hw;
        const c = [to(p.x + nx, p.y + ny, 0.05), to(q.x + nx, q.y + ny, 0.05), to(q.x - nx, q.y - ny, 0.05), to(p.x - nx, p.y - ny, 0.05)];
        if (c.some((x) => !x)) continue;
        path.moveTo(c[0]!.x, c[0]!.y);
        for (let k = 1; k < 4; k++) path.lineTo(c[k]!.x, c[k]!.y);
        path.closePath();
      }
    }
    ctx.fill(path);
  }
  ctx.restore();
}

/** Искры удара: короткие раскалённые чёрточки — летят, падают и гаснут */
export function paintSparks(ctx: CanvasRenderingContext2D, m: Memory, to: ToCanvas, color: string): void {
  if (m.sparkAge < 0 || m.sparkAge > SPARK_LIFE) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  for (const s of m.sparks) {
    const at = sparkAt(s, m.sparkAge);
    if (!at) continue;
    const p = to(at.x, at.y, at.z), q = to(at.tail.x, at.tail.y, at.tail.z);
    if (!p || !q) continue;
    ctx.globalAlpha = at.fade;
    ctx.lineWidth = SPARK_W * p.k;
    ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y); ctx.stroke();
  }
  ctx.restore();
}

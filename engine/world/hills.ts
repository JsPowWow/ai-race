// Горки: дорога то поднимается на насыпь, то спускается к столу — как у игрушечной трассы на подставках.
// Высота задана только вдоль кольца (по s): поперёк дорога ровная, по бокам насыпи — откос до стола.
// На подъёме машину тянет назад, на спуске — разгоняет (Car.step). Всё — функция места: детерминизм не страдает.
// У обычных трасс горок нет (track.hills пусто) — на них ничего не меняется: ни боты, ни финал.
import { clamp, lerp } from '../core/utils.ts';
import type { Track } from './track.ts';

/** Горка: где вершина (доля круга от 0 до 1), длина от подножия до подножия (px) и высота (px; машина — 44 в длину) */
export type Hill = [at: number, length: number, height: number];

/** Насыпь: дорога и бордюры на высоте, дальше откос — на каждый px высоты столько px вбок (и ещё FOOT) */
export const BANK = { slope: 2, foot: 16, kerb: 10 };
/** Как сильно уклон тянет машину: на самом крутом (1 к 3) — почти как газ, поэтому в горку на газу скорость тает */
export const HILL_PULL = 0.25;
/**
 * Низкая передача: медленно в горку мотор тянет сильнее, и подъём отнимает только эту долю (на полной скорости — весь).
 * Так на самой крутой горке (уклон ≈ 0,3) машина на газу хоть ползком, да въедет, а не заглохнет посреди подъёма
 */
export const LOW_GEAR = 0.4;
/** Насколько горка тянет машину назад (в горку — больше нуля) на скорости speed: hill — уклон по ходу машины */
export const climbPull = (hill: number, speed: number, maxSpeed: number): number =>
  hill > 0 ? HILL_PULL * hill * (LOW_GEAR + (1 - LOW_GEAR) * clamp(speed / maxSpeed, 0, 1)) : HILL_PULL * hill;
/** Разогнаться с горки можно быстрее максимума — на столько раз; газ сверх максимума не тянет */
export const OVERSPEED = 1.25;
/**
 * Вершина на скорости: дорога уходит вниз быстрее, чем машину прижимает к ней, — машина «легчает» и почти взлетает.
 * LIGHT — с какого «подброса» (скорость² × изгиб) это начинается и где машина уже в воздухе; руль тогда слушается на SLIP хуже
 */
export const AIR = { light: 0.06, slip: 0.5, lift: 6 }; // lift — на сколько px машина на рисунке приподнимается над тенью

/** Высота кольца в каждой точке центральной линии: горки — «шапочки» косинуса, на стыках складываются */
export function heightsOf(center: number, cum: Float64Array, lap: number, hills: readonly Hill[]): Float32Array {
  const h = new Float32Array(center);
  for (let i = 0; i < center; i++) {
    for (const [at, length, height] of hills) {
      let d = Math.abs(cum[i] - at * lap);
      d = Math.min(d, lap - d); // кольцо: горка у черты старта видна с обеих сторон
      if (d < length / 2) h[i] += (height * (1 + Math.cos((2 * Math.PI * d) / length))) / 2;
    }
  }
  return h;
}

/** Высота дороги на расстоянии s от старта (круг за кругом). Без горок — 0 */
export function heightAt(track: Track, s: number): number {
  const h = track.hills;
  if (!h) return 0;
  const { cum, lap } = track;
  s = ((s % lap) + lap) % lap;
  let lo = 0, hi = cum.length - 2;
  while (lo < hi) { // бинарный поиск отрезка, где лежит s
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid; else hi = mid - 1;
  }
  const t = clamp((s - cum[lo]) / (cum[lo + 1] - cum[lo] || 1), 0, 1);
  return lerp(h[lo], h[lo + 1] ?? h[0], t);
}

/** Уклон дороги в s: на сколько px вверх на 1 px вперёд (на подъёме — больше нуля) */
export const slopeAt = (track: Track, s: number): number => (heightAt(track, s + 7) - heightAt(track, s - 7)) / 14;

/** Изгиб дороги вверх-вниз в s: на вершине меньше нуля, в ложбине больше */
export const bendAt = (track: Track, s: number): number =>
  (heightAt(track, s + 10) - 2 * heightAt(track, s) + heightAt(track, s - 10)) / 100;

/** Насколько машина в воздухе на скорости speed в s: 0 — прижата к дороге, 1 — колёса почти не держат */
export const airAt = (track: Track, s: number, speed: number): number =>
  track.hills ? clamp((speed * speed * -bendAt(track, s) - AIR.light) / AIR.light, 0, 1) : 0;

/** Где кончается ровный верх насыпи (px от середины дороги): дорога и бордюры */
const topHalf = (track: Track): number => track.width / 2 + BANK.kerb;
/** Ширина откоса при высоте h */
export const footOf = (h: number): number => h * BANK.slope + BANK.foot * Math.min(1, h / 8); // низкая насыпь сходит на нет

// ── высота стола в любой точке: на дороге — дорога, рядом — откос, дальше — стол ──

const CELL = 64;
const MARGIN = CELL; // запас сетки: onBank ищет насыпь и на таком расстоянии от точки
type Index = { minX: number; minY: number; cols: number; rows: number; cells: number[][] };
const indexes = new WeakMap<Track, Index>();

/** Сетка: в каждой ячейке — отрезки кольца, чья насыпь до неё дотягивается. Один раз на трассу */
function indexOf(track: Track): Index {
  let index = indexes.get(track);
  if (index) return index;
  const { center } = track, h = track.hills ?? new Float32Array(center.length);
  let top = 0;
  for (const v of h) top = Math.max(top, v);
  const reach = topHalf(track) + footOf(top) + MARGIN;
  const { minX, minY, maxX, maxY } = track.bbox;
  const x0 = minX - reach, y0 = minY - reach;
  const cols = Math.ceil((maxX - minX + 2 * reach) / CELL) + 1, rows = Math.ceil((maxY - minY + 2 * reach) / CELL) + 1;
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  for (let i = 0; i < center.length - 1; i++) {
    if (Math.max(h[i], h[i + 1]) <= 0.01) continue; // на столе — откоса нет
    const a = center[i], b = center[i + 1], r = topHalf(track) + footOf(Math.max(h[i], h[i + 1])) + MARGIN;
    const c0 = Math.floor((Math.min(a.x, b.x) - r - x0) / CELL), c1 = Math.floor((Math.max(a.x, b.x) + r - x0) / CELL);
    const r0 = Math.floor((Math.min(a.y, b.y) - r - y0) / CELL), r1 = Math.floor((Math.max(a.y, b.y) + r - y0) / CELL);
    for (let row = Math.max(0, r0); row <= Math.min(rows - 1, r1); row++) {
      for (let col = Math.max(0, c0); col <= Math.min(cols - 1, c1); col++) cells[row * cols + col].push(i);
    }
  }
  index = { minX: x0, minY: y0, cols, rows, cells };
  indexes.set(track, index);
  return index;
}

/** Ближайший к точке отрезок кольца на горке: расстояние до середины дороги и высота дороги там. Не на горке — null */
function nearest(track: Track, h: Float32Array, x: number, y: number): { d: number; height: number } | null {
  const index = indexOf(track);
  const col = Math.floor((x - index.minX) / CELL), row = Math.floor((y - index.minY) / CELL);
  if (col < 0 || row < 0 || col >= index.cols || row >= index.rows) return null;
  let d = Infinity, height = 0;
  for (const i of index.cells[row * index.cols + col]) {
    const a = track.center[i], b = track.center[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const far = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
    if (far < d) { d = far; height = lerp(h[i], h[i + 1], t); }
  }
  return d === Infinity ? null : { d, height };
}

/** Высота стола в точке по ближайшему отрезку горки: на дороге — дорога, на откосе — плавно вниз, дальше — 0 */
function exactGround(track: Track, h: Float32Array, x: number, y: number): number {
  const near = nearest(track, h, x, y);
  if (!near) return 0;
  const off = near.d - topHalf(track);
  if (off <= 0) return near.height;
  const k = off / footOf(near.height);
  return k >= 1 ? 0 : near.height * (1 - k * k * (3 - 2 * k)); // откос: сверху и снизу пологий, посередине круче
}

/** Шаг сетки высот, px: внутри клетки высоту доводим между узлами — глазу хватает, а вид из машины спрашивает тысячи точек за кадр */
const STEP = 8, SIDE = CELL / STEP + 1;
const rasters = new WeakMap<Track, (Float32Array | null)[]>();

/**
 * Высота стола в точке (x, y): на дороге и бордюрах — высота дороги, на откосе насыпи — плавно вниз, дальше — 0.
 * По ней поднимается всё, что стоит в этой точке: асфальт, разметка, машины, деревья у подножия.
 * Только для рисунка: узлы сетки ячейки считаются при первом вопросе к ней
 */
export function groundAt(track: Track, x: number, y: number): number {
  const h = track.hills;
  if (!h) return 0;
  const index = indexOf(track);
  const gx = (x - index.minX) / CELL, gy = (y - index.minY) / CELL;
  const col = Math.floor(gx), row = Math.floor(gy);
  if (col < 0 || row < 0 || col >= index.cols || row >= index.rows) return 0;
  const cell = row * index.cols + col;
  if (!index.cells[cell].length) return 0; // рядом горок нет — стол
  let list = rasters.get(track);
  if (!list) rasters.set(track, (list = new Array(index.cells.length).fill(null)));
  let grid = list[cell];
  if (!grid) {
    grid = list[cell] = new Float32Array(SIDE * SIDE);
    const x0 = index.minX + col * CELL, y0 = index.minY + row * CELL;
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) grid[j * SIDE + i] = exactGround(track, h, x0 + i * STEP, y0 + j * STEP);
  }
  const fx = (gx - col) * (SIDE - 1), fy = (gy - row) * (SIDE - 1);
  const i = Math.min(SIDE - 2, Math.floor(fx)), j = Math.min(SIDE - 2, Math.floor(fy)), tx = fx - i, ty = fy - j;
  const at = j * SIDE + i;
  return lerp(lerp(grid[at], grid[at + 1], tx), lerp(grid[at + SIDE], grid[at + SIDE + 1], tx), ty);
}

/** Задевает ли круг радиусом r (r ≤ 64) насыпь: дом, дерево и щит на откос не ставим */
export function onBank(track: Track, x: number, y: number, r: number): boolean {
  const h = track.hills;
  const near = h && nearest(track, h, x, y);
  return !!near && near.height > 0.01 && near.d - topHalf(track) - footOf(near.height) < r;
}

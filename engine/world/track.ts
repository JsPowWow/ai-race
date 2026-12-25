// Трассы: кольцо дороги, бордюры, прогресс по кругам, развилки-острова, генерация по seed.
import { hashString, clamp, segmentT, mulberry32 } from '../core/utils.ts';
import { drawRing, randomRing, SIGN_GAP, ZONE, type Point, type Side, type Command, type Ring } from './turtle.ts';
import type { Traffic, TrafficLevel, TrafficSpot } from './traffic.ts';
import { heightsOf, footOf, BANK, type Hill } from './hills.ts';

export type { Point, Side, Command } from './turtle.ts';

/** Дорога: центральная линия (center) с длиной от начала до каждой точки (cum), края и разметка полос */
export type Road = {
  center: Point[]; cum: Float64Array; total: number;
  left: Point[]; right: Point[]; dividers: Point[][];
  closed: boolean;
};
/** Второй путь острова: отходит от кольца у отрезка fromIdx (fromS px) и возвращается у toIdx (toS px) */
export type Branch = Road & { fromIdx: number; fromS: number; toIdx: number; toS: number };
/** Точка на центральной линии: где, куда смотрит дорога и номер отрезка */
export type RoadPoint = Point & { angle: number; idx: number };
/**
 * Остров: road — номер второго пути в track.roads, side — куда от развилки уходит само кольцо,
 * zone — где медленная зона (s на круге), sign — знак перед развилкой, seed и phase — монетка судей
 */
export type Island = {
  road: number; side: Side; forkS: number; mergeS: number;
  zone: [number, number]; sign: RoadPoint & { s: number };
  seed: number; phase: number;
};
/** Сетка для быстрой проверки бордюров: в каждой ячейке — номера отрезков, которые её задевают */
type Grid = { minX: number; minY: number; cols: number; rows: number; cells: number[][]; stamp: Uint32Array; tick: number };

/** Трасса-кольцо: само кольцо (поля Road), все дороги (кольцо — первая), бордюры, острова и где старт и финиш */
export type Track = Road & {
  id: string; name: string; width: number; lanes: number;
  roads: [Road, ...Branch[]];
  walls: Point[][]; segs: Float64Array; islands: Island[]; grid: Grid;
  lap: number; laps: number; startS: number; finishS: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  /** Трафик и его уровень — у трассы из withTraffic (traffic.ts) */
  traffic?: Traffic | null; trafficLevel?: TrafficLevel;
  /** Трафик по тикам, посчитанный один раз на всех участников финала (trafficSnapshot в rally.ts) */
  timeline?: (TrafficSpot[] | null)[];
  /** Горки (hills.ts): высота кольца в каждой точке центральной линии. Нет — трасса плоская */
  hills?: Float32Array;
};

/** Второй путь острова номер k (k ≥ 1) в track.roads */
const branchAt = (track: Track, k: number): Branch => track.roads[k] as Branch; // roads[0] — само кольцо, дальше — только вторые пути

export const LANES = 3;          // сколько полос
export const LANE_WIDTH = 64;    // ширина полосы, px: машина — 24 px, автобус — 27, обгонять есть где
export const TRACK_WIDTH = LANES * LANE_WIDTH;
export const LAPS = 3;           // сколько кругов в заезде
const SPACING = 14;          // шаг между точками центральной линии, px
const START_S = -30;         // машина стоит чуть позади стартовой черты (черта — в начале кольца, s = 0)
const CELL = 64;             // размер ячейки сетки для быстрых проверок

function resample(poly: Point[], spacing: number): Point[] {
  const out = [{ ...poly[0] }];
  let prev = poly[0];
  let carry = 0;
  for (let i = 1; i < poly.length; i++) {
    const cur = poly[i];
    let seg = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    while (carry + seg >= spacing && seg > 0) {
      const t = (spacing - carry) / seg;
      const np = { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t };
      out.push(np);
      prev = np;
      seg = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      carry = 0;
    }
    carry += seg;
    prev = cur;
  }
  if (carry > spacing * 0.4) out.push({ ...poly[poly.length - 1] });
  return out;
}

/** Замкнуть кольцо: последняя точка — ровно первая, без коротенького хвостика перед ней */
function closeUp(points: Point[]): Point[] {
  const first = points[0];
  const last = (): Point => points[points.length - 1];
  while (points.length > 2 && Math.hypot(last().x - first.x, last().y - first.y) < SPACING * 0.6) points.pop();
  points.push({ ...first });
  return points;
}

function buildGrid(segs: Float64Array): Grid {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < segs.length; i += 4) {
    minX = Math.min(minX, segs[i], segs[i + 2]); maxX = Math.max(maxX, segs[i], segs[i + 2]);
    minY = Math.min(minY, segs[i + 1], segs[i + 3]); maxY = Math.max(maxY, segs[i + 1], segs[i + 3]);
  }
  minX -= CELL; minY -= CELL;
  const cols = Math.ceil((maxX - minX) / CELL) + 2;
  const rows = Math.ceil((maxY - minY) / CELL) + 2;
  const cells = Array.from({ length: cols * rows }, (): number[] => []);
  for (let s = 0; s < segs.length / 4; s++) {
    const o = s * 4;
    const c0 = Math.floor((Math.min(segs[o], segs[o + 2]) - minX) / CELL);
    const c1 = Math.floor((Math.max(segs[o], segs[o + 2]) - minX) / CELL);
    const r0 = Math.floor((Math.min(segs[o + 1], segs[o + 3]) - minY) / CELL);
    const r1 = Math.floor((Math.max(segs[o + 1], segs[o + 3]) - minY) / CELL);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells[r * cols + c].push(s);
  }
  return { minX, minY, cols, rows, cells, stamp: new Uint32Array(segs.length / 4), tick: 1 };
}

/**
 * Одна дорога из центральной линии: длина вдоль неё, края, разметка полос.
 * closed — кольцо: последняя точка совпадает с первой, а соседи первой точки — вторая и предпоследняя.
 */
function makeRoad(center: Point[], width: number, lanes: number, closed = false): Road {
  const n = center.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    cum[i] = cum[i - 1] + Math.hypot(center[i].x - center[i - 1].x, center[i].y - center[i - 1].y);
  }
  const hw = width / 2;
  const left: Point[] = [], right: Point[] = [];
  const dividers = Array.from({ length: lanes - 1 }, (): Point[] => []); // разметка между полосами
  for (let i = 0; i < n; i++) {
    const a = i > 0 ? center[i - 1] : closed ? center[n - 2] : center[0];
    const b = i < n - 1 ? center[i + 1] : closed ? center[1] : center[n - 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len; // нормаль «вправо по ходу»
    left.push({ x: center[i].x - nx * hw, y: center[i].y - ny * hw });
    right.push({ x: center[i].x + nx * hw, y: center[i].y + ny * hw });
    for (let k = 1; k < lanes; k++) {
      const off = -hw + (width * k) / lanes;
      dividers[k - 1].push({ x: center[i].x + nx * off, y: center[i].y + ny * off });
    }
  }
  return { center, cum, total: cum[n - 1], left, right, dividers, closed };
}

/** Номер отрезка на кольце: после последнего снова идёт первый */
const wrap = (i: number, m: number): number => ((i % m) + m) % m;

/** Расстояние от точки до центральной линии дороги (квадрат) — на отрезках lo…hi. На кольце lo и hi могут выходить за края */
function nearestOn(road: Road, x: number, y: number, lo = 0, hi = road.center.length - 2): { d2: number; idx: number; s: number } {
  const { center, cum } = road;
  const m = center.length - 1; // сколько отрезков
  if (!road.closed) { lo = Math.max(0, lo); hi = Math.min(m - 1, hi); }
  else if (hi - lo >= m) { lo = 0; hi = m - 1; }
  let best = Infinity, idx = 0, s = 0;
  for (let k = lo; k <= hi; k++) {
    const i = road.closed ? wrap(k, m) : k;
    const a = center[i], b = center[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / l2, 0, 1);
    const px = a.x + dx * t - x, py = a.y + dy * t - y;
    const d = px * px + py * py;
    if (d < best) { best = d; idx = i; s = cum[i] + Math.sqrt(l2) * t; }
  }
  return { d2: best, idx, s };
}

/**
 * Бордюры всех дорог. Где одна дорога заходит на другую (развилка, перекрёсток, трасса пересекает саму себя),
 * бордюр убираем: там асфальт, проехать можно.
 */
function makeWalls(roads: Road[], hw: number): Point[][] {
  const limit = (hw - 1) ** 2;
  const onRoad = (p: Point): boolean => roads.some((r) => nearestOn(r, p.x, p.y).d2 < limit);
  const lerpPt = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  /** Где на отрезке a→b кончается асфальт: a снаружи, b на дороге (или наоборот) */
  const edge = (a: Point, b: Point): Point => {
    let lo = 0, hi = 1;
    for (let k = 0; k < 12; k++) {
      const mid = (lo + hi) / 2;
      if (onRoad(lerpPt(a, b, mid)) === onRoad(a)) lo = mid; else hi = mid;
    }
    return lerpPt(a, b, (lo + hi) / 2);
  };
  const lines = roads.flatMap((r) => [r.left, r.right]); // все дороги кончаются на других: торцевых стенок нет
  const walls: Point[][] = [];
  for (const pts of lines) {
    const inside = pts.map(onRoad);
    let cur: Point[] | null = inside[0] ? null : [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (!inside[i - 1] && !inside[i]) cur?.push(pts[i]);
      else if (inside[i - 1] && !inside[i]) cur = [edge(pts[i - 1], pts[i]), pts[i]];
      else if (!inside[i - 1] && inside[i] && cur) { cur.push(edge(pts[i - 1], pts[i])); walls.push(cur); cur = null; }
    }
    if (cur && cur.length > 1) walls.push(cur);
  }
  return walls;
}

/**
 * Собрать трассу-кольцо из точек, которые нарисовала черепашка (drawRing).
 * points — центральная линия кольца, последняя точка совпадает с первой.
 * branches — вторые пути островов: начинаются и кончаются на кольце. side — куда от развилки уходит само кольцо.
 */
/** Из чего собрать трассу: кольцо черепашки, имя и (по желанию) число кругов, ширина, полосы */
export type TrackPlan = Partial<Ring> & Pick<Ring, 'points'> & { name: string; id?: string; laps?: number; width?: number; lanes?: number; hills?: readonly Hill[] };

export function buildTrack({ name, id, points, branches = [], laps = LAPS, width = TRACK_WIDTH, lanes = LANES, hills }: TrackPlan): Track {
  const main = makeRoad(closeUp(resample(points, SPACING)), width, lanes, true);
  const roads: [Road, ...Branch[]] = [main];
  const islands: Island[] = [];
  for (const b of branches) {
    const road = makeRoad(resample(b.points, SPACING), width, lanes);
    const end = b.points[b.points.length - 1];
    const from = nearestOn(main, b.points[0].x, b.points[0].y);
    const to = nearestOn(main, end.x, end.y);
    roads.push({ ...road, fromIdx: from.idx, fromS: from.s, toIdx: to.idx, toS: to.s });
    const seed = hashString(`${id ?? name}|${islands.length}`);
    const signS = from.s - SIGN_GAP;
    islands.push({
      road: roads.length - 1, side: b.side, forkS: from.s, mergeS: to.s,
      zone: [from.s + ZONE.from, from.s + ZONE.to],
      sign: { s: signS, ...pointAt(main, signS) },
      seed, phase: seed % SWITCH_EVERY,
    });
  }
  const walls = makeWalls(roads, width / 2);
  const segList: number[] = [];
  for (const w of walls) for (let i = 0; i < w.length - 1; i++) segList.push(w[i].x, w[i].y, w[i + 1].x, w[i + 1].y);
  const segs = new Float64Array(segList);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of roads) {
    for (const p of [...r.left, ...r.right]) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
  }
  return {
    id: id ?? name, name, width, lanes, ...main, roads, walls, segs, islands,
    grid: buildGrid(segs),
    lap: main.total, laps,
    startS: START_S,
    finishS: laps * main.total, // финиш — та же черта, что и старт, после последнего круга
    bbox: { minX, minY, maxX, maxY },
    ...(hills?.length ? { hills: heightsOf(main.center.length, main.cum, main.total, hills) } : {}),
  };
}

/** Точка на центральной линии на расстоянии s от начала. На кольце s может быть любым: круг за кругом */
export function pointAt(track: Road, s: number): RoadPoint {
  const { center, cum } = track;
  if (track.closed) s = ((s % track.total) + track.total) % track.total;
  let lo = 0, hi = center.length - 2;
  while (lo < hi) { // бинарный поиск отрезка, где лежит s
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid; else hi = mid - 1;
  }
  const i = lo;
  const a = center[i], b = center[i + 1];
  const t = clamp((s - cum[i]) / (cum[i + 1] - cum[i] || 1), 0, 1);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x), idx: i };
}

/**
 * Где машина на трассе: ближайшая точка центральной линии рядом с прошлой (road — номер дороги, hint — отрезок).
 * Ищем только рядом — на пару отрезков вокруг: за тик машина проезжает меньше одного.
 * Тогда на перекрёстке, где бордюров нет, прогресс не «перескочит» на другой участок трассы и не «поползёт» за ним.
 * У развилки смотрим и на соседнюю дорогу — так машина переезжает с кольца на второй путь острова и обратно.
 * s — сколько проехано с начала заезда, круг за кругом: из точек на кольце берём ту, что ближе к прошлому s (near).
 * along — сколько проехано по своей дороге: так машина понимает, что едет, а не стоит (см. Car.step).
 */
export function projectProgress(track: Track, x: number, y: number, hint: number, road = 0, near = track.startS): { road: number; idx: number; s: number; along: number } {
  const roads = track.roads, m = track.center.length - 1;
  let best = { ...nearestOn(roads[road], x, y, hint - 2, hint + 3), road };
  const tryRoad = (k: number, lo: number, hi: number): void => {
    const p = nearestOn(roads[k], x, y, lo, hi);
    if (p.d2 < best.d2) best = { ...p, road: k };
  };
  if (road === 0) {
    for (let k = 1; k < roads.length; k++) {
      const gap = Math.abs(branchAt(track, k).fromIdx - hint);
      if (Math.min(gap, m - gap) <= 16) tryRoad(k, 0, 16);
    }
  } else {
    const r = branchAt(track, road);
    if (hint < 20) tryRoad(0, r.fromIdx - 6, r.fromIdx + 16);
    if (hint > r.center.length - 20) tryRoad(0, r.toIdx - 16, r.toIdx + 6);
  }
  // Дальше края дороги — значит, машина съехала на другой участок (на перекрёстке): прогресс стоит, где был
  if (best.d2 > (track.width / 2 + 10) ** 2) best = { road, idx: hint, s: roads[road].cum[hint], d2: best.d2 };
  const local = progressOn(roads[best.road], best.s);
  const s = local + track.lap * Math.round((near - local) / track.lap);
  return { road: best.road, idx: best.idx, s, along: best.road === 0 ? s : best.s };
}

/** Прогресс на круге для точки на дороге road в along px от её начала */
function progressOn(road: Road | Branch, along: number): number {
  if (!('fromIdx' in road)) return along; // само кольцо
  return road.fromS + (road.toS - road.fromS) * (along / road.total); // второй путь острова: идёт рядом с кольцом
}

/** Какой сейчас круг: 1…laps */
export const lapOf = (track: Track, s: number): number => clamp(Math.floor(s / track.lap) + 1, 1, track.laps);

// ── Развилки-острова ──────────────────────────────────────────
// На одном из двух путей острова — медленная зона. Судьи переключают её по ходу гонки: раз в SWITCH_EVERY тиков
// «бросают монетку». Монетка — от seed трассы и номера броска, поэтому у всех участников одно и то же в один и тот же тик.

const SWITCH_EVERY = 600;  // 10 с
const DARK = 180;          // за 3 с до переключения знак гаснет: «сейчас поменяется»
export const SIGN_VIEW = 100; // знак видно за столько px до него — пока проезжаешь рядом
export const SLOW_SPEED = 0.8; // быстрее в медленной зоне не поедешь: свернул не туда — минус 3 с

/** Монетка для броска n */
const coin = (seed: number, n: number): boolean => mulberry32((seed + Math.imul(n + 1, 0x9e3779b9)) >>> 0)() < 0.5;

/** Какой путь острова свободен на тике tick: 1 — правый, -1 — левый */
export function freeSide(track: Track, i: number, tick: number): Side {
  const isl = track.islands[i];
  return coin(isl.seed, Math.floor((tick + isl.phase) / SWITCH_EVERY)) ? isl.side : other(isl.side);
}

/**
 * Та же трасса, но судьи бросают монетку по-другому: серия бросков номер series.
 * Рой каждое поколение едет с новой серией — иначе заучит «на первом круге налево, на втором направо» и знак ему не нужен.
 * Серия — просто число, поэтому всё по-прежнему можно пересчитать. Серия 0 — сама трасса.
 */
export function withCoins(track: Track, series: number): Track {
  if (!series || !track.islands.length) return track;
  return { ...track, islands: track.islands.map((isl) => ({ ...isl, seed: hashString(`${isl.seed}|${series}`) })) };
}

/** Где мы на круге: s от стартовой черты */
/** Другая сторона */
const other = (side: Side): Side => (side === 1 ? -1 : 1);

const onLap = (track: Track, s: number): number => ((s % track.lap) + track.lap) % track.lap;

/** Что горит на знаке острова i: куда свободно (-1 налево, 1 направо) или 0 — знак погас, скоро переключат */
export function signShows(track: Track, i: number, tick: number): Side | 0 {
  const now = freeSide(track, i, tick);
  return now === freeSide(track, i, tick + DARK) ? now : 0;
}

/** Что показывает знак, мимо которого машина едет сейчас. 0 — знака рядом нет или он погас */
export function signAt(track: Track, road: number, s: number, tick: number): Side | 0 {
  if (road !== 0) return 0;
  const at = onLap(track, s);
  for (let i = 0; i < track.islands.length; i++) {
    const { sign } = track.islands[i];
    if (at > sign.s - SIGN_VIEW && at <= sign.s) return signShows(track, i, tick);
  }
  return 0;
}

/** Знаки «Дорожные работы» и «Ограничение скорости» стоят за столько px до медленной зоны */
const WORKS_AHEAD = 40;

/**
 * Где знаки перед дорожными работами острова i: на каждом из двух путей, снаружи от острова.
 * [на кольце, на втором пути]; виден тот, чей путь сейчас закрыт (freeSide)
 */
export function worksSigns(track: Track, i: number): [Point & { angle: number }, Point & { angle: number }] {
  const isl = track.islands[i], branch = track.roads[isl.road] as Branch, s = isl.zone[0] - WORKS_AHEAD;
  const main = pointAt(track, s), side = pointAt(branch, ((s - branch.fromS) / (branch.toS - branch.fromS)) * branch.total);
  const away = (a: RoadPoint, b: RoadPoint): Point & { angle: number } => { // от другого пути — наружу
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, off = track.width / 2 + 14;
    return { x: a.x + ((a.x - b.x) / d) * off, y: a.y + ((a.y - b.y) / d) * off, angle: a.angle };
  };
  return [away(main, side), away(side, main)];
}

/** В медленной зоне какого острова машина: { island, side } — side, по какому пути она едет. Или null */
export function zoneAt(track: Track, road: number, s: number): { island: number; side: Side } | null {
  const at = onLap(track, s);
  for (let i = 0; i < track.islands.length; i++) {
    const isl = track.islands[i];
    if (at < isl.zone[0] || at > isl.zone[1]) continue;
    if (road === 0) return { island: i, side: isl.side };
    if (road === isl.road) return { island: i, side: other(isl.side) };
  }
  return null;
}

/** Сколько раз машина проехала развилки: каждый остров на каждом круге — отдельный раз */
export function forksPassed(track: Track, s: number): number {
  return track.islands.reduce((sum, isl) => sum + clamp(Math.floor((s - isl.mergeS) / track.lap) + 1, 0, track.laps), 0);
}

/** Луч или отрезок против бордюров: минимальная доля пути до столкновения, или -1 */
export function castSegment(track: Track, x1: number, y1: number, x2: number, y2: number): number {
  const g = track.grid, segs = track.segs;
  const stamp = ++g.tick;
  const c0 = Math.max(0, Math.floor((Math.min(x1, x2) - g.minX) / CELL));
  const c1 = Math.min(g.cols - 1, Math.floor((Math.max(x1, x2) - g.minX) / CELL));
  const r0 = Math.max(0, Math.floor((Math.min(y1, y2) - g.minY) / CELL));
  const r1 = Math.min(g.rows - 1, Math.floor((Math.max(y1, y2) - g.minY) / CELL));
  let best = -1;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const cell = g.cells[r * g.cols + c];
      for (let k = 0; k < cell.length; k++) {
        const s = cell[k];
        if (g.stamp[s] === stamp) continue;
        g.stamp[s] = stamp;
        const o = s * 4;
        const t = segmentT(x1, y1, x2, y2, segs[o], segs[o + 1], segs[o + 2], segs[o + 3]);
        if (t >= 0 && (best < 0 || t < best)) best = t;
      }
    }
  }
  return best;
}

// ── Готовые тренировочные трассы ──────────────────────────────
// Программы для черепашки (см. drawRing в turtle.ts). Прямые 'fit' черепашка подгоняет сама, чтобы кольцо замкнулось.

/** Трасса урока: программа для черепашки; полос и кругов — как у всех, если не сказано иначе */
export type TrainingTrack = { id: string; name: string; program: Command[]; maze?: boolean; lanes?: number; laps?: number; hills?: Hill[] };

export const TRAINING_TRACKS: TrainingTrack[] = [
  {
    id: 'warmup', name: 'Разминка',
    program: [
      ['fit', 200], ['arc', 90, 220], ['fit', 100], ['arc', 90, 220],
      ['line', 400], ['arc', 90, 220], ['line', 100], ['arc', 90, 220], ['line', 200],
    ],
  },
  {
    id: 'snake', name: 'Змейка',
    program: [
      ['fit', 150], ['arc', 70, 220], ['fit', 40], ['arc', -70, 220], ['arc', 180, 200],
      ['line', 250], ['arc', 80, 220], ['arc', -80, 220], ['arc', 180, 200], ['line', 100],
    ],
  },
  {
    id: 'hairpin', name: 'Шпилька',
    program: [
      // первая прямая длинная: шпильки не должны подходить к дальней стороне кольца
      ['fit', 300], ['arc', 90, 200], ['fit', 150], ['arc', 90, 200], ['line', 480],
      ['arc', 180, 140], ['line', 150], ['arc', -180, 140], ['line', 150], ['arc', 180, 200],
    ],
  },
  {
    // развилка-остров: какой путь свободен, меняется по ходу заезда — смотри на знак
    id: 'maze', name: 'Развилка', maze: true,
    program: [
      ['fit', 200], ['arc', 90, 220], ['fit', 100], ['arc', 90, 220], ['line', 220], ['fork', 1], ['line', 60],
      ['arc', 90, 220], ['line', 100], ['arc', 90, 220], ['line', 150],
    ],
  },
];

/**
 * Трассы, чтобы покататься руками на «Я учу»: длиннее и шире учебных, поэтому круга два. Все три — с горками.
 * Рой, экзамен и контрольный заезд их не берут: на учебных выучены боты и меряется сила мозга.
 * Стороны кольца — по очереди вправо, вниз, влево, вверх; 'fit' — на двух первых, они поперёк друг друга.
 */
export const DRIVE_TRACKS: TrainingTrack[] = [
  {
    // четыре полосы, длинные прямые и быстрые дуги: разогнаться и обгонять
    id: 'highway', name: 'Шоссе', lanes: 4, laps: 2,
    program: [
      ['fit', 1000], ['arc', 90, 450],
      ['fit', 300], ['arc', -30, 400], ['arc', 30, 400], ['line', 200], ['arc', 90, 450],
      ['line', 600], ['arc', 40, 500], ['arc', -40, 500], ['line', 600], ['arc', 90, 420],
      ['line', 200], ['arc', 60, 380], ['arc', -60, 380], ['line', 100], ['arc', 90, 450],
    ],
    // пологие длинные холмы на прямых: дорога катится волнами, на вершине на полной скорости машина легчает
    hills: [[0.11, 600, 40], [0.335, 600, 45], [0.51, 600, 36], [0.665, 500, 30], [0.855, 400, 24]],
  },
  {
    // повороты один за другим и двойная шпилька: тормозить вовремя
    id: 'serpentine', name: 'Серпантин', laps: 2,
    program: [
      ['fit', 400], ['arc', 60, 230], ['arc', -120, 230], ['arc', 60, 230], ['line', 200], ['arc', 90, 260],
      ['fit', 300], ['arc', -45, 230], ['arc', 90, 230], ['arc', -45, 230], ['line', 100], ['arc', 90, 260],
      ['line', 600], ['arc', -70, 230], ['arc', 140, 230], ['arc', -70, 230], ['line', 200], ['arc', 90, 260],
      ['line', 900], ['arc', -180, 200], ['arc', 180, 200], ['line', 200], ['arc', 90, 260],
    ],
    // горная дорога: подъёмы между связками поворотов, а за вершиной — сразу поворот; самый высокий — перед двойной шпилькой
    hills: [[0.105, 600, 40], [0.33, 600, 45], [0.505, 600, 34], [0.625, 400, 24], [0.765, 600, 50]],
  },
  {
    // дорога на насыпях: в горку газуешь, с горки несёт быстрее максимума — а за вершиной поворот
    id: 'hills', name: 'Горки', laps: 2,
    program: [
      ['fit', 900], ['arc', 90, 380],
      ['fit', 500], ['arc', 90, 300],
      ['line', 600], ['arc', -60, 300], ['arc', 60, 300], ['line', 500], ['arc', 90, 340],
      ['line', 500], ['arc', 45, 320], ['arc', -45, 320], ['line', 300], ['arc', 90, 340],
    ],
    // горки — на прямых: длинный холм у старта, «волны» (две кочки подряд — на скорости машина подлетает),
    // самая высокая — перед «змейкой» (с вершины её видно), потом холм поменьше и трамплинчик перед последним поворотом
    hills: [[0.09, 700, 50], [0.3, 300, 20], [0.35, 300, 22], [0.5, 640, 60], [0.787, 440, 36], [0.908, 240, 16]],
  },
];

/** Случайная трасса по seed (строка или число). Одинаковый seed — одинаковая трасса у всех. На ней развилка-остров. */
export function generateTrack(seedInput: string | number): Track {
  const seed = typeof seedInput === 'number' ? seedInput >>> 0 : hashString(seedInput);
  const track = buildTrack({ name: `Трасса «${seedInput}»`, id: `seed:${seedInput}`, ...randomRing(seed, TRACK_WIDTH) });
  const hills = seedHills(track, seed);
  return hills.length ? { ...track, hills: heightsOf(track.center.length, track.cum, track.lap, hills) } : track;
}

/**
 * Горки трассы по seed: две–четыре насыпи там, где им ничего не мешает. Не у старта (машины стоят ровно),
 * не у развилки (второй путь острова лежит на столе, знак видно издалека) и не там, где рядом проходит другой
 * кусок кольца (откос лёг бы на дорогу). Вершина — не на крутом повороте: на ней руль слушается хуже.
 * Свой бросок (`seed|hills`): кольцо, остров и трафик — те же, что и без горок
 */
function seedHills(track: Track, seed: number): Hill[] {
  const rand = mulberry32(hashString(`${seed}|hills`));
  const { lap, center, cum } = track;
  const ring = (a: number, b: number): number => { const d = Math.abs(a - b) % lap; return Math.min(d, lap - d); };
  const keepOff: [number, number][] = [[-300, 300]]; // старт
  for (const isl of track.islands) keepOff.push([isl.sign.s - 200, Math.max(isl.mergeS, isl.forkS) + 250]);
  const heading = (s: number): number => { const a = pointAt(track, s - 20), b = pointAt(track, s + 20); return Math.atan2(b.y - a.y, b.x - a.x); };
  const others = track.roads.slice(1).flatMap((r) => r.center);
  const want = 2 + Math.floor(rand() * 3);
  const hills: Hill[] = [];
  for (let tries = 0; tries < 60 && hills.length < want; tries++) {
    const at = rand(), length = 300 + rand() * 400;
    const height = Math.min(16 + rand() * 40, length * 0.09); // уклон не круче, чем на «Горках»
    const c = at * lap, half = length / 2;
    if (keepOff.some(([a, b]) => { for (let s = a; s <= b; s += 20) if (ring(s, c) < half) return true; return false; })) continue;
    if (hills.some(([at2, length2]) => ring(at2 * lap, c) < half + length2 / 2 + 150)) continue;
    let turn = Math.abs(heading(c + half) - heading(c - half));
    turn = Math.min(turn, 2 * Math.PI - turn);
    if (turn > 0.9) continue; // больше ~50° на всю горку — это уже поворот
    const reach = track.width + BANK.kerb + footOf(height) + 30; // откос до чужой дороги не дотянется
    let clear = true;
    for (let i = 0; i < center.length && clear; i++) {
      if (ring(cum[i], c) > half) continue;
      const p = center[i];
      for (let j = 0; j < center.length && clear; j++) {
        if (ring(cum[j], c) < half + 2 * reach) continue;
        if (Math.hypot(center[j].x - p.x, center[j].y - p.y) < reach) clear = false;
      }
      for (const q of others) if (Math.hypot(q.x - p.x, q.y - p.y) < reach) { clear = false; break; }
    }
    if (clear) hills.push([at, Math.round(length), Math.round(height)]);
  }
  return hills;
}

const cache = new Map<string, Track>();
export function getTrainingTrack(id: string): Track {
  let track = cache.get(id);
  if (!track) {
    const def = TRAINING_TRACKS.find((t) => t.id === id) ?? DRIVE_TRACKS.find((t) => t.id === id);
    if (!def) throw new Error(`Нет трассы урока «${id}»`);
    const drawn = drawRing(def.program);
    if (!drawn) throw new Error(`Трасса «${def.name}» не замыкается: поправь её программу`);
    const lanes = def.lanes ?? LANES;
    track = buildTrack({ ...def, ...drawn, lanes, width: lanes * LANE_WIDTH });
    cache.set(id, track);
  }
  return track;
}

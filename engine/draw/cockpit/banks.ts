// Дорога на горках в виде из машины: кольцо режется на куски, и каждый кусок рисуется в общем списке по глубине.
// На ровной трассе асфальт кладётся одним слоем под всем высоким, а тут нельзя: вершина горки должна закрыть дорогу
// и машины за ней. Кусок — асфальт, разметка, следы шин и откосы насыпи по бокам. Здесь только счёт — рисует scene.ts.
import type { Track, Point } from '../../world/track.ts';
import { BANK, footOf } from '../../world/hills.ts';

/** Плоский кусочек на асфальте (полоска разметки, след шины, клетка черты): многоугольник и середина */
export type Piece = { pts: Point[]; x: number; y: number; dark?: boolean };
/** Полоса откоса: многоугольник на столе (высоту даёт стол в каждой точке) и насколько он темнее или светлее травы */
export type Band = { pts: Point[]; dark: number; shine: number };
/**
 * Кусок кольца: точки центральной линии from…to, середина и запас на размер (для «виден ли»),
 * откосы и всё плоское, что лежит на этом куске
 */
export type Slice = {
  from: number; to: number; x: number; y: number; reach: number;
  banks: Band[]; marks: Piece[]; checker: Piece[]; skids: Piece[][];
};

/** Точек центральной линии в куске (≈ 16 px каждая): короче — точнее спор по глубине, но больше заливок */
const SPAN = 4;
/** Откос — несколько полос: сверху и снизу пологие, посередине круче (как в groundAt) */
const ROWS = [0, 0.25, 0.5, 0.75, 1];
const LIGHT = { x: -0.55, y: -0.83 }; // свет сверху слева, как у всей трассы

const slices = new WeakMap<Track, Slice[]>();
const frames = new WeakMap<Track, Slice[]>();

/** Номер ближайшей к точке точки центральной линии */
function nearestIdx(center: readonly Point[], x: number, y: number): number {
  let best = 0, d = Infinity;
  for (let i = 0; i < center.length - 1; i++) {
    const q = Math.hypot(center[i].x - x, center[i].y - y);
    if (q < d) { d = q; best = i; }
  }
  return best;
}

/**
 * Куски кольца с горками. marks, checker и skids[уровень] — плоское на асфальте, раздаётся кускам по месту.
 * Один раз на трассу
 */
export function slicesOf(track: Track, flat: { marks: readonly Piece[]; checker: readonly Piece[]; skids: readonly (readonly Piece[])[] }): Slice[] {
  let list = slices.get(track);
  if (list) return list;
  list = framesOf(track).map((s) => ({ ...s, marks: [], checker: [], skids: flat.skids.map(() => []) }));
  const { center } = track;
  const slot = (o: Piece): Slice => list![Math.min(list!.length - 1, Math.floor(nearestIdx(center, o.x, o.y) / SPAN))];
  for (const o of flat.marks) slot(o).marks.push(o);
  for (const o of flat.checker) slot(o).checker.push(o);
  flat.skids.forEach((level, k) => { for (const o of level) slot(o).skids[k].push(o); });
  slices.set(track, list);
  return list;
}

/** Все откосы трассы — для вида сверху */
export const banksOfTrack = (track: Track): Band[] => framesOf(track).flatMap((s) => s.banks);

/** Куски без плоского: где лежат и их откосы. Один раз на трассу */
function framesOf(track: Track): Slice[] {
  let list = frames.get(track);
  if (list) return list;
  const { center, left, right } = track, h = track.hills ?? new Float32Array(center.length);
  const half = track.width / 2, top = half + BANK.kerb;
  list = [];
  for (let from = 0; from < center.length - 1; from += SPAN) {
    const to = Math.min(center.length - 1, from + SPAN);
    const a = center[from], b = center[to];
    let high = 0;
    for (let i = from; i <= to; i++) high = Math.max(high, h[i]);
    list.push({
      from, to, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      reach: Math.hypot(b.x - a.x, b.y - a.y) / 2 + top + footOf(high),
      banks: high > 0.01 ? banksOf(center, [left, right], h, from, to, half, top) : [],
      marks: [], checker: [], skids: [],
    });
  }
  frames.set(track, list);
  return list;
}

/** Откосы куска с обеих сторон: бровка (от края асфальта до конца бордюров), потом полосы склона до подножия */
function banksOf(center: readonly Point[], sides: readonly Point[][], h: Float32Array, from: number, to: number, half: number, top: number): Band[] {
  const out: Band[] = [];
  for (const side of sides) {
    // точка на расстоянии r от середины дороги, в сторону этого края
    const at = (i: number, r: number): Point => ({
      x: center[i].x + (side[i].x - center[i].x) * (r / half),
      y: center[i].y + (side[i].y - center[i].y) * (r / half),
    });
    const row = (r: (i: number) => number): Point[] => { const pts: Point[] = []; for (let i = from; i <= to; i++) pts.push(at(i, r(i))); return pts; };
    // бровка у низкой насыпи сходит на нет вместе с ней — на ровном столе травы у бордюра нет
    const brow = (i: number): number => half + (top - half) * Math.min(1, h[i] / 8);
    const rows = [row(() => half), ...ROWS.map((k) => row((i) => brow(i) + footOf(h[i]) * k))];
    // куда смотрит откос: наружу от дороги; к свету — светлее
    const m = (from + to) >> 1, nx = (side[m].x - center[m].x) / half, ny = (side[m].y - center[m].y) / half;
    const lit = nx * -LIGHT.x + ny * -LIGHT.y;
    for (let k = 0; k < rows.length - 1; k++) {
      // крутизна полосы: у бровки и подножия пологий склон, посередине — самый крутой
      const t = k === 0 ? 0 : (ROWS[k - 1] + ROWS[k]) / 2, steep = k === 0 ? 0 : 6 * t * (1 - t) / 1.5;
      out.push({
        pts: [...rows[k], ...rows[k + 1].slice().reverse()],
        dark: steep * (0.05 + 0.2 * Math.max(0, -lit)),
        shine: steep * 0.14 * Math.max(0, lit),
      });
    }
  }
  return out;
}

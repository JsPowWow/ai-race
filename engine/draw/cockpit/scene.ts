// Рисунок вида из машины: та же игрушечная трасса на столе, только смотрим с дороги, позади своей машины.
// Сначала всё плоское (асфальт одним путём — без швов между кусками, разметка, черта), потом туман у горизонта,
// потом всё, у чего есть высота (бордюры, лес, дома, машины), — от дальнего к ближнему, как художник. Последними — лучи и своя машина.
// Камера и проекция — engine/draw/cockpit/camera.ts. Что не видно (позади, дальше тумана, сбоку от обзора), не рисуем вовсе.
import { clipNear, project, toCamera, CHASE, type View, type ScreenPoint } from './camera.ts';
import { slicesOf, type Slice } from './banks.ts';
import { getPalette, signFace, worksFace, UI_FONT, type Palette } from '../render.ts';
import type { CarView } from '../car-draw.ts';
import { pointAt, freeSide, signShows, worksSigns, type Track, type Branch, type Point, type RoadPoint, type Island } from '../../world/track.ts';
import { sceneryOf, wallsOf, roofOf, windowColumns, windowRows, blankEnds, FLOOR, SIZE, type Tree, type House, type Prop, type Dot, type Ad } from '../../world/scenery.ts';
import { paintBoard, paintMuralAd } from '../ads.ts';
import { startLights, sceneryMoves } from '../scenery-draw.ts';
import { skidLevels, LEVELS } from '../skids-draw.ts';
import { toneOf, tonesOf } from '../greens.ts';
import { local } from '../../core/tilt.ts';
import { drawCockpitCar } from './car.ts';
import { tint, clearOf } from '../../core/paint.ts';
import { rays, CAR, type BodyKind } from '../../world/car.ts';
import { VEHICLES, type TrafficSpot } from '../../world/traffic.ts';
import { trafficBody, isGlass } from '../bodies.ts';
import { beamOf, tailOf, tailGlow, lightsOn, BEAM, type Beam } from '../headlights.ts';
import { marksOf, paintTreads, paintSparks, type ToCanvas } from '../marks.ts';

type Ctx = CanvasRenderingContext2D;
type P3 = Point & { z: number };
/** Плоский кусок трассы: многоугольник на столе и его середина — по ней решаем, виден ли он */
type Flat = { pts: Point[]; x: number; y: number; dark?: boolean };
/** Блок бордюра: отрезок a–b по краю дороги, красный или белый; end — блок с краю бордюра, у него виден торец */
type Kerb = { a: Point; b: Point; red: boolean; end: { a: boolean; b: boolean } };
/** Несколько блоков бордюра подряд: рисуются одним куском — несколько заливок вместо сотни */
type KerbRun = { blocks: Kerb[]; x: number; y: number; reach: number; pieces: KerbRun[] };
/** Что рисовать по глубине: f — расстояние вперёд от камеры, haze — во сколько раз тоньше для него туман */
/** Что встаёт в очередь по глубине. near — у высокого декора: глубина его ближней точки, у самой камеры он тает (seeThrough) */
type Item = { f: number; haze: number; draw: (c: Ctx) => void; near?: number };

/** Машина в виде из машины: какая, каким цветом, прозрачность и подпись над ней («мозг», «ты») */
export type CockpitCar = { car: CarView; color: string; body?: BodyKind | null; alpha?: number; label?: string | null };
/** Что на трассе в этом кадре: ты, призрак («Я учу»), соперники («Гонка») и поток */
export type CockpitScene = { me: CockpitCar; ghost?: CockpitCar | null; others?: readonly CockpitCar[]; traffic?: TrafficSpot[] | null; tick?: number; dpr?: number;
  /** Рисовать лучи сенсоров твоей машины (по умолчанию — да) */
  rays?: boolean };

const KERB = { h: 6, w: 7, dash: 16 }; // бордюр: высота, ширина, длина блока — как в виде сверху
const DASH = 20, GAP = 28, LINE = 2.6, EDGE_INSET = 8; // пунктир и сплошная — как в render.ts
const CAR_H = { floor: 2, label: 27 }; // днище машин потока над асфальтом; подпись призрака — над крышей
const LIGHT = { x: -0.55, y: -0.83 }; // свет сверху слева, как у теней трассы

// ── плоское: считается один раз на трассу ──

/** Лента вдоль дороги: два края с одинаковыми номерами точек (асфальт — от левого края до правого, сплошная — её два края) */
type Ribbon = { a: Point[]; b: Point[] };
type Ground = { road: Ribbon[]; edges: Ribbon[]; marks: Flat[]; checker: Flat[]; kerbs: KerbRun[] };
/** Блоков бордюра в одном куске: длиннее — меньше заливок, но кусок дольше спорит по глубине с деревом рядом */
const RUN = 6;
const grounds = new WeakMap<Track, Ground>();

/** Прямоугольник поперёк направления angle: середина (x, y), длина вдоль len, ширина поперёк wide */
function strip(x: number, y: number, angle: number, len: number, wide: number, dark?: boolean): Flat {
  const c = Math.cos(angle), s = Math.sin(angle), hl = len / 2, hw = wide / 2;
  const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([u, v]) => ({ x: x + u * c - v * s, y: y + u * s + v * c }));
  return { pts, x, y, dark };
}

/** Отрезок a–b толщиной wide — плоская полоска на асфальте */
function band(a: Point, b: Point, wide: number): Flat {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return strip((a.x + b.x) / 2, (a.y + b.y) / 2, Math.atan2(b.y - a.y, b.x - a.x), len, wide);
}

/** Точка на ломаной pts на расстоянии s от начала (cum — длины до точек центральной линии; у разметки те же номера точек) */
function along(pts: Point[], cum: Float64Array, s: number, from: number): { p: Point; i: number } {
  let i = from;
  while (i < cum.length - 2 && cum[i + 1] < s) i++;
  const t = Math.max(0, Math.min(1, (s - cum[i]) / (cum[i + 1] - cum[i] || 1)));
  return { p: { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }, i };
}

function groundOf(track: Track): Ground {
  let g = grounds.get(track);
  if (g) return g;
  g = { road: [], edges: [], marks: [], checker: [], kerbs: [] };
  for (const road of track.roads) {
    const { left, right } = road;
    g.road.push({ a: left, b: right });
    for (const divider of road.dividers) {
      let i = 0;
      for (let s = 0; s + DASH < road.total; s += DASH + GAP) {
        const a = along(divider, road.cum, s, i), b = along(divider, road.cum, s + DASH, a.i);
        i = a.i;
        g.marks.push(band(a.p, b.p, LINE));
      }
    }
    // сплошная у края: лента от EDGE_INSET − LINE/2 до EDGE_INSET + LINE/2 от края
    const at = (from: Point[], to: Point[], d: number): Point[] =>
      from.map((q, i) => ({ x: q.x + (to[i].x - q.x) * (d / track.width), y: q.y + (to[i].y - q.y) * (d / track.width) }));
    for (const [from, to] of [[left, right], [right, left]]) {
      g.edges.push({ a: at(from, to, EDGE_INSET - LINE / 2), b: at(from, to, EDGE_INSET + LINE / 2) });
    }
  }
  // черта старта и финиша — клетками, как в виде сверху
  const start = pointAt(track, 0), sq = 10, cols = Math.round(track.width / sq), cw = track.width / cols;
  for (let r = 0; r < 2; r++) for (let c = 0; c < cols; c++) {
    const u = r * sq - sq / 2, v = -track.width / 2 + (c + 0.5) * cw;
    const p = local(start, u, v);
    g.checker.push(strip(p.x, p.y, start.angle, sq, cw, (r + c) % 2 === 1));
  }
  // бордюры — блоками по 16 px: красный, белый, красный…
  for (const wall of track.walls) {
    const blocks: Kerb[] = [];
    let red = true, left = KERB.dash, a = wall[0];
    for (let i = 1; i < wall.length; i++) {
      const b = wall[i];
      let len = Math.hypot(b.x - a.x, b.y - a.y);
      while (len >= left) {
        const t = left / len, cut = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        blocks.push(kerbOf(a, cut, red));
        a = cut; red = !red; left = KERB.dash;
        len = Math.hypot(b.x - a.x, b.y - a.y);
      }
      left -= len; // блок продолжается на следующем отрезке бордюра
    }
    if (left < KERB.dash) blocks.push(kerbOf(a, wall[wall.length - 1], red));
    if (!blocks.length) continue;
    // торцы видны только у крайних блоков: между соседями торец спрятан внутри бордюра
    blocks[0].end.a = true; blocks[blocks.length - 1].end.b = true;
    for (let i = 0; i < blocks.length; i += RUN) g.kerbs.push(runOf(blocks.slice(i, i + RUN)));
  }
  grounds.set(track, g);
  return g;
}
const kerbOf = (a: Point, b: Point, red: boolean): Kerb => ({ a, b, red, end: { a: false, b: false } });

/** Кусок бордюра; pieces — он же поблочно: рядом с машиной каждый блок спорит по глубине сам за себя */
function runOf(blocks: Kerb[], whole = true): KerbRun {
  const first = blocks[0].a, last = blocks[blocks.length - 1].b;
  const x = (first.x + last.x) / 2, y = (first.y + last.y) / 2;
  const pieces = whole && blocks.length > 1 ? blocks.map((k) => runOf([k], false)) : [];
  return { blocks, x, y, reach: Math.hypot(last.x - first.x, last.y - first.y) / 2 + 10, pieces };
}

// ── рисование ──

/** Что видно: перед камерой, ближе тумана, не дальше сбоку, чем позволяет обзор. pad — запас на размер предмета */
function visible(v: View, x: number, y: number, pad: number, haze = 1): number | null {
  const c = toCamera(v, x, y, 0);
  if (c.f < -pad || c.f > v.range * haze + pad || Math.abs(c.s) > c.f * 1.05 + pad + 20) return null;
  return c.f;
}

/** Туман: чем ближе к краю дальности, тем прозрачнее — дальнее не выскакивает из ниоткуда */
const fade = (v: View, f: number): number => Math.max(0, Math.min(1, (v.range - f) / (v.range * 0.3)));

/**
 * Дом, дерево или щит между камерой и своей машиной (камера — в CHASE.back позади) закрыл бы полкадра:
 * чем ближе к камере, тем прозрачнее, но совсем не пропадает — видно, мимо чего едешь
 */
const seeThrough = (f: number): number => Math.max(0.25, Math.min(1, (f - CHASE.back * 0.2) / (CHASE.back * 0.65)));

/** Слой для полупрозрачного декора: дом рисуется целиком, потом кладётся с прозрачностью — без просвечивающих стен */
const ghostLayers = new WeakMap<object, Ctx>();

function ghost(ctx: Ctx, alpha: number, draw: (c: Ctx) => void): void {
  const { width, height } = ctx.canvas;
  if (typeof OffscreenCanvas !== 'function') { ctx.globalAlpha = alpha; draw(ctx); return; }
  let g = ghostLayers.get(ctx.canvas);
  if (!g || g.canvas.width !== width || g.canvas.height !== height) {
    g = new OffscreenCanvas(width, height).getContext('2d') as unknown as Ctx; // рисует так же, как обычный холст
    ghostLayers.set(ctx.canvas, g);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, width, height);
  g.setTransform(ctx.getTransform());
  g.globalAlpha = 1;
  draw(g);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.drawImage(g.canvas, 0, 0);
  ctx.restore();
}

function addPoly(path: Path2D | Ctx, pts: ScreenPoint[]): void {
  if (pts.length < 3) return;
  path.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y);
  path.closePath();
}

const flat = (pts: Point[], z = 0): P3[] => pts.map((p) => ({ x: p.x, y: p.y, z }));

/** Много плоских кусков одним путём и одной заливкой: на стыках кусков нет светлых швов */
function fillFlats(ctx: Ctx, v: View, list: readonly Flat[], color: string, z = 0, pad = 30): void {
  const path = new Path2D();
  for (const piece of list) if (visible(v, piece.x, piece.y, pad) !== null) addPoly(path, clipNear(v, flat(piece.pts, z)));
  ctx.fillStyle = color;
  ctx.fill(path);
}

/**
 * Ленты одной заливкой: видимые подряд кусочки — один многоугольник (по краю a вперёд, по краю b назад).
 * Так у асфальта и сплошных не сотни заливок и стыков, а по одной на видимый отрезок дороги
 */
function fillRibbons(ctx: Ctx, v: View, list: readonly Ribbon[], color: string, z = 0, pad = 30): void {
  const path = new Path2D();
  for (const { a, b } of list) {
    let from = -1;
    const close = (to: number): void => {
      if (from < 0) return;
      const pts: P3[] = [];
      for (let i = from; i <= to; i++) pts.push({ x: a[i].x, y: a[i].y, z });
      for (let i = to; i >= from; i--) pts.push({ x: b[i].x, y: b[i].y, z });
      addPoly(path, clipNear(v, pts));
      from = -1;
    };
    for (let i = 0; i < a.length - 1; i++) {
      const seen = visible(v, (a[i].x + b[i + 1].x) / 2, (a[i].y + b[i + 1].y) / 2, pad) !== null;
      if (seen && from < 0) from = i;
      if (!seen) close(i);
    }
    close(a.length - 1);
  }
  ctx.fillStyle = color;
  ctx.fill(path);
}

/** Многоугольник в 3D → экран (с обрезкой по ближней плоскости) и заливка */
function face(ctx: Ctx, v: View, pts: P3[], color: string, shade = 0): void {
  const s = clipNear(v, pts);
  if (s.length < 3) return;
  ctx.beginPath(); addPoly(ctx, s);
  const mixed = shade > 0 ? tint(color, shade) : color;
  ctx.fillStyle = mixed ?? color; ctx.fill();
  if (!mixed) { ctx.fillStyle = `rgb(0 0 0 / ${shade.toFixed(3)})`; ctx.fill(); } // цвет не разобрать — тень слоем
}

/** Насколько затенить стенку с наружной нормалью (nx, ny): к свету — светлее */
const shadeOf = (nx: number, ny: number): number => 0.16 + 0.14 * (nx * -LIGHT.x + ny * -LIGHT.y);

/**
 * Брусок: выпуклое основание base, от высоты z0 до z1. Видны стенки, повёрнутые к камере, и верх.
 * side/top — цвета стенок и верха (top null — верх не рисовать)
 */
function block(ctx: Ctx, v: View, base: Point[], z0: number, z1: number, side: string, top: string | null): void {
  walls(v, base, z0, z1, () => true, (pts, shade) => face(ctx, v, pts, side, shade));
  if (top && v.z > z1) face(ctx, v, flat(base, z1), top);
}

/** Прямоугольник в осях предмета o: вдоль (u) от u0 до u1, вбок (w) от w0 до w1 */
const rect = (o: Point & { angle: number }, u0: number, u1: number, w0: number, w1: number): Point[] =>
  [local(o, u0, w0), local(o, u1, w0), local(o, u1, w1), local(o, u0, w1)];

/** Картонка, всегда повёрнутая к камере: точка на земле (x, y), draw рисует в пикселях вокруг неё; k — пикселей на 1 px трассы */
function billboard(v: View, x: number, y: number, z: number): (ScreenPoint & { k: number }) | null {
  const p = project(v, x, y, z);
  return p && { ...p, k: v.focal / p.f };
}

/** Небо и туман — столбики в пиксель шириной: холст растянет их на весь экран, а градиент заново не считается */
type Air = { sky: OffscreenCanvas; fog: OffscreenCanvas; key: string };
let air: Air | null = null;

/**
 * Небо (от верха до горизонта) и туман (от горизонта, где он густой до far, и до near, где тает).
 * Камера всегда на одной высоте — горизонт стоит на месте: рисуем один раз, перерисовываем при смене темы или размера
 */
function airOf(p: Palette, horizon: number, far: number, near: number): Air | null {
  if (typeof OffscreenCanvas !== 'function') return null;
  const key = `${p.sky}|${p.sky2}|${p.board}|${horizon}|${far}|${near}`;
  if (air?.key === key) return air;
  const column = (h: number, paint: (g: Ctx, h: number) => void): OffscreenCanvas => {
    const c = new OffscreenCanvas(1, Math.max(1, Math.ceil(h)));
    const g = c.getContext('2d') as unknown as Ctx | null;
    if (g) paint(g, c.height);
    return c;
  };
  const sky = column(horizon + 1, (g, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, p.sky); grad.addColorStop(1, p.sky2);
    g.fillStyle = grad; g.fillRect(0, 0, 1, h);
  });
  const fog = column(near - horizon + 1, (g, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, p.board);
    grad.addColorStop(Math.min(0.99, (far - horizon) / (near - horizon)), p.board);
    grad.addColorStop(1, clearOf(p.board));
    g.fillStyle = grad; g.fillRect(0, 0, 1, h);
  });
  air = { sky, fog, key };
  return air;
}

/** Свет фар на асфальте (ночью): трапеция на столе, к дальнему краю тает. Складывается со светом соседей */
function headBeam(ctx: Ctx, v: View, car: Point & { angle: number }, size: { length: number; width: number }, color: string): void {
  if (visible(v, car.x, car.y, BEAM.reach + size.length) === null) return;
  // машина между камерой и своей (или за камерой) светит под самую камеру — пятно легло бы ярким клином
  // с низа кадра. Чем ближе к камере, тем тусклее; своя стоит в CHASE.back — у неё свет полный
  const k = Math.min(1, toCamera(v, car.x, car.y, 0).f / CHASE.back);
  if (k <= 0.05) return;
  const was = ctx.globalAlpha;
  ctx.globalAlpha = was * k * k;
  pool(ctx, v, beamOf(car, size.length, size.width), color);
  ctx.globalAlpha = was;
}

/** Пятно света на асфальте: у машины яркое, к краю тает — полосой вдоль луча или кругом от бампера (round) */
function pool(ctx: Ctx, v: View, b: Beam, color: string, round = false): void {
  const pts = clipNear(v, flat(b.quad, 0.1));
  const to = project(v, b.to.x, b.to.y, 0);
  if (pts.length < 3 || !to) return; // светит на камеру из-за её спины — пятна не видно
  // фары машины за спиной камеры: луч обрезался бы у камеры и лёг ярким клином с самого низа кадра, поверх своей машины
  const from = project(v, b.from.x, b.from.y, 0);
  if (!from) return;
  const glow = round
    ? ctx.createRadialGradient(from.x, from.y, 0, from.x, from.y, Math.hypot(to.x - from.x, to.y - from.y))
    : ctx.createLinearGradient(from.x, from.y, to.x, to.y);
  glow.addColorStop(0, color); glow.addColorStop(1, clearOf(color));
  ctx.beginPath(); addPoly(ctx, pts);
  ctx.fillStyle = glow; ctx.fill();
}

/** Красный отсвет стоп-сигналов позади машины: тормоз — ярко, ночью — тлеет и без тормоза */
function tailPool(ctx: Ctx, v: View, car: CarView, size: { length: number; width: number }, p: Palette, night: boolean): void {
  const k = car.done ? 0 : tailGlow(car.controls?.brake ?? 0, night);
  if (!k || visible(v, car.x, car.y, size.length) === null) return;
  ctx.save();
  ctx.globalAlpha *= k;
  if (night) ctx.globalCompositeOperation = 'lighter';
  pool(ctx, v, tailOf(car, size.length, size.width), p.brakeGlow, true);
  ctx.restore();
}

/** Софтбокс фотостудии: мягкое светлое пятно на стене над горизонтом — за трассой глубина, а не чёрная дыра */
function softbox(ctx: Ctx, W: number, horizon: number, color: string): void {
  const r = W * 0.75;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, horizon + 1); ctx.clip();
  ctx.translate(W / 2, horizon);
  ctx.scale(1, Math.min(0.5, (horizon * 1.1) / r)); // пятно приплюснуто: свет растекается по стене вширь
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  grad.addColorStop(0, color); grad.addColorStop(0.5, clearOf(color, 0.5)); grad.addColorStop(1, clearOf(color));
  ctx.fillStyle = grad;
  ctx.fillRect(-r, -r, r * 2, r);
  ctx.restore();
}

/** Виньетка: углы кадра чуть темнее — взгляд сам собирается на дороге, как в кино */
function vignette(ctx: Ctx, W: number, H: number, color: string): void {
  const far = Math.hypot(W, H) / 2;
  const grad = ctx.createRadialGradient(W / 2, H * 0.55, far * 0.5, W / 2, H * 0.55, far * 1.05);
  grad.addColorStop(0, clearOf(color)); grad.addColorStop(1, color);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
}

/** Нарисовать вид из машины. ctx — холст в пикселях экрана */
export function drawCockpit(ctx: Ctx, track: Track, v: View, scene: CockpitScene): void {
  const p = getPalette();
  const W = ctx.canvas.width, H = ctx.canvas.height, tick = scene.tick ?? 0, dpr = scene.dpr ?? 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // фон фотостудии: стол уходит вдаль и сливается со стеной — игрушка на столе, а не небо над полем
  const y = (d: number): number => v.horizon + (CHASE.height / d) * v.focal; // где на экране земля на расстоянии d
  const air = airOf(p, v.horizon, y(v.range * 0.85), y(v.range * 0.45));
  if (air) ctx.drawImage(air.sky, 0, 0, 1, air.sky.height, 0, 0, W, v.horizon + 1);
  softbox(ctx, W, v.horizon, p.skyGlow);
  ctx.fillStyle = p.board; ctx.fillRect(0, v.horizon, W, H - v.horizon);

  const g = groundOf(track);
  const { trees, houses, bushes, props } = sceneryOf(track);
  // плоское: пруды, площадки, клумбы — под дорогой их не бывает, порядок между ними не важен
  for (const o of props) drawFlatProp(ctx, v, o, p);
  // на горках дорога не плоская: её куски идут в общий список по глубине (вершина закрывает то, что за ней)
  const hilly = !!track.hills;
  if (!hilly) {
    fillRibbons(ctx, v, g.road, p.road, 0, 40);
    skidLevels(track).forEach((pieces, k) => { // следы шин — как сверху: под разметкой
      ctx.globalAlpha = (k + 1) / LEVELS;
      fillFlats(ctx, v, pieces, p.skid, 0, 10);
    });
    ctx.globalAlpha = 1;
    track.islands.forEach((island, i) => zone(ctx, v, track, island, freeSide(track, i, tick), p));
    fillFlats(ctx, v, g.marks, p.marking, 0.2);
    fillRibbons(ctx, v, g.edges, p.marking, 0.2);
    fillFlats(ctx, v, g.checker.filter((c) => !c.dark), p.checkLight, 0.3);
    fillFlats(ctx, v, g.checker.filter((c) => c.dark), p.checkDark, 0.3);
  }
  // туман у горизонта: дальняя дорога растворяется в столе
  if (air) ctx.drawImage(air.fog, 0, 0, 1, air.fog.height, 0, v.horizon - 1, W, air.fog.height);
  // следы шин своей машины, свет фар и стоп-сигналов — на асфальте. На ровной трассе — под всем высоким,
  // на горках — после кусков дороги (иначе асфальт лёг бы поверх)
  const toView: ToCanvas = (x, y, z) => { const q = project(v, x, y, z); return q && { x: q.x, y: q.y, k: v.focal / q.f }; };
  const trail = marksOf(scene.me.car);
  const decals = (): void => {
    paintTreads(ctx, trail, toView, p.skid);
    // ночью у машин горят фары: пятна света на асфальте — до всего высокого, чтобы лечь под машины
    if (lightsOn(p.headlight)) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const o of scene.traffic ?? []) headBeam(ctx, v, o, VEHICLES[o.kind], p.headlight);
      for (const c of [scene.me, ...(scene.others ?? [])]) if (!c.car.done) headBeam(ctx, v, c.car, CAR, p.headlight);
      ctx.restore();
    }
    // стоп-сигналы: тормозит машина впереди — позади неё красное пятно (днём тоже), ночью задние фонари тлеют у всех.
    // У своей нет: она у самой камеры, пятно ушло бы за кадр клином — свой тормоз видно по фонарям на корме
    const night = lightsOn(p.headlight);
    if (night) for (const o of scene.traffic ?? []) tailPool(ctx, v, o, VEHICLES[o.kind], p, night);
    for (const c of [scene.ghost, ...(scene.others ?? [])]) if (c && (c.alpha ?? 1) > 0.5) tailPool(ctx, v, c.car, CAR, p, night);
  };
  if (!hilly) decals();

  // всё, у чего есть высота, — по глубине
  const items: Item[] = [];
  const add = (x: number, y: number, pad: number, draw: (c: Ctx) => void, haze = 1): void => {
    const f = visible(v, x, y, pad, haze);
    if (f !== null) items.push({ f, haze, draw });
  };
  const addTall = (x: number, y: number, pad: number, draw: (c: Ctx) => void, haze = 1, ends: Point[] = []): void => {
    const n = items.length;
    add(x, y, pad, draw, haze);
    if (items.length > n) items[n].near = Math.min(items[n].f, ...ends.map((e) => toCamera(v, e.x, e.y, 0).f));
  };
  if (hilly) {
    const skids = skidLevels(track);
    for (const slice of slicesOf(track, { marks: g.marks, checker: g.checker, skids })) {
      if (visible(v, slice.x, slice.y, slice.reach) === null) continue;
      // кусок — раньше всего, что на нём стоит: по дальнему краю и ещё на бордюр дальше
      const a = track.center[slice.from], b = track.center[slice.to];
      const f = Math.max(toCamera(v, a.x, a.y, 0).f, toCamera(v, b.x, b.y, 0).f) + KERB.dash;
      items.push({ f, haze: 1, draw: (c) => roadSlice(c, v, track, slice, p) });
    }
  }
  // кусок бордюра встаёт в очередь по своей середине: машина у его дальнего конца оказалась бы под ним
  // (на входе в поворот бордюр «наезжал» на машину) — рядом с машинами он встаёт поблочно
  const movers = [
    ...(scene.traffic ?? []).map((o) => ({ x: o.x, y: o.y, r: VEHICLES[o.kind].length / 2 })),
    ...[scene.ghost, ...(scene.others ?? [])].flatMap((c) => (c ? [{ x: c.car.x, y: c.car.y, r: CAR.length / 2 }] : [])),
  ];
  for (const run of g.kerbs) {
    const crowded = movers.some((m) => Math.abs(m.x - run.x) < run.reach + m.r + 20 && Math.hypot(m.x - run.x, m.y - run.y) < run.reach + m.r + 20);
    for (const piece of crowded && run.pieces.length ? run.pieces : [run]) add(piece.x, piece.y, piece.reach, (c) => kerbs(c, v, piece, p));
  }
  for (const t of trees) addTall(t.x, t.y, t.r * 2, (c) => tree(c, v, t, p));
  for (const t of bushes) add(t.x, t.y, t.r, (c) => tree(c, v, t, p));
  // многоэтажки видно из-за тумана: окраина на горизонте. По глубине дом стоит ближней к камере точкой —
  // иначе длинный дом, чья середина дальше дерева у его края, нарисовался бы поверх этого дерева
  for (const h of houses) {
    const tall = h.style === 'panel' ? 1.8 : 1, at = nearestOf(v, h);
    addTall(at.x, at.y, Math.max(h.w, h.d), (c) => house(c, v, h, p), tall);
  }
  for (const o of props) {
    if (o.kind === 'pond' || o.kind === 'bed') continue;
    const draw = (c: Ctx): void => drawProp(c, v, o, p, tick);
    if (o.kind === 'billboard' && o.size !== 'banner') {
      const half = SIZE.boards[o.size].w / 2; // длинный щит у дороги: ближний край бывает у самой камеры, а середина — далеко
      addTall(o.x, o.y, propSize(o), draw, 1, [local(o, -half, 0), local(o, half, 0)]);
    } else if (o.kind === 'stand' || o.kind === 'windmill' || o.kind === 'lamp') addTall(o.x, o.y, propSize(o), draw);
    else add(o.x, o.y, propSize(o), draw);
  }
  track.islands.forEach((island, i) => {
    cones(track, island, freeSide(track, i, tick), (x, y) => add(x, y, 6, (c) => cone(c, v, x, y, p)));
    const { x, y } = signSpot(track, island.sign);
    add(x, y, 20, (c) => sign(c, v, x, y, signShows(track, i, tick), p));
    const works = worksSigns(track, i)[freeSide(track, i, tick) !== island.side ? 0 : 1];
    add(works.x, works.y, 20, (c) => worksSign(c, v, works.x, works.y, p));
  });
  // машина встаёт в очередь ближним к камере углом, а не серединой: иначе у длинного автобуса кусок дороги
  // на «Горках» под кормой или бордюр рядом с ней оказались бы «ближе» и легли бы поверх
  const byNearCorner = (poly: number[]): void => {
    const item = items.at(-1);
    if (!item) return;
    for (let i = 0; i < poly.length; i += 2) item.f = Math.min(item.f, Math.max(v.near, toCamera(v, poly[i], poly[i + 1], 0).f));
  };
  for (const o of scene.traffic ?? []) {
    const before = items.length;
    add(o.x, o.y, VEHICLES[o.kind].length * 0.7, (c) => vehicle(c, v, o, p));
    if (items.length > before) {
      byNearCorner(o.poly);
      // попутная, что обгоняет сквозь камеру, легла бы крышей на полкадра — у камеры она прозрачная, как дом.
      // Запас в полмашины: та, что идёт рядом со своей, остаётся плотной
      const item = items[before];
      item.near = item.f + CAR.length / 2;
    }
  }
  // соперник между камерой и своей машиной (в гонке машины едут сквозь друг друга) — прозрачный и без подписи:
  // иначе он закрыл бы свою машину, а его подпись улетела бы вверх кадра
  const meF = toCamera(v, scene.me.car.x, scene.me.car.y, 0).f;
  const labels: { car: CarView; text: string; f: number }[] = [];
  for (const rival of [scene.ghost, ...(scene.others ?? [])]) {
    if (!rival) continue;
    const f = toCamera(v, rival.car.x, rival.car.y, 0).f;
    const near = f < meF;
    if (!near && rival.label) labels.push({ car: rival.car, text: rival.label, f });
    const look = { ...rival, alpha: (rival.alpha ?? 1) * (near ? 0.35 : 1), label: null };
    add(rival.car.x, rival.car.y, 30, (c) => carShape(c, v, look, p, dpr));
  }
  items.sort((a, b) => b.f - a.f);
  for (const item of items) {
    const alpha = fade(v, item.f / item.haze), see = item.near === undefined ? 1 : seeThrough(item.near);
    if (see < 1) ghost(ctx, alpha * see, item.draw);
    else { ctx.globalAlpha = alpha; item.draw(ctx); }
  }
  ctx.globalAlpha = 1;
  carLabels(ctx, v, labels, dpr);
  if (hilly) decals();
  if (scene.rays !== false) beams(ctx, v, scene.me.car, p, dpr);
  carShape(ctx, v, scene.me, p, dpr);
  if (sceneryMoves()) paintSparks(ctx, trail, toView, p.spark);
  vignette(ctx, W, H, p.vignette);
}

/** Кусок дороги на горках: откосы насыпи, асфальт, следы шин, разметка, сплошные и черта — всё по своей высоте */
function roadSlice(ctx: Ctx, v: View, track: Track, slice: Slice, p: Palette): void {
  const { from, to } = slice;
  const banks = new Map<string, Path2D>();
  for (const band of slice.banks) {
    const color = tint(p.bank, band.dark, band.shine) ?? p.bank;
    let path = banks.get(color);
    if (!path) banks.set(color, (path = new Path2D()));
    addPoly(path, clipNear(v, flat(band.pts)));
  }
  for (const [color, path] of banks) { ctx.fillStyle = color; ctx.fill(path); }
  const ribbon = (a: Point[], b: Point[], z: number, path: Path2D): void => {
    const pts: P3[] = [];
    for (let i = from; i <= to; i++) pts.push({ x: a[i].x, y: a[i].y, z });
    for (let i = to; i >= from; i--) pts.push({ x: b[i].x, y: b[i].y, z });
    addPoly(path, clipNear(v, pts));
  };
  const road = new Path2D();
  ribbon(track.left, track.right, 0, road);
  ctx.fillStyle = p.road; ctx.fill(road);
  const alpha = ctx.globalAlpha;
  slice.skids.forEach((pieces, k) => {
    if (!pieces.length) return;
    ctx.globalAlpha = (alpha * (k + 1)) / LEVELS;
    fillFlats(ctx, v, pieces, p.skid, 0, 10);
  });
  ctx.globalAlpha = alpha;
  fillFlats(ctx, v, slice.marks, p.marking, 0.2);
  const edges = new Path2D();
  for (const e of groundOf(track).edges.slice(0, 2)) ribbon(e.a, e.b, 0.2, edges);
  ctx.fillStyle = p.marking; ctx.fill(edges);
  if (slice.checker.length) {
    fillFlats(ctx, v, slice.checker.filter((c) => !c.dark), p.checkLight, 0.3);
    fillFlats(ctx, v, slice.checker.filter((c) => c.dark), p.checkDark, 0.3);
  }
}

/**
 * Кусок бордюра: сначала все стенки, повёрнутые к камере, потом все верхи. Одинаковые цвета — одним путём:
 * стенки соседних блоков не заходят друг на друга, поэтому порядок внутри цвета не важен
 */
function kerbs(ctx: Ctx, v: View, run: KerbRun, p: Palette): void {
  const sides = new Map<string, Path2D>(), tops = new Map<string, Path2D>();
  const put = (into: Map<string, Path2D>, color: string, pts: P3[]): void => {
    const s = clipNear(v, pts);
    if (s.length < 3) return;
    let path = into.get(color);
    if (!path) into.set(color, (path = new Path2D()));
    addPoly(path, s);
  };
  for (const k of run.blocks) {
    const len = Math.hypot(k.b.x - k.a.x, k.b.y - k.a.y) || 1;
    const nx = (-(k.b.y - k.a.y) / len) * (KERB.w / 2), ny = ((k.b.x - k.a.x) / len) * (KERB.w / 2);
    const base = [{ x: k.a.x + nx, y: k.a.y + ny }, { x: k.b.x + nx, y: k.b.y + ny }, { x: k.b.x - nx, y: k.b.y - ny }, { x: k.a.x - nx, y: k.a.y - ny }];
    const color = k.red ? p.kerb : p.kerb2;
    walls(v, base, 0, KERB.h, (i) => (i === 1 ? k.end.b : i === 3 ? k.end.a : true), (pts, shade) => put(sides, tint(color, shade) ?? color, pts));
    if (v.z > KERB.h) put(tops, color, flat(base, KERB.h));
  }
  for (const paths of [sides, tops]) for (const [color, path] of paths) { ctx.fillStyle = color; ctx.fill(path); }
}

/** Стенки бруска с основанием base от высоты z0 до z1, повёрнутые к камере: каждую — в out с её тенью. use(i) — нужна ли стенка i */
function walls(v: View, base: Point[], z0: number, z1: number, use: (i: number) => boolean, out: (pts: P3[], shade: number) => void): void {
  let area = 0;
  for (let i = 0; i < base.length; i++) { const a = base[i], b = base[(i + 1) % base.length]; area += a.x * b.y - b.x * a.y; }
  const turn = area > 0 ? 1 : -1;
  for (let i = 0; i < base.length; i++) {
    if (!use(i)) continue;
    const a = base[i], b = base[(i + 1) % base.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = ((b.y - a.y) / len) * turn, ny = (-(b.x - a.x) / len) * turn;
    if (nx * (v.x - (a.x + b.x) / 2) + ny * (v.y - (a.y + b.y) / 2) <= 0) continue; // стенка смотрит от камеры
    out([{ ...a, z: z0 }, { ...b, z: z0 }, { ...b, z: z1 }, { ...a, z: z1 }], shadeOf(nx, ny));
  }
}

/** Медленная зона: жёлтая подкраска занятого пути, на въезде и выезде — полосатая лента */
function zoneAt(track: Track, island: Island, free: number): (s: number) => RoadPoint {
  const onMain = free !== island.side;
  const branch = track.roads[island.road] as Branch;
  return (s) => (onMain ? pointAt(track, s) : pointAt(branch, ((s - branch.fromS) / (branch.toS - branch.fromS)) * branch.total));
}

function zone(ctx: Ctx, v: View, track: Track, island: Island, free: number, p: Palette): void {
  const [from, to] = island.zone, at = zoneAt(track, island, free);
  const tint: Flat[] = [];
  for (let s = from; s < to; s += 12) {
    const a = at(s), b = at(Math.min(to, s + 13));
    tint.push(strip((a.x + b.x) / 2, (a.y + b.y) / 2, Math.atan2(b.y - a.y, b.x - a.x), Math.hypot(b.x - a.x, b.y - a.y) + 1, track.width - 8));
  }
  ctx.globalAlpha = 0.22;
  fillFlats(ctx, v, tint, p.slow);
  ctx.globalAlpha = 1;
  const tape: Flat[] = [], stripes: Flat[] = [];
  for (const s of [from, to]) {
    const pt = at(s), n = 10, w = (track.width - 10) / n;
    tape.push(strip(pt.x, pt.y, pt.angle, 6, track.width - 10));
    for (let k = 0; k < n; k += 2) { const q = local(pt, 0, -(track.width - 10) / 2 + (k + 0.5) * w); stripes.push(strip(q.x, q.y, pt.angle, 6, w)); }
  }
  fillFlats(ctx, v, tape, p.slow, 0.3);
  fillFlats(ctx, v, stripes, p.checkDark, 0.4);
}

function cones(track: Track, island: Island, free: number, put: (x: number, y: number) => void): void {
  const [from, to] = island.zone, at = zoneAt(track, island, free), edge = track.width / 2 - 7;
  for (let s = from; s <= to; s += 36) {
    const pt = at(s), nx = -Math.sin(pt.angle), ny = Math.cos(pt.angle);
    for (const side of [-1, 1]) put(pt.x + nx * edge * side, pt.y + ny * edge * side);
  }
}

/** Конус: тёмное основание, жёлтый треугольник с белым пояском */
function cone(ctx: Ctx, v: View, x: number, y: number, p: Palette): void {
  const b = billboard(v, x, y, 0), t = billboard(v, x, y, 13);
  if (!b || !t) return;
  ctx.fillStyle = p.checkDark; ctx.fillRect(b.x - 5.5 * b.k, b.y - 1.5 * b.k, 11 * b.k, 2 * b.k);
  ctx.beginPath(); ctx.moveTo(b.x - 4.5 * b.k, b.y - b.k); ctx.lineTo(b.x + 4.5 * b.k, b.y - b.k); ctx.lineTo(t.x, t.y); ctx.closePath();
  ctx.fillStyle = p.slow; ctx.fill();
  ctx.fillStyle = p.kerb2; ctx.fillRect(b.x - 2.6 * b.k, (b.y + t.y) / 2 - b.k, 5.2 * b.k, 2 * b.k);
}

/** Где стоит знак: справа по ходу, за бордюром — как в виде сверху */
function signSpot(track: Track, { x, y, angle }: RoadPoint): Point {
  const off = track.width / 2 + 14; // там же, где в виде сверху (drawSign в render.ts)
  return { x: x - Math.sin(angle) * off, y: y + Math.cos(angle) * off };
}

/** Знак на столбике: синий круг, белая стрелка «прямо, потом направо / налево»; dir 0 — погас */
function sign(ctx: Ctx, v: View, x: number, y: number, dir: number, p: Palette): void {
  const foot = billboard(v, x, y, 0), c = billboard(v, x, y, 36); // как в виде сверху: столб 2,6 м, круг ≈ 2 м
  if (!foot || !c) return;
  const k = c.k * (10 / 15); // круг ≈ 2 м, signFace рисует его радиусом 15
  ctx.fillStyle = p.roof2; ctx.fillRect(foot.x - 1.5 * k, c.y, 3 * k, foot.y - c.y);
  ctx.save();
  ctx.translate(c.x, c.y); ctx.scale(k, k);
  signFace(ctx, dir === 1 || dir === -1 ? dir : 0, p);
  ctx.restore();
}

/** Знаки перед дорожными работами на столбе — как в виде сверху (worksFace) */
function worksSign(ctx: Ctx, v: View, x: number, y: number, p: Palette): void {
  const foot = billboard(v, x, y, 0), c = billboard(v, x, y, 24);
  if (!foot || !c) return;
  const k = c.k * (10 / 15);
  ctx.fillStyle = p.roof2; ctx.fillRect(foot.x - 1.5 * k, c.y, 3 * k, foot.y - c.y);
  ctx.save();
  ctx.translate(c.x, c.y); ctx.scale(k, k);
  worksFace(ctx, p);
  ctx.restore();
}

/**
 * Дерево — картонка лицом к камере, как у Раду: стопка неровных ярусов-«облачков», внизу темнее, к макушке светлее.
 * Ёлка сужается к верху, круглое — шар кроны на стволе, куст — низкая копна. Зубцы у каждого дерева свои — от его места
 */
function tree(ctx: Ctx, v: View, t: Tree, p: Palette): void {
  const b = billboard(v, t.x, t.y, 0);
  if (!b) return;
  const k = b.k, r = t.r * k, h = t.h * k, seed = t.x * 7.13 + t.y * 3.71;
  if (t.kind === 'bush') {
    const bush = new Path2D();
    blob(bush, b.x - r * 0.4, b.y - r * 0.45, r * 0.6, r * 0.5, seed);
    blob(bush, b.x + r * 0.4, b.y - r * 0.45, r * 0.6, r * 0.5, seed + 1);
    blob(bush, b.x, b.y - r * 0.75, r * 0.65, r * 0.55, seed + 2);
    ctx.fillStyle = tonesOf(p.bush, p)[toneOf(t.x, t.y)]; ctx.fill(bush);
    return;
  }
  const fir = t.kind === 'fir';
  ctx.fillStyle = p.roof2; // ствол
  const crown = fir ? r * 0.4 : h - r * 1.6; // где начинается крона
  ctx.fillRect(b.x - r * 0.12, b.y - crown - r * 0.3, r * 0.24, crown + r * 0.3);
  // ярусы снизу вверх, внахлёст: три цвета — три заливки на дерево, сколько бы ярусов ни было
  const n = fir ? Math.max(4, Math.min(7, Math.round(t.h / t.r / 0.8))) : 4;
  const shades = [new Path2D(), new Path2D(), new Path2D()];
  const span = h - crown - r * (fir ? 0 : 0.8), step = span / (fir ? n + 0.6 : n - 1);
  for (let i = 0; i < n; i++) {
    const q = i / (n - 1), into = shades[Math.min(2, Math.floor(q * 3))];
    if (fir) { // ярус ёлки — лапы: зубчатый низ и острый верх
      const y = b.y - crown - step * i, w = r * (1.15 - 0.75 * q);
      skirt(into, b.x, y, w, step * 1.9, seed + i);
    } else {
      const w = r * (0.75 + 0.35 * Math.sin(Math.PI * (0.25 + 0.6 * q)));
      blob(into, b.x + Math.sin(seed + i * 2.1) * r * 0.1, b.y - crown - step * i, w, w * 0.8, seed + i);
    }
  }
  const base = tonesOf(fir ? p.tree : p.tree2, p)[toneOf(t.x, t.y)]; // как в виде сверху: у каждого дерева свой оттенок
  ctx.fillStyle = tint(base, 0.18) ?? base; ctx.fill(shades[0]);
  ctx.fillStyle = base; ctx.fill(shades[1]);
  ctx.fillStyle = tint(base, 0, 0.14) ?? base; ctx.fill(shades[2]);
}

/** Ярус ёлки: низ — зубцами (кончики лап), от его краёв — к верхушке на высоте tall. Зубцы — от seed */
function skirt(path: Path2D, x: number, y: number, w: number, tall: number, seed: number): void {
  const N = 5;
  path.moveTo(x - w, y);
  for (let i = 0; i < N; i++) { // от лапы к лапе: между кончиками ветки чуть приподняты
    const u = x - w + ((i + 0.5) / N) * 2 * w, lift = tall * (0.1 + 0.06 * Math.abs(Math.sin(seed * 9.7 + i * 4.3)));
    path.lineTo(u, y - lift); path.lineTo(x - w + ((i + 1) / N) * 2 * w, y);
  }
  path.lineTo(x, y - tall);
  path.closePath();
}

/** Неровный круг: середина (x, y), полуоси rx, ry, зубцы — от seed. Без Math.random: в каждом кадре та же форма */
function blob(path: Path2D, x: number, y: number, rx: number, ry: number, seed: number): void {
  const N = 8;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2, jag = 0.84 + 0.16 * Math.abs(Math.sin(seed * 12.99 + (i % N) * 78.23));
    const px = x + Math.cos(a) * rx * jag, py = y + Math.sin(a) * ry * jag;
    if (i) path.lineTo(px, py); else path.moveTo(px, py);
  }
  path.closePath();
}

/** Ближняя к камере точка дома на земле: по ней дом встаёт в очередь по глубине */
function nearestOf(v: View, h: House): Point {
  const c = Math.cos(h.angle), s = Math.sin(h.angle), dx = v.x - h.x, dy = v.y - h.y;
  const u = Math.max(-h.w / 2, Math.min(h.w / 2, dx * c + dy * s)), w = Math.max(-h.d / 2, Math.min(h.d / 2, -dx * s + dy * c));
  return local(h, u, w);
}

/**
 * Дом по этажам. Стены, что смотрят на камеру, и на них окна. Сотня окошек — сотня крошечных фигур, а каждая
 * стоит холсту времени. Поэтому стекло — полосой на этаж, а поверх неё — простенки между окнами столбиками во всю
 * высоту: фигур «этажи + столбцы» вместо «этажи × столбцы», а выглядит так же. Окна мельче 3 px не различить —
 * тогда только полосы, а ещё дальше — без окон (как у Раду: дальнее рисуем проще)
 */
function house(ctx: Ctx, v: View, h: House, p: Palette): void {
  const w = h.w / 2, d = h.d / 2, top = wallsOf(h), roof = roofOf(h), panel = h.style === 'panel';
  const wall = panel ? p.panel : p.house;
  const near = toCamera(v, h.x, h.y, 0).f, px = v.focal / Math.max(near, v.near); // пикселей экрана на 1 px трассы у дома
  const detail = px * 7 >= 4 ? 'windows' : px * 10 >= 4 && near < v.range * 0.8 ? 'strips' : null;
  walls(v, rect(h, -w, w, -d, d), 0, top, () => true, (pts, shade) => {
    face(ctx, v, pts, wall, shade);
    const end = blankEnds(h) && Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) < h.w - 1; // глухой торец
    if (end) { if (h.mural && px * h.d >= 8) mural(ctx, v, pts, h.mural, shade, p); return; }
    if (detail) windowsOn(ctx, v, pts, h, detail === 'windows' ? tint(wall, shade) ?? wall : null, p.window);
  });
  if (panel) {
    walls(v, rect(h, -w, w, -d, d), top - 4, top, () => true, (pts, shade) => face(ctx, v, pts, p.roof2, shade)); // бортик крыши
    return;
  }
  // скаты и торцы — по удалённости от камеры: дальний первым
  const ridgeA = { ...local(h, -w, 0), z: top + roof }, ridgeB = { ...local(h, w, 0), z: top + roof };
  const corner = (u: number, s: number): P3 => ({ ...local(h, u, s), z: top });
  const parts: { at: Point; pts: P3[]; color: string }[] = [
    { at: local(h, 0, -d), pts: [corner(-w, -d), corner(w, -d), ridgeB, ridgeA], color: p.roof },
    { at: local(h, 0, d), pts: [corner(-w, d), corner(w, d), ridgeB, ridgeA], color: p.roof2 },
    { at: local(h, -w, 0), pts: [corner(-w, -d), corner(-w, d), ridgeA], color: p.house },
    { at: local(h, w, 0), pts: [corner(w, -d), corner(w, d), ridgeB], color: p.house },
  ];
  const depth = (q: Point): number => toCamera(v, q.x, q.y, 0).f;
  parts.sort((a, b) => depth(b.at) - depth(a.at));
  for (const part of parts) face(ctx, v, part.pts, part.color, part.color === p.house ? 0.08 : 0);
}

/** Роспись на торце pts (низ a, низ b, верх b, верх a) — в осях стены, с её тенью */
function mural(ctx: Ctx, v: View, pts: P3[], ad: Ad, shade: number, p: Palette): void {
  let [a, b] = pts;
  const top = pts[2].z, len = Math.hypot(b.x - a.x, b.y - a.y);
  let tl = project(v, a.x, a.y, top), tr = project(v, b.x, b.y, top);
  if (tl && tr && tr.x < tl.x) { [a, b] = [b, a]; [tl, tr] = [tr, tl]; } // слева направо, иначе выйдет зеркальной
  const bl = project(v, a.x, a.y, 0);
  if (!tl || !tr || !bl) return; // стена у самой камеры: роспись не рисуем, чтобы не вывернуло
  const pad = 3, w = len - 2 * pad, h = top - FLOOR * 1.2;
  ctx.save();
  ctx.transform((tr.x - tl.x) / len, (tr.y - tl.y) / len, (bl.x - tl.x) / top, (bl.y - tl.y) / top, tl.x, tl.y);
  ctx.translate(pad, FLOOR * 0.6);
  paintMuralAd(ctx, ad, w, h, p);
  ctx.fillStyle = `rgb(0 0 0 / ${shade.toFixed(3)})`; ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** Окна на стене pts (углы: низ a, низ b, верх b, верх a): полосы стекла по этажам, а поверх — простенки цвета wall */
function windowsOn(ctx: Ctx, v: View, pts: P3[], h: House, wall: string | null, glassColor: string): void {
  const [a, b] = pts, len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const q = (u: number, z: number): P3 => ({ x: a.x + ((b.x - a.x) * u) / len, y: a.y + ((b.y - a.y) * u) / len, z });
  const quad = (path: Path2D, u0: number, u1: number, z0: number, z1: number): void => {
    const s = clipNear(v, [q(u0, z0), q(u1, z0), q(u1, z1), q(u0, z1)]);
    if (s.length >= 3) addPoly(path, s);
  };
  const cols = windowColumns(len, h), rows = windowRows(h);
  const from = cols[0][0], to = cols[cols.length - 1][1], low = rows[0][0], high = rows[rows.length - 1][1];
  const glass = new Path2D();
  for (const [z0, z1] of rows) quad(glass, from, to, z0, z1);
  ctx.fillStyle = glassColor; ctx.fill(glass);
  if (!wall) return;
  const piers = new Path2D();
  for (let i = 1; i < cols.length; i++) quad(piers, cols[i - 1][1], cols[i][0], low, high);
  ctx.fillStyle = wall; ctx.fill(piers);
}

const propSize = (o: Prop): number => ('w' in o ? Math.max(o.w, o.d) : o.kind === 'windmill' ? SIZE.windmill * 2 : 40);

/** Плоские предметы: пруд с песчаной кромкой, площадка паддока, клумба */
function drawFlatProp(ctx: Ctx, v: View, o: Prop, p: Palette): void {
  if (o.kind !== 'pond' && o.kind !== 'paddock' && o.kind !== 'bed') return;
  if (visible(v, o.x, o.y, propSize(o) + 60) === null) return;
  const ring = (rx: number, ry: number, angle: number): Point[] =>
    Array.from({ length: 20 }, (_, i) => local({ x: o.x, y: o.y, angle }, Math.cos((i / 20) * Math.PI * 2) * rx, Math.sin((i / 20) * Math.PI * 2) * ry));
  if (o.kind === 'pond') {
    face(ctx, v, flat(ring(o.rx + 5, o.ry + 5, o.angle)), p.waterEdge);
    face(ctx, v, flat(ring(o.rx, o.ry, o.angle), 0.1), p.water);
  } else if (o.kind === 'bed') {
    face(ctx, v, flat(ring(o.r, o.r, 0)), p.soil);
  } else {
    const w = o.w / 2, d = o.d / 2;
    face(ctx, v, flat(rect(o, -w, w, -d, d)), p.pad);
    // разметка стоянки, как сверху: белые черты между машинками
    for (let k = 0; k <= o.cars.length; k++) {
      const u = (k - o.cars.length / 2) * 20;
      face(ctx, v, flat(rect(o, u - 0.6, u + 0.6, d - 32, d - 3), 0.1), p.marking);
    }
  }
}

/** Всё высокое хозяйство трассы — простыми брусками и картонками */
function drawProp(ctx: Ctx, v: View, o: Prop, p: Palette, tick: number): void {
  switch (o.kind) {
    case 'stand': {
      const w = o.w / 2, d = o.d / 2, row = o.d / 3, crowd = [p.crowd1, p.crowd2, p.crowd3, p.crowd4];
      block(ctx, v, rect(o, -w, w, d, d + 3), 0, 30, p.roof2, p.roof2);
      for (let k = 2; k >= 0; k--) {
        const top = 6 + k * 7;
        block(ctx, v, rect(o, -w, w, -d + k * row, -d + (k + 1) * row), 0, top, p.stand, p.stand);
        heads(ctx, v, o.rows[k] ?? [], top + 2.4, crowd);
      }
      return;
    }
    case 'paddock': {
      const crowd = [p.crowd1, p.crowd2, p.crowd3, p.crowd4];
      for (const c of o.cars) {
        const color = crowd[c.c] ?? p.house; // как сверху: кузов и кабина с тёмным стеклом
        block(ctx, v, rect(c, -10, 10, -5.5, 5.5), 0, 6, color, color);
        block(ctx, v, rect(c, -6, 3, -4.5, 4.5), 6, 9.5, p.roof2, color);
      }
      return;
    }
    case 'tires': {
      // стопка шин — цилиндр, как сверху: бока одним контуром, стыки шин — дужками, сверху кольцо с дыркой
      const ring = (z: number): { x: number; y: number; rx: number; ry: number } | null => {
        const c = billboard(v, o.x, o.y, z), far = project(v, o.x + v.cos * o.r, o.y + v.sin * o.r, z);
        return c && { x: c.x, y: c.y, rx: o.r * c.k, ry: far ? Math.max(0.5, c.y - far.y) : o.r * c.k * 0.3 };
      };
      const b = ring(0), t = ring(o.rings * 3.4);
      if (!b || !t) return;
      ctx.fillStyle = p.tire;
      ctx.beginPath();
      ctx.moveTo(t.x - t.rx, t.y); ctx.lineTo(b.x - b.rx, b.y);
      ctx.ellipse(b.x, b.y, b.rx, b.ry, 0, Math.PI, 0, true); // низ — нижняя дуга, она ближе к камере
      ctx.lineTo(t.x + t.rx, t.y); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgb(255 255 255 / 0.14)'; ctx.lineWidth = Math.max(1, (0.6 * b.rx) / o.r);
      ctx.beginPath();
      for (let k = 1; k < o.rings; k++) {
        const q = ring(k * 3.4);
        if (q) { ctx.moveTo(q.x + q.rx, q.y); ctx.ellipse(q.x, q.y, q.rx, q.ry, 0, 0, Math.PI); }
      }
      ctx.stroke();
      ctx.beginPath(); ctx.ellipse(t.x, t.y, t.rx, t.ry, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgb(255 255 255 / 0.1)'; ctx.fill(); // верх к свету
      ctx.fillStyle = 'rgb(0 0 0 / 0.55)';
      ctx.beginPath(); ctx.ellipse(t.x, t.y, t.rx * 0.45, t.ry * 0.45, 0, 0, Math.PI * 2); ctx.fill();
      return;
    }
    case 'chevron': board(ctx, v, o, SIZE.chevron.w, 6, 18, p.kerb2, () => {
      ctx.fillStyle = p.kerb;
      for (const u of [-10, 0, 10]) { ctx.beginPath(); ctx.moveTo(u - 4, 2); ctx.lineTo(u + 2, 6); ctx.lineTo(u - 4, 10); ctx.lineTo(u, 10); ctx.lineTo(u + 6, 6); ctx.lineTo(u, 2); ctx.closePath(); ctx.fill(); }
    }); return;
    case 'billboard': {
      const { w, h, z } = SIZE.boards[o.size];
      board(ctx, v, o, w, z, z + h, p.bill, () => { ctx.translate(-w / 2, 0); paintBoard(ctx, o, w, h, p, tick, sceneryMoves()); }, true);
      return;
    }
    case 'lamp': {
      const b = billboard(v, o.x, o.y, 0), t = billboard(v, o.x, o.y, 40);
      if (!b || !t) return;
      ctx.strokeStyle = p.roof2; ctx.lineWidth = Math.max(1, 1.6 * b.k);
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(t.x, t.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(t.x, t.y, 3.2 * t.k, 0, Math.PI * 2); ctx.fillStyle = p.lamp; ctx.fill();
      return;
    }
    case 'lights': {
      const b = billboard(v, o.x, o.y, 0), t = billboard(v, o.x, o.y, 34);
      if (!b || !t) return;
      const k = t.k, half = (SIZE.lights / 2) * k, on = startLights();
      ctx.fillStyle = p.roof2;
      for (const u of [-half + 6 * k, half - 6 * k]) ctx.fillRect(b.x + u - 1.2 * k, t.y, 2.4 * k, b.y - t.y);
      ctx.fillStyle = p.bill; ctx.beginPath(); ctx.roundRect(t.x - half, t.y - 6 * k, half * 2, 12 * k, 3 * k); ctx.fill();
      for (let i = 0; i < 5; i++) {
        ctx.beginPath(); ctx.arc(t.x - half + 5 * k + i * ((half * 2 - 10 * k) / 4), t.y, 3.4 * k, 0, Math.PI * 2);
        ctx.fillStyle = 5 - i <= on ? p.kerb : p.lightOff; ctx.fill();
      }
      return;
    }
    case 'windmill': {
      const b = billboard(v, o.x, o.y, 0), hub = billboard(v, o.x, o.y, 49);
      if (!b || !hub) return;
      const k = hub.k;
      ctx.beginPath(); ctx.moveTo(b.x - 9 * k, b.y); ctx.lineTo(b.x + 9 * k, b.y); ctx.lineTo(hub.x + 4 * k, hub.y); ctx.lineTo(hub.x - 4 * k, hub.y); ctx.closePath();
      ctx.fillStyle = p.house; ctx.fill(); ctx.fillStyle = 'rgb(0 0 0 / 0.1)'; ctx.fill();
      const turn = o.phase + (sceneryMoves() ? tick * 0.035 : 0), L = (SIZE.windmill - 2) * k;
      // лопасти — светлые паруса, как сверху: к концу шире, по ветру сдвинуты вбок
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = turn + (i * Math.PI) / 2, cu = Math.cos(a), cz = Math.sin(a), nu = -cz, nz = cu;
        const at = (u: number, n: number): void => ctx.lineTo(hub.x + (cu * u + nu * n) * k, hub.y + (cz * u + nz * n) * k);
        ctx.moveTo(hub.x + nu * 1.2 * k, hub.y + nz * 1.2 * k);
        at(L / k, 3.2); at(L / k, -0.6); at(0, -1.2);
        ctx.closePath();
      }
      ctx.fillStyle = p.house; ctx.fill();
      ctx.strokeStyle = 'rgb(0 0 0 / 0.3)'; ctx.lineWidth = Math.max(0.7, 0.7 * k); ctx.stroke();
      ctx.beginPath(); ctx.arc(hub.x, hub.y, 2.4 * k, 0, Math.PI * 2); ctx.fillStyle = p.roof2; ctx.fill();
      return;
    }
    default: return;
  }
}

/** Головы зрителей на ступени — цветные точки (только вблизи: издалека они сливаются) */
function heads(ctx: Ctx, v: View, row: readonly Dot[], z: number, colors: string[]): void {
  for (const d of row) {
    const b = billboard(v, d.x, d.y, z);
    if (!b || b.f > 420) continue;
    ctx.beginPath(); ctx.arc(b.x, b.y, 2.2 * b.k, 0, Math.PI * 2); ctx.fillStyle = colors[d.c] ?? colors[0]; ctx.fill();
  }
}

/**
 * Щит на двух ножках вдоль направления o.angle, от высоты z0 до z1. paint рисует надпись в осях щита
 * (u — вдоль, от середины; y — вниз от верхнего края, px трассы): щит в перспективе — почти параллелограмм, хватает аффинной картинки
 */
/** Доска на столбиках. twoSided — напечатано с обеих сторон (рекламный щит), иначе сзади пусто (шевроны) */
function board(ctx: Ctx, v: View, o: Point & { angle: number }, w: number, z0: number, z1: number, color: string, paint: () => void, twoSided = false): void {
  for (const u of [-w / 2 + 4, w / 2 - 4]) {
    const q = local(o, u, 0), a = project(v, q.x, q.y, 0), b = project(v, q.x, q.y, z0);
    if (a && b) { ctx.strokeStyle = 'rgb(60 62 68)'; ctx.lineWidth = Math.max(1, (1.6 * v.focal) / a.f); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  }
  let l = local(o, -w / 2, 0), r = local(o, w / 2, 0);
  let tl = project(v, l.x, l.y, z1), tr = project(v, r.x, r.y, z1);
  if (!tl || !tr) return;
  face(ctx, v, [{ ...l, z: z0 }, { ...r, z: z0 }, { ...r, z: z1 }, { ...l, z: z1 }], color);
  if (tr.x < tl.x) { // видим доску сзади
    if (!twoSided) return; // на шевронах сзади ничего нет
    [l, r, tl, tr] = [r, l, tr, tl]; // у щита та же картинка и сзади — читаем её слева направо
  }
  const bl = project(v, l.x, l.y, z0);
  if (!bl) return;
  ctx.save();
  const h = z1 - z0;
  ctx.transform((tr.x - tl.x) / w, (tr.y - tl.y) / w, (bl.x - tl.x) / h, (bl.y - tl.y) / h, (tl.x + tr.x) / 2, (tl.y + tr.y) / 2);
  paint();
  ctx.restore();
}

const BOX_PAINT = '#e8e6df'; // будка грузовичка — светлая, как в виде сверху

/** Стенка (низ a→b, верх b→a), разрезанная вдоль на n равных частей */
function split(pts: P3[], n: number): P3[][] {
  const [a, b, c, d] = pts, at = (p: P3, q: P3, f: number): P3 => ({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: p.z });
  return Array.from({ length: n }, (_, k) => [at(a, b, k / n), at(a, b, (k + 1) / n), at(d, c, (k + 1) / n), at(d, c, k / n)]);
}

/** Прямоугольная стенка, ужатая по краям на d px: окно в раме */
function inset(pts: P3[], d: number): P3[] {
  const [a, b] = pts, len = Math.hypot(b.x - a.x, b.y - a.y) || 1, k = Math.min(0.45, d / len);
  const along = (p: P3, q: P3, f: number): P3 => ({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: p.z });
  return [along(pts[0], pts[1], k), along(pts[1], pts[0], k), along(pts[2], pts[3], k), along(pts[3], pts[2], k)];
}
const GLASS = 'rgb(34 44 58)';

/**
 * Машина потока — попроще своей: корпус с капотом пониже, кабина-стекло, у пикапа тёмный кузов, у грузовичка будка.
 * Кузов и размер — из выкройки (bodies.ts) и мира (VEHICLES): у встречных горят фары, у попутных — стоп-сигналы
 */
function vehicle(ctx: Ctx, v: View, o: TrafficSpot, p: Palette): void {
  const plan = trafficBody(o), size = VEHICLES[o.kind], c = plan.cabin;
  const color = o.oncoming ? p.trafficOncoming : p.traffic;
  const L = size.length / 2, W = size.width / 2, len = size.length, wide = size.width;
  const hood = Math.min(plan.hood * len, L - 3), deck = plan.deck, low = deck - plan.nose * 0.7;
  block(ctx, v, rect(o, -L, hood, -W + 1, W - 1), CAR_H.floor, deck, color, color);
  block(ctx, v, rect(o, hood, L, -W + 1.6, W - 1.6), CAR_H.floor, low, color, color);
  if (plan.bed !== undefined && v.z > deck) face(ctx, v, flat(rect(o, -L + 2.4, plan.bed * len, -W + 2.6, W - 2.6), deck + 0.05), 'rgb(28 30 34)');
  const cab = rect(o, c.back * len, c.front * len, -c.width * wide, c.width * wide);
  const box = plan.box && rect(o, plan.box.back * len, plan.box.front * len, -W * 0.96, W * 0.96);
  // будка и кабина стоят друг за другом: дальнюю от камеры — первой
  const cabin = (): void => {
    // стены rect по кругу: бок, перед, бок, зад — в выкройке они 1, 0, 3, 2
    const glass = [isGlass(c, 1), isGlass(c, 0), isGlass(c, 3), isGlass(c, 2)];
    walls(v, cab, deck, c.roof, () => true, (pts, shade) => face(ctx, v, pts, color, shade));
    // стекло — вставкой в раму цвета корпуса: у автобуса сзади железо, у фургона стекло только лобовое
    walls(v, cab, deck + 1.5, c.roof - 2, (i) => glass[i] && i % 2 === 1, (pts) => face(ctx, v, inset(pts, 1.2), GLASS));
    walls(v, cab, deck + 1.5, c.roof - 2, (i) => glass[i] && i % 2 === 0, (pts) => { // бока: у автобуса — ряд окон с простенками
      for (const part of split(pts, c.windows ?? 1)) face(ctx, v, inset(part, 1.2), GLASS);
    });
    if (v.z > c.roof) face(ctx, v, flat(cab, c.roof), color, 0.04);
  };
  const cargo = (): void => { if (box) block(ctx, v, box, deck, plan.box?.top ?? deck, BOX_PAINT, BOX_PAINT); };
  const far = (u: number): number => { const q = local(o, u * len, 0); return Math.hypot(q.x - v.x, q.y - v.y); };
  if (plan.box && far((plan.box.back + plan.box.front) / 2) > far((c.back + c.front) / 2)) { cargo(); cabin(); } else { cabin(); cargo(); }
  const lamps = o.oncoming ? 'front' : 'back';
  const u = lamps === 'front' ? L + 0.3 : -L - 0.3, z = lamps === 'front' ? low - 2.4 : deck - 3;
  for (const w of [-W * 0.6, W * 0.6]) {
    const q = local(o, u, w);
    const at = billboard(v, q.x, q.y, z);
    if (at) { ctx.fillStyle = lamps === 'front' ? p.you : p.kerb; ctx.fillRect(at.x - 2 * at.k, at.y - 1.3 * at.k, 4 * at.k, 2.6 * at.k); }
  }
}

/** Своя машина или призрак (полупрозрачный) и подпись над ним */
function carShape(ctx: Ctx, v: View, { car, color, body = null, alpha = 1, label = null }: CockpitCar, p: Palette, dpr: number): void {
  drawCockpitCar(ctx, v, car, color, p, alpha, body);
  if (!label) return;
  const top = billboard(v, car.x, car.y, CAR_H.label);
  if (!top) return;
  ctx.font = `600 ${Math.round(12 * dpr)}px ${UI_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  const w = ctx.measureText(label).width + 10 * dpr;
  ctx.fillStyle = 'rgb(17 18 20 / 0.85)'; ctx.beginPath(); ctx.roundRect(top.x - w / 2, top.y - 18 * dpr, w, 17 * dpr, 5 * dpr); ctx.fill();
  ctx.fillStyle = '#f3f4f6'; ctx.fillText(label, top.x, top.y - 3 * dpr);
}

/**
 * Подписи соперников — поверх всех машин, ближние первыми: подпись, что налезла бы на уже стоящую, не рисуем —
 * две машины рядом вдали иначе слипались в «ТореттБабушка»
 */
function carLabels(ctx: Ctx, v: View, labels: { car: CarView; text: string; f: number }[], dpr: number): void {
  const placed: { l: number; r: number; t: number; b: number }[] = [];
  ctx.font = `600 ${Math.round(12 * dpr)}px ${UI_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  for (const { car, text } of [...labels].sort((a, b) => a.f - b.f)) {
    const top = billboard(v, car.x, car.y, CAR_H.label);
    if (!top) continue;
    const w = ctx.measureText(text).width + 10 * dpr;
    const box = { l: top.x - w / 2, r: top.x + w / 2, t: top.y - 18 * dpr, b: top.y - dpr };
    if (placed.some((o) => box.l < o.r + 2 * dpr && box.r > o.l - 2 * dpr && box.t < o.b && box.b > o.t)) continue;
    placed.push(box);
    ctx.fillStyle = 'rgb(17 18 20 / 0.85)'; ctx.beginPath(); ctx.roundRect(box.l, box.t, w, 17 * dpr, 5 * dpr); ctx.fill();
    ctx.fillStyle = '#f3f4f6'; ctx.fillText(text, top.x, top.y - 3 * dpr);
  }
}

const RAYS_Z = 4; // лучи идут от бампера, а не из-под асфальта

/** Лучи-сенсоры по асфальту: до удара — жёлтые, после — тёмные, точка удара — кружком */
function beams(ctx: Ctx, v: View, car: CarView, p: Palette, dpr: number): void {
  if (!car.sensors) return;
  const list = rays(car.sensors);
  ctx.lineWidth = 2.2 * dpr; ctx.lineCap = 'round';
  for (let i = 0; i < list.length; i++) {
    const a = car.angle + list[i].angle, len = list[i].length;
    const t = car.rayT && car.rayT.length === list.length ? car.rayT[i] : -1;
    const hit = t < 0 ? { x: car.x + Math.cos(a) * len, y: car.y + Math.sin(a) * len } : { x: car.x + Math.cos(a) * len * t, y: car.y + Math.sin(a) * len * t };
    segment(ctx, v, car, hit, p.ray);
    if (t < 0) continue; // за точкой удара луч не рисуем: в перспективе хвост уходит в стол и только путает
    const h = billboard(v, hit.x, hit.y, RAYS_Z);
    if (h) { ctx.beginPath(); ctx.arc(h.x, h.y, Math.min(7 * dpr, Math.max(3 * dpr, 4 * h.k)), 0, Math.PI * 2); ctx.fillStyle = p.rayHit; ctx.fill(); }
  }
  ctx.lineCap = 'butt';
}

/** Отрезок на высоте лучей, обрезанный по ближней плоскости */
function segment(ctx: Ctx, v: View, a: Point, b: Point, color: string): void {
  const s = clipNear(v, [{ ...a, z: RAYS_Z }, { ...b, z: RAYS_Z }]);
  if (s.length < 2) return;
  ctx.strokeStyle = color;
  ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); ctx.stroke();
}


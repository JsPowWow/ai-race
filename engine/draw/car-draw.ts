// Машины в виде сверху (наклонный стол): игрушка с корпусом, кабиной, колёсами и тенью, трафик, стая финала, лучи сенсоров.
// Вид из машины рисует свою машину сам — engine/draw/cockpit/car.ts.
import { CAR, wheelAngle, rays, type Car, type BodyKind } from '../world/car.ts';
import { VEHICLES, type TrafficSpot } from '../world/traffic.ts';
import { bodyOf, trafficBody, axleOf, isGlass, type Body } from './bodies.ts';
import { beamOf, tailOf, tailGlow, lightsOn, type Beam } from './headlights.ts';
import { marksOf, paintTreads, paintSparks, type ToCanvas } from './marks.ts';
import { sceneryMoves } from './scenery-draw.ts';
import { clearOf } from '../core/paint.ts';
import type { Point } from '../world/track.ts';
import { RISE, lift, local, prism, cap } from '../core/tilt.ts';
import { AIR } from '../world/hills.ts';
import { canvasDpr, getPalette, UI_FONT, type Camera, type Palette } from './render.ts';

type Ctx = CanvasRenderingContext2D;
/** Что нужно, чтобы нарисовать машину: где она и (если есть) что делает. Подходит и Car, и запись заезда */
export type CarView = Pick<Car, 'x' | 'y' | 'angle'> & Partial<Pick<Car, 'status' | 'done' | 'controls' | 'steer' | 'speed' | 'rayT' | 'sensors' | 'roll' | 'ticks' | 'air' | 'passing'>>;
/** Машина в стае финала: только место, цвет и прозрачность */
export type PackCar = { x: number; y: number; angle: number; color: string; alpha?: number };

function polyPath(ctx: Ctx, pts: Point[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
}

/** Как рисовать машину: цвет, кузов, прозрачность, сенсоры, подпись, рамка выбора, номер на капоте, «призрак» роя */
export type CarLook = {
  color?: string | null; body?: BodyKind | null; alpha?: number; sensors?: boolean; label?: string | null; highlight?: boolean;
  cam?: Camera | null; number?: number | string | null; ghost?: boolean;
  /** Тянуть за машиной следы шин в заносе и сыпать искрами при аварии — для машины, за которой следим */
  marks?: boolean;
};

const L = CAR.length, W = CAR.width;
/** Днище над асфальтом, px */
const FLOOR = 2;
/** Сверху машина чуть приплюснута против вида из кабины: иначе высокая крыша под наклоном стола залезает на соседнюю полосу */
const FLAT = 0.82;
const GLASS = 'rgb(34 44 58)'; // стекло чуть синее чёрного: видно, что это окно, а не дыра
const BOX_PAINT = '#e8e6df'; // будка грузовичка — светлая, как у настоящих
type Shape = [number, number][];

/** Выкройка сверху для машины размера length × width: контуры корпуса, кабины и высоты в px */
type Cut = {
  L: number; W: number; axle: number; plan: Body;
  base: Shape; top: Shape; crown: Shape; box: Shape; cabin: Shape; roofTop: Shape;
  deck: number; roof: number;
};
const cuts = new WeakMap<Body, Map<number, Cut>>();
/** Выкройка считается один раз на кузов и размер: в кадре сотня машин роя */
function cutOf(plan: Body, size: { length: number; width: number } = CAR): Cut {
  let bySize = cuts.get(plan);
  if (!bySize) cuts.set(plan, (bySize = new Map()));
  let c = bySize.get(size.length);
  if (c) return c;
  const l = size.length, w = size.width, cab = plan.cabin;
  // Корпус снизу — восьмиугольник со срезанными углами: литая деталь, а не кирпич
  const base: Shape = [[l / 2 - 6, -w / 2], [l / 2, -w / 2 + 5], [l / 2, w / 2 - 5], [l / 2 - 6, w / 2], [-l / 2 + 4, w / 2], [-l / 2, w / 2 - 4], [-l / 2, -w / 2 + 4], [-l / 2 + 4, -w / 2]];
  const quad = (u0: number, u1: number, hw: number): Shape => [[u1 * l, -hw * w], [u1 * l, hw * w], [u0 * l, hw * w], [u0 * l, -hw * w]];
  c = {
    L: l, W: w, axle: axleOf(l), plan, base,
    top: base.map(([x, y]) => [x * 0.95, y * 0.84]), // верх уже низа: бока скошены, свет ложится по-разному — корпус кажется круглым
    crown: base.map(([x, y]) => [x * 0.82, y * 0.6]), // середина верха светлее: выпуклый капот
    box: [[l / 2, -w / 2], [l / 2, w / 2], [-l / 2, w / 2], [-l / 2, -w / 2]],
    cabin: quad(cab.back, cab.front, cab.width),
    roofTop: quad(cab.roofBack, cab.roofFront, cab.roofWidth), // крыша меньше низа кабины: стёкла наклонены, их видно сверху
    deck: plan.deck * FLAT, roof: cab.roof * FLAT,
  };
  bySize.set(size.length, c);
  return c;
}
/** Колесо: радиус и сколько шины выглядывает из-под корпуса, px. Верх колеса — вровень с корпусом */
const TYRE = { r: 4.6, w: 3.6, out: 1 };
/** Быстрее этого (радиан за тик) спицы уже не видны по отдельности: у трёх спиц предел — шестая часть оборота */
const SPOKE_BLUR = 1.0;
const RUBBER = '#18191d', SIDEWALL = '#2c2e34', RIM = '#cdd2d9', HUB = '#6f7680';

const outline = (car: CarView, shape: Shape, k = 1): Point[] => shape.map(([x, y]) => local(car, x * k, y * k));
const lifted = (pts: Point[], z: number): Point[] => pts.map((q) => lift(q.x, q.y, z));

function area(pts: Point[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

function fillPoly(ctx: Ctx, pts: Point[], color: string | CanvasGradient): void {
  polyPath(ctx, pts);
  ctx.fillStyle = color; ctx.fill();
}

/** Свет — сверху слева, как у теней трассы. Сколько света ловит сторона с нормалью (nx, ny): от −1 (в тени) до 1 */
const light = (nx: number, ny: number): number => (-nx - ny) / Math.SQRT2;

/** Поверх заливки — белое или чёрное «стекло»: осветлить или затемнить любой цвет, хоть rgb, хоть hex */
function tone(ctx: Ctx, amount: number): void {
  if (Math.abs(amount) < 0.01) return;
  ctx.fillStyle = amount > 0 ? `rgb(255 255 255 / ${amount.toFixed(3)})` : `rgb(0 0 0 / ${(-amount).toFixed(3)})`;
  ctx.fill();
}

/**
 * Боковины «усечённой пирамиды»: низ base на высоте z0, верх top на z1 (те же вершины, верх поуже).
 * Рисуем только стенки, повёрнутые к зрителю — остальные всё равно закроет фигура.
 * Каждая стенка светлее или темнее — по тому, как она смотрит на свет. Возвращает, какие стенки видны.
 */
function shell(ctx: Ctx, base: Point[], top: Point[], z0: number, z1: number, color: string | ((side: number) => string), gloss = 0.3): boolean[] {
  const b = lifted(base, z0), t = lifted(top, z1);
  const face = Math.sign(area(t)), out = Math.sign(area(base));
  const shown: boolean[] = [];
  for (let i = 0; i < base.length; i++) {
    const j = (i + 1) % base.length;
    const quad = [b[i], b[j], t[j], t[i]];
    shown.push(Math.sign(area(quad)) === face);
    if (!shown[i]) continue;
    const ex = base[j].x - base[i].x, ey = base[j].y - base[i].y, len = Math.hypot(ex, ey) || 1;
    const lit = light((ey / len) * out, (-ex / len) * out);
    fillPoly(ctx, quad, typeof color === 'string' ? color : color(i));
    tone(ctx, lit > 0 ? gloss * lit - 0.05 : 0.38 * lit - 0.12); // бок к свету — светлее, от света — в тени
  }
  return shown;
}

/** Мягкая тень под машиной: два овала друг на друге — край светлее середины, без дорогого размытия */
function shadow(ctx: Ctx, car: CarView, c: Cut, k = 1): void {
  ctx.fillStyle = 'rgb(0 0 0 / 0.16)';
  for (const grow of [3, -1]) {
    ctx.beginPath();
    ctx.ellipse(car.x + 2, car.y + 3, c.L / 2 + grow * k, c.W / 2 + grow * k, car.angle, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Колесо стоит ребром, поэтому сверху под наклоном оно — эллипс: круг, растянутый вдоль хода колеса и сжатый по высоте.
 * Путь эллипса строим, сдвинув холст так, что единичный круг ложится на колесо (вперёд — u, вверх — v).
 */
function disc(ctx: Ctx, at: Point, fx: number, fy: number, r: number): void {
  ctx.save();
  ctx.transform(fx * r, fy * r, 0, -RISE * r, at.x, at.y);
  ctx.moveTo(1, 0);
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.restore();
}

/**
 * Колесо целиком: шина-цилиндр (протектор), к зрителю — боковина, на ближних ещё и светлый диск.
 * side — с какого бока машины (−1 или 1), turn — поворот руля, у задних 0.
 */
function wheel(ctx: Ctx, car: CarView, x: number, y: number, turn: number, near: boolean): void {
  const a = car.angle + turn;
  let fx = Math.cos(a);
  const fy = Math.sin(a);
  if (Math.abs(fx) < 0.03) fx = fx < 0 ? -0.03 : 0.03; // колесо точно ребром к нам — почти отрезок; не даём эллипсу схлопнуться
  const nx = -fy, ny = fx; // ось колеса
  const s = ny >= 0 ? 1 : -1; // к зрителю (вниз по экрану) — эта боковина
  const r = TYRE.r, half = TYRE.w / 2;
  const c = local(car, x, y);
  const front = lift(c.x + s * nx * half, c.y + s * ny * half, r);
  const back = lift(c.x - s * nx * half, c.y - s * ny * half, r);
  // Края протектора: точки эллипса, где его касательная идёт вдоль оси колеса
  const dx = front.x - back.x, dy = front.y - back.y;
  const det = -fx * RISE * r * r;
  const qx = (-RISE * r * dx) / det, qy = (-fy * r * dx + fx * r * dy) / det; // ось колеса в «круговых» координатах
  const ql = Math.hypot(qx, qy) || 1, tx = -qy / ql, ty = qx / ql;
  const ox = fx * r * tx, oy = fy * r * tx - RISE * r * ty;
  ctx.beginPath();
  ctx.moveTo(back.x + ox, back.y + oy); ctx.lineTo(front.x + ox, front.y + oy);
  ctx.lineTo(front.x - ox, front.y - oy); ctx.lineTo(back.x - ox, back.y - oy); ctx.closePath();
  ctx.fillStyle = RUBBER; ctx.fill();
  ctx.beginPath(); disc(ctx, back, fx, fy, r); ctx.fill();
  ctx.beginPath(); disc(ctx, front, fx, fy, r); ctx.fillStyle = SIDEWALL; ctx.fill();
  if (!near) return;
  ctx.beginPath(); disc(ctx, { x: front.x, y: front.y }, fx, fy, r * 0.66); ctx.fillStyle = RIM; ctx.fill();
  spokes(ctx, front, fx, fy, r * 0.66, car);
  ctx.beginPath(); disc(ctx, { x: front.x, y: front.y }, fx, fy, r * 0.24); ctx.fillStyle = HUB; ctx.fill();
}

/**
 * Три спицы диска. Колесо катится без проскальзывания: повернулось на пробег / радиус шины.
 * На большой скорости спицы за кадр поворачиваются почти на треть оборота — глаз видит, будто колесо
 * крутится назад (как в кино). Поэтому быстрые спицы «смазываются» в ровный диск — как у настоящего колеса.
 */
function spokes(ctx: Ctx, at: Point, fx: number, fy: number, r: number, car: CarView): void {
  const step = Math.abs(car.speed ?? 0) / TYRE.r; // на сколько радиан колесо поворачивается за тик
  const sharp = car.done ? 1 : Math.min(1, Math.max(0, (SPOKE_BLUR - step) / 0.45));
  if (sharp <= 0) return;
  const turn = -(car.roll ?? 0) / TYRE.r; // вперёд — верх колеса уходит вперёд
  // точка диска: u — вдоль хода колеса, v — вверх; так же, как в disc()
  const point = (u: number, v: number): Point => ({ x: at.x + fx * r * u, y: at.y + fy * r * u - RISE * r * v });
  ctx.beginPath();
  for (let k = 0; k < 3; k++) {
    const a = turn + (k * 2 * Math.PI) / 3;
    const p = point(Math.cos(a), Math.sin(a));
    ctx.moveTo(at.x, at.y); ctx.lineTo(p.x, p.y);
  }
  ctx.lineWidth = 1.6; ctx.lineCap = 'round';
  ctx.strokeStyle = `rgb(48 52 60 / ${sharp.toFixed(2)})`; ctx.stroke();
  ctx.lineCap = 'butt';
}

/** Колёса одного бока машины: дальние рисуем до корпуса, ближние — после его боков */
function drawWheels(ctx: Ctx, car: CarView, c: Cut, near: boolean): void {
  const turn = car.done ? 0 : wheelAngle(car.steer ?? 0, car.speed ?? 0);
  const lat = Math.cos(car.angle); // куда по экрану смотрит правый бок: вниз (к нам) или вверх
  for (const side of [-1, 1]) {
    if ((side * lat >= 0) !== near) continue;
    const y = side * (c.W / 2 + TYRE.out);
    wheel(ctx, car, c.axle, y, turn, near); // передняя ось поворачивает
    wheel(ctx, car, -c.axle, y, 0, near);
  }
}

/** Блик сверху слева на плоскости: градиент из светлого в тень — один на машину, его же берёт крыша */
function sheen(ctx: Ctx, at: Point, size: number): CanvasGradient {
  const g = ctx.createLinearGradient(at.x - size, at.y - size, at.x + size, at.y + size);
  g.addColorStop(0, 'rgb(255 255 255 / 0.38)');
  g.addColorStop(0.45, 'rgb(255 255 255 / 0.04)');
  g.addColorStop(1, 'rgb(0 0 0 / 0.22)');
  return g;
}

/** Фара или фонарь — овал на верху корпуса */
function lamp(ctx: Ctx, car: CarView, x: number, y: number, rx: number, ry: number, z: number, color: string): void {
  const c = local(car, x, y), at = lift(c.x, c.y, z);
  ctx.beginPath(); ctx.ellipse(at.x, at.y, rx, ry, car.angle, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.fill();
}

/** Кабина: стекло по кругу (лобовое с бликом; у фургона бока и зад — железо), крыша цвета корпуса, чуть светлее */
function cabin(ctx: Ctx, car: CarView, c: Cut, color: string, gloss: CanvasGradient | null): void {
  const base = outline(car, c.cabin), top = outline(car, c.roofTop), cab = c.plan.cabin;
  const shown = shell(ctx, base, top, c.deck, c.roof, (i) => (isGlass(cab, i) ? GLASS : color), 0.45);
  const b = lifted(base, c.deck), t = lifted(top, c.roof);
  if (cab.windows) { // простенки между окнами автобуса — полосками цвета корпуса по видимым бокам
    ctx.beginPath();
    for (const i of [1, 3]) {
      if (!shown[i]) continue;
      const j = (i + 1) % 4;
      for (let k = 1; k < cab.windows; k++) {
        const f = k / cab.windows;
        ctx.moveTo(b[i].x + (b[j].x - b[i].x) * f, b[i].y + (b[j].y - b[i].y) * f);
        ctx.lineTo(t[i].x + (t[j].x - t[i].x) * f, t[i].y + (t[j].y - t[i].y) * f);
      }
    }
    ctx.lineWidth = 1.6; ctx.strokeStyle = color; ctx.stroke();
  }
  if (shown[0] && gloss) { // лобовое видно — по нему косая полоска отражения и светлый верхний край
    const at = (p: Point, q: Point, k: number): Point => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
    fillPoly(ctx, [at(b[0], b[1], 0.2), at(b[0], b[1], 0.36), at(t[0], t[1], 0.26), at(t[0], t[1], 0.1)], 'rgb(255 255 255 / 0.28)');
    ctx.beginPath(); ctx.moveTo(t[0].x, t[0].y); ctx.lineTo(t[1].x, t[1].y);
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgb(255 255 255 / 0.45)'; ctx.stroke();
  }
  fillPoly(ctx, t, color); tone(ctx, 0.14);
  if (gloss) { ctx.fillStyle = gloss; ctx.fill(); }
}

/** Будка грузовичка: светлый короб над корпусом */
function cargo(ctx: Ctx, car: CarView, c: Cut): void {
  const box = c.plan.box;
  if (!box) return;
  const hw = c.W * 0.48, z = box.top * FLAT;
  const pts = outline(car, [[box.front * c.L, -hw], [box.front * c.L, hw], [box.back * c.L, hw], [box.back * c.L, -hw]]);
  shell(ctx, pts, pts, c.deck, z, BOX_PAINT, 0.2);
  fillPoly(ctx, lifted(pts, z), BOX_PAINT); tone(ctx, 0.1);
}

/** Антикрыло спорткара: тонкая полка над задом */
function wing(ctx: Ctx, car: CarView, c: Cut, color: string): void {
  if (!c.plan.wing) return;
  const hw = c.W * 0.46, z0 = c.deck + 3 * FLAT, z1 = c.deck + 4.4 * FLAT;
  const pts = outline(car, [[-c.L * 0.41, -hw], [-c.L * 0.41, hw], [-c.L * 0.49, hw], [-c.L * 0.49, -hw]]);
  for (const side of [-1, 1]) { // две тёмные стойки: крыло стоит на них, а не парит над багажником
    const w = side * c.W * 0.3, strut = outline(car, [[-c.L * 0.43, w - 0.6], [-c.L * 0.43, w + 0.6], [-c.L * 0.47, w + 0.6], [-c.L * 0.47, w - 0.6]]);
    shell(ctx, strut, strut, c.deck, z0, 'rgb(30 32 37)', 0);
  }
  shell(ctx, pts, pts, z0, z1, color, 0.2);
  fillPoly(ctx, lifted(pts, z1), color); tone(ctx, -0.12);
}

/** Открытый кузов пикапа: тёмный пол в бортах */
function bed(ctx: Ctx, car: CarView, c: Cut): void {
  if (c.plan.bed === undefined) return;
  const hw = c.W * 0.36;
  polyPath(ctx, lifted(outline(car, [[c.plan.bed * c.L, -hw], [c.plan.bed * c.L, hw], [-c.L * 0.44, hw], [-c.L * 0.44, -hw]]), c.deck)); ctx.closePath();
  ctx.fillStyle = 'rgb(0 0 0 / 0.34)'; ctx.fill();
  ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgb(255 255 255 / 0.16)'; ctx.stroke();
}

/**
 * Что стоит над корпусом — кабина, будка, антикрыло: дальнее от зрителя (выше по экрану) рисуем первым,
 * иначе под наклоном высокая будка позади кабины закроет её, даже когда кабина ближе
 */
function upper(ctx: Ctx, car: CarView, c: Cut, color: string, gloss: CanvasGradient | null): void {
  const at = (u: number): number => local(car, u * c.L, 0).y;
  const parts: [number, () => void][] = [[at((c.plan.cabin.back + c.plan.cabin.front) / 2), () => cabin(ctx, car, c, color, gloss)]];
  if (c.plan.box) parts.push([at((c.plan.box.back + c.plan.box.front) / 2), () => cargo(ctx, car, c)]);
  if (c.plan.wing) parts.push([at(-0.45), () => wing(ctx, car, c, color)]);
  parts.sort((a, b) => a[0] - b[0]);
  for (const [, draw] of parts) draw();
}

/** Где белый круг под номер: на капоте, а если капот короткий (минивэн) — на крыше */
function numberSpot(car: CarView, c: Cut): Point {
  const hood = (0.5 - c.plan.cabin.front) * c.L;
  if (hood >= 12) { const q = local(car, ((0.5 + c.plan.cabin.front) / 2) * c.L, 0); return lift(q.x, q.y, c.deck + 0.6); }
  const q = local(car, ((c.plan.cabin.roofBack + c.plan.cabin.roofFront) / 2) * c.L, 0);
  return lift(q.x, q.y, c.roof + 0.4);
}

/** Свет фар на асфальте перед машиной (ночью — в тёмной теме): складывается со светом соседей */
function beam(ctx: Ctx, car: CarView, c: Cut, color: string): void {
  pool(ctx, beamOf(car, c.L, c.W), color, 1, true);
}

/** Красный отсвет стоп-сигналов позади: тормоз — ярко, ночью — тлеет и без тормоза */
function tail(ctx: Ctx, car: CarView, c: Cut, p: Palette): void {
  const night = lightsOn(p.headlight), k = tailGlow(car.controls?.brake ?? 0, night);
  if (k) pool(ctx, tailOf(car, c.L, c.W), p.brakeGlow, k, night, true);
}

/**
 * Пятно света на столе: от машины яркое, к краю тает. add — складывать со светом соседей (ночью), иначе — просто поверх;
 * round — тает кругом от бампера (отсвет стоп-сигналов), а не полосой вдоль луча (фары)
 */
function pool(ctx: Ctx, b: Beam, color: string, alpha: number, add: boolean, round = false): void {
  const from = lift(b.from.x, b.from.y, 0), to = lift(b.to.x, b.to.y, 0);
  const glow = round
    ? ctx.createRadialGradient(from.x, from.y, 0, from.x, from.y, Math.hypot(to.x - from.x, to.y - from.y))
    : ctx.createLinearGradient(from.x, from.y, to.x, to.y);
  glow.addColorStop(0, color); glow.addColorStop(1, clearOf(color));
  ctx.save();
  if (add) ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= alpha;
  fillPoly(ctx, lifted(b.quad, 0), glow);
  ctx.restore();
}

/**
 * Слот-кар под наклоном: литой корпус с бликом сверху слева, круглые колёса, кабина со стеклом, белый круг под номер.
 * Кузов — из выкройки (bodies.ts). Разбитая — серая. Колёса повёрнуты рулём, при тормозе горят стоп-сигналы — видно, что делает водитель
 */
export function drawCar(ctx: Ctx, car: CarView, { color = null, body: kind = null, alpha = 1, sensors = false, label = null, highlight = false, number = null, ghost = false, marks = false, cam = null }: CarLook = {}): void {
  const p = getPalette(), c = cutOf(bodyOf(kind));
  if (ghost) return drawGhost(ctx, car, c, color ?? p.you, alpha, p);
  const trail = marks ? marksOf(car) : null;
  if (trail) paintTreads(ctx, trail, onTable, p.skid);
  if (sensors && !car.done) drawSensors(ctx, car);
  ctx.save();
  ctx.globalAlpha = alpha;
  const body = car.status === 'crashed' ? p.crashed : (color ?? p.you);
  if (highlight) {
    polyPath(ctx, outline(car, c.box, 1.35)); ctx.closePath();
    ctx.lineWidth = 3; ctx.strokeStyle = p.you; ctx.stroke();
  }
  if (!car.done && alpha > 0.5) {
    if (lightsOn(p.headlight)) beam(ctx, car, c, p.headlight);
    tail(ctx, car, c, p);
  }
  shadow(ctx, car, c);
  const up = (car.air ?? 0) * AIR.lift * RISE; // на вершине горки машина приподнимается, тень остаётся на дороге
  if (up) ctx.translate(0, -up);
  drawWheels(ctx, car, c, false);
  const base = outline(car, c.base), top = outline(car, c.top);
  shell(ctx, base, top, FLOOR, c.deck, body);
  // Тёмная кромка по низу: корпус «стоит» на дороге, а не висит над ней
  polyPath(ctx, lifted(base, FLOOR)); ctx.closePath();
  ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgb(0 0 0 / 0.35)'; ctx.stroke();
  drawWheels(ctx, car, c, true);
  const roof = lifted(top, c.deck);
  fillPoly(ctx, roof, body);
  fillPoly(ctx, lifted(outline(car, c.crown), c.deck + 0.6), 'rgb(255 255 255 / 0.12)'); // выпуклая середина
  const mid = lift(car.x, car.y, c.deck), gloss = sheen(ctx, mid, L * 0.45);
  fillPoly(ctx, roof, gloss);
  bed(ctx, car, c);
  const brake = car.done ? 0 : (car.controls?.brake ?? 0);
  for (const y of [-W * 0.29, W * 0.29]) {
    lamp(ctx, car, L * 0.47 - 2.5, y, 1.5, 2.1, c.deck, 'rgb(255 247 214)'); // фары
    lamp(ctx, car, -L * 0.47 + 1.6, y, 1.4, 2.6, c.deck, brake > 0.05 ? `rgb(255 50 40 / ${Math.min(1, 0.4 + brake)})` : 'rgb(120 20 24)'); // стоп-сигналы
    if (brake > 0.05) lamp(ctx, car, -L * 0.47, y, 3.4, 4.2, c.deck, `rgb(255 60 40 / ${(0.3 * Math.min(1, brake)).toFixed(3)})`); // ореол: тормоз видно издалека
  }
  upper(ctx, car, c, body, gloss);
  const at = numberSpot(car, c);
  ctx.beginPath(); ctx.arc(at.x, at.y, W * 0.26, 0, Math.PI * 2); ctx.fillStyle = p.kerb2; ctx.fill(); // круг под номер
  ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgb(0 0 0 / 0.25)'; ctx.stroke();
  if (number !== null) {
    ctx.fillStyle = p.checkDark;
    ctx.font = `800 ${Math.round(W * 0.36)}px ${UI_FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(number), at.x, at.y + 1);
  }
  ctx.restore();
  if (trail && sceneryMoves()) paintSparks(ctx, trail, onTable, p.spark);
  if (label) drawLabel(ctx, label, lift(car.x, car.y, c.roof + 14), cam?.inset, cam?.tags);
}

/** Сверху стол и холст в одних единицах — камера уже в ctx; высоту даёт наклон */
const onTable: ToCanvas = (x, y, z) => ({ ...lift(x, y, z), k: 1 });

/** Подпись над машиной — в пикселях экрана: наклон пола не должен сплющивать буквы.
 * cover — сколько px холста сверху и снизу закрыто табло: подпись туда не заходит; placed — подписи кадра, уже на холсте */
function drawLabel(ctx: Ctx, label: string, at: Point, cover: { top: number; bottom: number } = { top: 0, bottom: 0 }, placed: TagRect[] = []): void {
  const m = ctx.getTransform();
  const dpr = canvasDpr();
  const x = m.a * at.x + m.c * at.y + m.e, y = m.b * at.x + m.d * at.y + m.f;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const box = tagBox(ctx, label, dpr);
  const { left, top } = placeTag(box, { x, y }, ctx.canvas, cover, placed, dpr);
  paintTag(ctx, label, left, top, dpr);
  ctx.restore();
}

type TagRect = Camera['tags'][number];

/**
 * Где встанет табличка размером box над точкой at (px холста). Машина у края кадра или под табло —
 * подпись не прячется, а прижимается к краю свободного места; две машины рядом — новая подпись встаёт
 * над прежней (у верхнего края — под неё). placed — подписи кадра: новая туда же и дописывается.
 */
export function placeTag(box: { w: number; h: number }, at: Point, canvas: { width: number; height: number },
  cover: { top: number; bottom: number }, placed: TagRect[], dpr = 1): { left: number; top: number } {
  const gap = 2 * dpr;
  const left = Math.min(Math.max(at.x - box.w / 2, gap), canvas.width - box.w - gap);
  const highest = cover.top + gap, lowest = canvas.height - cover.bottom - box.h - gap;
  let top = Math.min(Math.max(at.y - box.h, highest), lowest);
  for (let tries = 0; tries < 6; tries++) {
    const hit = placed.find((r) => left < r.left + r.w && r.left < left + box.w && top < r.top + r.h && r.top < top + box.h);
    if (!hit) break;
    const above = hit.top - box.h - gap;
    top = above >= highest ? above : Math.min(hit.top + hit.h + gap, lowest);
  }
  placed.push({ left, top, ...box });
  return { left, top };
}

/** Размер таблички с подписью, px холста */
export function tagBox(ctx: Ctx, text: string, dpr: number): { w: number; h: number } {
  ctx.font = `600 ${13 * dpr}px ${UI_FONT}`;
  return { w: ctx.measureText(text).width + 12 * dpr, h: 22 * dpr };
}

/**
 * Табличка с подписью поверх трассы — одна на всю игру (гонка, рой, финал): тёмная плашка и белые буквы,
 * strong — жёлтая (найденный участник). Рисуется в пикселях холста (transform сброшен)
 */
export function paintTag(ctx: Ctx, text: string, left: number, top: number, dpr: number, strong = false): void {
  const { w, h } = tagBox(ctx, text, dpr);
  ctx.fillStyle = strong ? 'rgb(255 214 10 / 0.92)' : 'rgb(10 12 16 / 0.78)';
  ctx.beginPath(); ctx.roundRect(left, top, w, h, 4 * dpr); ctx.fill();
  ctx.fillStyle = strong ? '#111' : '#fff';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(text, left + 6 * dpr, top + h / 2 + 0.5 * dpr);
}

/**
 * Машина роя на заднем плане: коробка корпуса, стекло, блик и тёмные бока шин — без теней, дисков и стоп-сигналов.
 * Размытая тень на холсте дорогая, а машин в рое сотня: каждая лишняя заливка здесь умножается на сто.
 */
function drawGhost(ctx: Ctx, car: CarView, c: Cut, color: string, alpha: number, p: Palette): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  const body = car.status === 'crashed' ? p.crashed : color;
  ctx.beginPath(); // все четыре шины — одним путём и одной заливкой
  for (const x of [c.axle, -c.axle]) for (const y of [-(W / 2 + TYRE.out), W / 2 + TYRE.out]) {
    const q = lifted(outline(car, [[x + TYRE.r, y - 2], [x + TYRE.r, y + 2], [x - TYRE.r, y + 2], [x - TYRE.r, y - 2]]), TYRE.r);
    q.forEach((v, i) => (i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)));
    ctx.closePath();
  }
  ctx.fillStyle = RUBBER; ctx.fill();
  prism(ctx, outline(car, c.box), 0, c.deck, body, body);
  cap(ctx, outline(car, c.crown), c.deck, 'rgb(255 255 255 / 0.18)'); // блик на крыше: корпус выпуклый
  cap(ctx, outline(car, c.cabin), c.deck, GLASS); // стекло на крыше: видно, куда смотрит
  ctx.restore();
}

/** Много машин сразу, попроще (для финала на сотни участников): [{ x, y, angle, color, alpha }] — бок и крыша, две заливки */
export function drawPack(ctx: Ctx, cars: PackCar[]): void {
  const m = ctx.getTransform(); // камера: масштаб по x (a) и по y (d — пол сжат наклоном), сдвиг, без поворота
  const up = cutOf(bodyOf(null)).deck * RISE * m.d;
  for (const c of cars) {
    const cos = Math.cos(c.angle), sin = Math.sin(c.angle);
    const e = m.a * c.x + m.e, f = m.d * c.y + m.f;
    ctx.globalAlpha = c.alpha ?? 1;
    ctx.setTransform(cos * m.a, sin * m.d, -sin * m.a, cos * m.d, e, f);
    ctx.fillStyle = c.color; ctx.fillRect(-L / 2, -W / 2, L, W);
    ctx.fillStyle = 'rgb(0 0 0 / 0.35)'; ctx.fillRect(-L / 2, -W / 2, L, W); // бок в тени
    ctx.setTransform(cos * m.a, sin * m.d, -sin * m.a, cos * m.d, e, f - up);
    ctx.fillStyle = c.color; ctx.fillRect(-L / 2, -W / 2, L, W);
  }
  ctx.globalAlpha = 1;
  ctx.setTransform(m);
}

const RAYS_Z = 4; // лучи идут от бампера, а не из-под асфальта

export function drawSensors(ctx: Ctx, car: CarView, sensors = car.sensors): void {
  if (!sensors) return; // запись заезда без сенсоров — рисовать нечего
  const p = getPalette();
  const beams = rays(sensors);
  ctx.save();
  ctx.translate(0, -RAYS_Z * RISE);
  ctx.lineWidth = 2;
  for (let i = 0; i < beams.length; i++) {
    const a = car.angle + beams[i].angle, length = beams[i].length;
    const t = car.rayT && car.rayT.length === beams.length ? car.rayT[i] : -1;
    const ex = car.x + Math.cos(a) * length, ey = car.y + Math.sin(a) * length;
    const hx = t < 0 ? ex : car.x + Math.cos(a) * length * t, hy = t < 0 ? ey : car.y + Math.sin(a) * length * t;
    ctx.strokeStyle = p.ray;
    ctx.beginPath(); ctx.moveTo(car.x, car.y); ctx.lineTo(hx, hy); ctx.stroke();
    if (t >= 0) {
      ctx.strokeStyle = p.rayHit;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.fillStyle = p.rayHit;
      ctx.beginPath(); ctx.arc(hx, hy, 4, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}


/**
 * Машины трафика — те же игрушки, попроще: попутные серые со стоп-сигналами, встречные светлые с жёлтыми фарами.
 * Кузов и размер у каждой свой: легковые разных форм, минивэны, фургоны, грузовички с будкой, автобусы.
 * through — номера тех, кто сейчас обгоняет нашу машину насквозь: они полупрозрачные, видно, что это не авария.
 */
export function drawTraffic(ctx: Ctx, traffic: TrafficSpot[] | null | undefined, through?: ReadonlySet<number> | null): void {
  if (!traffic) return;
  const p = getPalette();
  // сначала свет фар всех машин, потом сами машины: пятно ложится на асфальт, а не на крышу соседа
  if (lightsOn(p.headlight)) for (const o of traffic) {
    const c = cutOf(trafficBody(o), VEHICLES[o.kind]);
    beam(ctx, o, c, p.headlight);
    tail(ctx, o, c, p);
  }
  for (const o of traffic) {
    const ghost = !!through?.has(o.id);
    if (ghost) { ctx.save(); ctx.globalAlpha = 0.45; }
    const color = o.oncoming ? p.trafficOncoming : p.traffic;
    const c = cutOf(trafficBody(o), VEHICLES[o.kind]);
    shadow(ctx, o, c, 0.6);
    const base = outline(o, c.base), top = outline(o, c.top);
    shell(ctx, base, top, 1, c.deck, color);
    // Ближние колёса — тёмные овалы шин: дальние всё равно спрятаны под корпусом
    const lat = Math.cos(o.angle), side = lat >= 0 ? 1 : -1;
    const fx = Math.abs(Math.cos(o.angle)) < 0.03 ? 0.03 : Math.cos(o.angle), fy = Math.sin(o.angle);
    ctx.beginPath();
    for (const x of [c.axle, -c.axle]) {
      const q = local(o, x, side * (c.W / 2 + 0.5));
      disc(ctx, lift(q.x, q.y, TYRE.r), fx, fy, TYRE.r);
    }
    ctx.fillStyle = SIDEWALL; ctx.fill();
    const roof = lifted(top, c.deck);
    fillPoly(ctx, roof, color);
    fillPoly(ctx, roof, sheen(ctx, lift(o.x, o.y, c.deck), c.L * 0.45));
    bed(ctx, o, c);
    const u = o.oncoming ? c.L * 0.45 - 2 : -c.L * 0.45 + 1.5; // фары у встречных, стоп-сигналы у попутных
    for (const y of [-c.W * 0.3, c.W * 0.3]) lamp(ctx, o, u, y, 1.6, 2.6, c.deck, o.oncoming ? p.you : p.kerb);
    upper(ctx, o, c, color, null);
    if (ghost) ctx.restore();
  }
}

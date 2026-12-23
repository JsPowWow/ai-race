// Вид из машины: камера стоит позади машины и чуть выше, смотрит по ходу — как в гоночной игре.
// Здесь только счёт: где камера и куда на экране попадает точка трассы. Рисует engine/draw/cockpit/scene.ts.
// Проекция — обычная «камера-обскура»: что дальше, то меньше и ближе к горизонту (так же у Раду, understanding_ai).
import type { Point } from '../../world/track.ts';
import { CAR } from '../../world/car.ts';

/** Камера: где стоит, куда смотрит, на какой высоте, px */
export const CHASE = {
  back: 84,     // насколько позади машины (машина длиной 44): видно свой корпус, дорогу перед ним и весь веер лучей
  height: 40,   // высота над столом
  fov: 90,      // обзор по ширине, градусы
  near: 4,      // ближе этого к камере ничего не рисуем — иначе точка «за спиной» попадёт на экран
  range: 760,   // дальше этого — туман: видно, куда едешь, а рисовать немного
  ahead: 24,    // камера смотрит на точку чуть впереди машины
  smooth: 0.1,  // какую долю пути камера догоняет за кадр: плавно, но не отстаёт
  calm: 0.05,   // то же, если в системе просили меньше движения
  rush: 14,     // на полном газу обзор шире на столько градусов: обочины бегут быстрее — чувствуется скорость
  shake: 7,     // встряска при аварии: на сколько px прыгает горизонт в первый миг
  land: 0.4,    // приземление с вершины горки — встряска на такую долю аварийной
  pitch: 0.6,   // на «Горках» камера наклоняется вслед за дорогой — на такую долю уклона: подъём виден стеной, но не закрывает небо
};

/**
 * Где камера на столе и куда смотрит. fov — обзор, градусы (нет — CHASE.fov); bob — сдвиг горизонта, px экрана;
 * lift — на сколько камера поднялась вместе с дорогой (горки), pitch — наклон взгляда: больше нуля — смотрим в горку
 */
export type Pose = Point & { angle: number; fov?: number; bob?: number; lift?: number; pitch?: number };
/** Высота стола в точке (горки, engine/world/hills.ts): по ней поднимается всё, что стоит в этой точке */
export type Ground = (x: number, y: number) => number;
/**
 * Всё, что нужно для проекции: камера, её оси и экран.
 * focal — сколько пикселей экрана на «шаг вбок на шаг вперёд», cx — середина экрана, horizon — где горизонт
 */
export type View = Pose & { z: number; cos: number; sin: number; focal: number; cx: number; horizon: number; near: number; range: number; ground: Ground | null };
/** Точка в осях камеры: f — вперёд, s — вправо, u — вверх от камеры */
export type CamPoint = { f: number; s: number; u: number };
/** Точка на экране и её глубина f (для сортировки: дальнее рисуем первым) */
export type ScreenPoint = Point & { f: number };

/** ground — высота стола (только на трассе с горками): без неё всё стоит на ровном столе */
export function viewOf(pose: Pose, { width, height }: { width: number; height: number }, ground: Ground | null = null): View {
  const focal = width / 2 / Math.tan(((pose.fov ?? CHASE.fov) * Math.PI) / 360);
  // Своя машина — у нижнего края, горизонт — где получится: на широком экране выше, на телефоне ниже середины
  const carY = height * 0.82, carDepth = CHASE.back;
  const horizon = Math.max(height * 0.2, Math.min(height * 0.5, carY - (CHASE.height / carDepth) * focal))
    + (pose.bob ?? 0) + (pose.pitch ?? 0) * focal;
  return {
    ...pose, z: CHASE.height + (pose.lift ?? 0), cos: Math.cos(pose.angle), sin: Math.sin(pose.angle),
    focal, cx: width / 2, horizon, near: CHASE.near, range: CHASE.range, ground,
  };
}

/**
 * Точка трассы (x, y на столе, z — высота над столом в этой точке) → оси камеры. «Вправо» — по ходу машины: y трассы растёт вниз экрана.
 * На горках стол в точке приподнят (v.ground) — вместе с ним поднимается всё, что на нём стоит
 */
export function toCamera(v: View, x: number, y: number, z: number): CamPoint {
  const dx = x - v.x, dy = y - v.y;
  return { f: dx * v.cos + dy * v.sin, s: -dx * v.sin + dy * v.cos, u: z + (v.ground ? v.ground(x, y) : 0) - v.z };
}

/** Точка в осях камеры → экран. Только для точек перед камерой (f ≥ near) */
export const onScreen = (v: View, p: CamPoint): ScreenPoint => ({ x: v.cx + (p.s / p.f) * v.focal, y: v.horizon - (p.u / p.f) * v.focal, f: p.f });

/** Точка трассы → экран, или null, если она позади камеры */
export function project(v: View, x: number, y: number, z: number): ScreenPoint | null {
  const p = toCamera(v, x, y, z);
  return p.f < v.near ? null : onScreen(v, p);
}

/**
 * Многоугольник трассы → экран, обрезанный по ближней плоскости (Сазерленд — Ходжмен для одной плоскости).
 * Без обрезки угол, ушедший за спину камеры, вывернулся бы на экран через бесконечность.
 */
export function clipNear(v: View, pts: readonly (Point & { z: number })[]): ScreenPoint[] {
  const out: ScreenPoint[] = [];
  let prev = toCamera(v, pts[pts.length - 1].x, pts[pts.length - 1].y, pts[pts.length - 1].z);
  for (const q of pts) {
    const cur = toCamera(v, q.x, q.y, q.z);
    const curIn = cur.f >= v.near, prevIn = prev.f >= v.near;
    if (curIn !== prevIn) { // ребро пересекает плоскость — точка пересечения
      const t = (v.near - prev.f) / (cur.f - prev.f);
      out.push(onScreen(v, { f: v.near, s: prev.s + (cur.s - prev.s) * t, u: prev.u + (cur.u - prev.u) * t }));
    }
    if (curIn) out.push(onScreen(v, cur));
    prev = cur;
  }
  return out;
}

/** Угол a − b, приведённый к (−π, π]: поворот на 350° — это поворот на −10° */
const turn = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/**
 * Камера за машиной — на «пружине», как в гоночных играх. Её место догоняет точку позади машины за несколько кадров,
 * а смотрит она всегда на точку чуть впереди машины. На повороте машина плавно уходит вбок кадра и разворачивается
 * в нём, а камера мягко заходит следом; разгонишься — машина чуть отъедет вперёд. Расстояние держим в рамках —
 * машина не убегает из кадра и не наезжает на камеру.
 */
export class Chase {
  x = 0; y = 0; angle = 0; fov = CHASE.fov; bob = 0; lift = 0; pitch = 0;
  private last: Point | null = null;
  private crashed = false;
  private shake = 0; // 1 — в миг удара, дальше гаснет
  private air = 0; // машина была в воздухе на прошлом кадре (горки)
  private frame = 0;

  /**
   * Новый кадр. smooth — какую долю пути до нужного места камера проходит за кадр.
   * calm — человек просил меньше движения: без встряски и без «дыхания» обзора. ground — высота стола (горки)
   */
  follow(car: Pose & { speed?: number; status?: string; air?: number }, smooth = CHASE.smooth, calm = false, ground: Ground | null = null): void {
    this.frame++;
    // обзор шире на скорости, догоняет плавно — как будто вжимает в кресло
    const fast = Math.max(0, Math.min(1, (car.speed ?? 0) / CAR.maxSpeed));
    this.fov += ((calm ? CHASE.fov : CHASE.fov + CHASE.rush * fast * fast) - this.fov) * 0.06;
    // удар: горизонт дёргается и успокаивается за полсекунды
    const crashed = car.status === 'crashed';
    if (crashed && !this.crashed && !calm) this.shake = 1;
    this.crashed = crashed;
    // приземлились после вершины горки: камеру встряхивает чуть-чуть, как подвеску
    const air = car.air ?? 0;
    if (this.air > 0.4 && air < 0.1 && !calm) this.shake = Math.max(this.shake, CHASE.land);
    this.air = air;
    this.shake *= 0.88;
    this.bob = this.shake > 0.02 ? Math.sin(this.frame * 2.1) * CHASE.shake * this.shake : 0;
    const jumped = !this.last || Math.hypot(car.x - this.last.x, car.y - this.last.y) > 40
      || Math.abs(turn(car.angle, this.angle)) > 1.6; // машину поставили на старт
    this.last = { x: car.x, y: car.y };
    const wantX = car.x - Math.cos(car.angle) * CHASE.back, wantY = car.y - Math.sin(car.angle) * CHASE.back;
    if (jumped) { this.x = wantX; this.y = wantY; } else { this.x += (wantX - this.x) * smooth; this.y += (wantY - this.y) * smooth; }
    // не дальше и не ближе, чем нужно: пружина тянет, но машина остаётся у нижнего края кадра
    const dx = car.x - this.x, dy = car.y - this.y, d = Math.hypot(dx, dy) || 1;
    const keep = Math.max(CHASE.back * 0.9, Math.min(CHASE.back * 1.12, d));
    this.x = car.x - (dx / d) * keep; this.y = car.y - (dy / d) * keep;
    // смотрим на точку впереди машины: камера поворачивает к ней сама, без рывка
    const aheadX = car.x + Math.cos(car.angle) * CHASE.ahead, aheadY = car.y + Math.sin(car.angle) * CHASE.ahead;
    this.angle = Math.atan2(aheadY - this.y, aheadX - this.x);
    // горки: камера едет по дороге вверх-вниз и смотрит вдоль неё. Подъём догоняет быстро — иначе камера нырнёт в склон
    const lift = ground ? ground(this.x, this.y) : 0;
    const pitch = ground ? ((ground(aheadX, aheadY) - lift) / Math.hypot(aheadX - this.x, aheadY - this.y)) * CHASE.pitch : 0;
    this.lift = jumped ? lift : Math.max(lift, this.lift + (lift - this.lift) * 0.5);
    this.pitch = jumped ? pitch : this.pitch + (pitch - this.pitch) * (calm ? 0.05 : 0.15);
  }
}

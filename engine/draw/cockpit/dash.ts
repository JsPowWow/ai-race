// Приборка вида из машины: круглая мини-карта трассы и спидометр дугой вокруг неё.
// Из машины видно только дорогу впереди — карта показывает, где ты на кольце, где призрак и машины потока,
// и что за поворот дальше. Карта стоит на месте (север сверху), крутится только стрелка твоей машины.
// Поверх трассы — всегда тёмное, как табло: цвета даёт страница (токены --hud-*).
import type { Point, Track } from '../../world/track.ts';
import { CAR } from '../../world/car.ts';
import { MONO_FONT, UI_FONT } from '../render.ts';

export type DashColors = { bg: string; ink: string; muted: string; digit: string; you: string; ghost: string };
/** Кто на карте: ты (со стрелкой), призрак, соперники (каждый своим цветом) и машины потока */
export type DashScene = {
  me: Point & { angle: number; speed?: number };
  ghost?: Point | null;
  others?: readonly { car: Point; color: string }[];
  traffic?: readonly Point[] | null;
};
/** Где приборка на холсте, px холста: середина круга и его радиус */
export type DashPlace = { x: number; y: number; r: number };

/** Машина 44 px ≈ 4,4 м: px за тик × 60 тиков → м/с, × 3,6 → км/ч. Полный газ (5 px/тик) — 108 км/ч */
export const KMH_PER_SPEED = 0.1 * 60 * 3.6;
/** Дуга спидометра: от левого низа через верх к правому низу, как у настоящего */
const ARC_FROM = Math.PI * 0.75, ARC_SPAN = Math.PI * 1.5;

type MiniMap = { roads: Path2D[]; start: Point; scale: number; cx: number; cy: number };
const maps = new WeakMap<Track, MiniMap>();

/** Трасса, вписанная в круг радиуса 1 вокруг (0, 0): кольцо и вторые пути островов. Считаем один раз на трассу */
function mapOf(track: Track): MiniMap {
  let map = maps.get(track);
  if (map) return map;
  const { minX, minY, maxX, maxY } = track.bbox;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  // вписываем в круг: самая дальняя точка трассы от середины — на краю, с запасом на толщину линии
  let far = 1;
  for (const p of track.center) far = Math.max(far, Math.hypot(p.x - cx, p.y - cy));
  const scale = 0.78 / far;
  const roads = track.roads.map((road) => {
    const path = new Path2D();
    const step = Math.max(1, Math.floor(road.center.length / 160)); // карте хватит пары сотен точек
    road.center.forEach((p, i) => {
      if (i % step && i !== road.center.length - 1) return;
      const x = (p.x - cx) * scale, y = (p.y - cy) * scale;
      if (i) path.lineTo(x, y); else path.moveTo(x, y);
    });
    if (road.closed) path.closePath();
    return path;
  });
  const s0 = track.center[0];
  map = { roads, start: { x: (s0.x - cx) * scale, y: (s0.y - cy) * scale }, scale, cx, cy };
  maps.set(track, map);
  return map;
}

/** Нарисовать приборку. dpr — плотность пикселей: толщины линий и шрифт — в CSS px */
export function drawDash(ctx: CanvasRenderingContext2D, track: Track, scene: DashScene, at: DashPlace, c: DashColors, dpr: number): void {
  const map = mapOf(track);
  const { x, y, r } = at;
  ctx.save();
  // подложка — тёмное стекло; снизу язычок под «км/ч»: подпись не должна лежать на домах. Один путь — одна заливка,
  // иначе там, где круг и язычок накрывают друг друга, стекло было бы темнее
  ctx.fillStyle = c.bg;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.roundRect(x - 19 * dpr, y + r - 6 * dpr, 38 * dpr, 19 * dpr, 7 * dpr);
  ctx.fill();

  // спидометр: тусклая дорожка и яркая дуга до нынешней скорости
  const fast = Math.min(1, Math.max(0, scene.me.speed ?? 0) / CAR.maxSpeed);
  const ring = r - 5 * dpr;
  ctx.lineCap = 'round';
  ctx.lineWidth = 4 * dpr;
  ctx.strokeStyle = c.muted; ctx.globalAlpha = 0.35;
  ctx.beginPath(); ctx.arc(x, y, ring, ARC_FROM, ARC_FROM + ARC_SPAN); ctx.stroke();
  ctx.globalAlpha = 1;
  if (fast > 0.01) {
    ctx.strokeStyle = c.digit;
    ctx.beginPath(); ctx.arc(x, y, ring, ARC_FROM, ARC_FROM + ARC_SPAN * fast); ctx.stroke();
  }

  // карта: трасса внутри дуги
  ctx.save();
  ctx.translate(x, y);
  const inner = r - 14 * dpr;
  ctx.scale(inner, inner);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = c.ink; ctx.globalAlpha = 0.55;
  map.roads.forEach((road, i) => {
    ctx.lineWidth = (i ? 2 : 3.5) * dpr / inner; // вторые пути островов — тоньше
    ctx.stroke(road);
  });
  ctx.restore();
  ctx.globalAlpha = 1;
  // черта старта — поперёк дороги
  const dot = (p: Point, rad: number, color: string, alpha = 1): void => {
    const q = { x: x + p.x * inner, y: y + p.y * inner };
    ctx.globalAlpha = alpha; ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(q.x, q.y, rad * dpr, 0, Math.PI * 2); ctx.fill();
  };
  dot(map.start, 2.5, c.ink, 0.9);
  const local = (p: Point): Point => ({ x: (p.x - map.cx) * map.scale, y: (p.y - map.cy) * map.scale });
  for (const t of scene.traffic ?? []) dot(local(t), 1.6, c.muted, 0.9);
  if (scene.ghost) dot(local(scene.ghost), 3, c.ghost, 0.8);
  for (const o of scene.others ?? []) dot(local(o.car), 2.6, o.color, 0.95);
  ctx.globalAlpha = 1;

  // ты — стрелка по ходу машины, с тёмной обводкой, чтобы не терялась на линии трассы
  const me = local(scene.me);
  ctx.save();
  ctx.translate(x + me.x * inner, y + me.y * inner);
  ctx.rotate(scene.me.angle);
  const a = 6 * dpr;
  ctx.beginPath(); ctx.moveTo(a, 0); ctx.lineTo(-a * 0.7, a * 0.65); ctx.lineTo(-a * 0.35, 0); ctx.lineTo(-a * 0.7, -a * 0.65); ctx.closePath();
  ctx.lineWidth = 2 * dpr; ctx.strokeStyle = c.bg; ctx.stroke();
  ctx.fillStyle = c.you; ctx.fill();
  ctx.restore();

  // цифры скорости — в разрыве дуги снизу
  const kmh = Math.round(Math.max(0, scene.me.speed ?? 0) * KMH_PER_SPEED);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = c.digit;
  ctx.font = `600 ${15 * dpr}px ${MONO_FONT}`;
  ctx.fillText(String(kmh), x, y + r - 3 * dpr);
  ctx.fillStyle = c.muted;
  ctx.font = `500 ${9 * dpr}px ${UI_FONT}`;
  ctx.fillText('км/ч', x, y + r + 8 * dpr);
  ctx.restore();
}

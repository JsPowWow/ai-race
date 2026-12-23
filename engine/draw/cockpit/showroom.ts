// Витрина «Профиля»: твоя машина на круглом подиуме фотостудии, камера медленно обходит её кругом.
// Та же игрушка, что в виде из машины (drawCockpitCar), — меняешь цвет или кузов, и сразу видно, какой она будет на трассе.
import type { View } from './camera.ts';
import { clipNear } from './camera.ts';
import { drawCockpitCar } from './car.ts';
import { getPalette } from '../render.ts';
import { clearOf } from '../../core/paint.ts';
import type { BodyKind } from '../../world/car.ts';

type Ctx = CanvasRenderingContext2D;

/** Камера витрины: на каком расстоянии от машины, на какой высоте, какой обзор (узкий — как длиннофокусный объектив) */
const LENS = { distance: 175, height: 62, fov: 30, pad: 34 };

/** Камера на расстоянии LENS.distance, под углом turn (рад) вокруг машины, смотрит на неё; машина — чуть ниже середины кадра */
function lensView(turn: number, width: number, height: number): View {
  const focal = width / 2 / Math.tan((LENS.fov * Math.PI) / 360);
  const x = -Math.cos(turn) * LENS.distance, y = -Math.sin(turn) * LENS.distance;
  const carY = height * 0.6;
  return {
    x, y, angle: turn, z: LENS.height, cos: Math.cos(turn), sin: Math.sin(turn),
    focal, cx: width / 2, horizon: carY - (LENS.height / LENS.distance) * focal, near: 4, range: 1000, ground: null,
  };
}

/** Круг на полу вокруг (0, 0) радиуса r — подиум */
const disc = (r: number, z = 0): { x: number; y: number; z: number }[] =>
  Array.from({ length: 48 }, (_, k) => ({ x: Math.cos((k / 48) * Math.PI * 2) * r, y: Math.sin((k / 48) * Math.PI * 2) * r, z }));

function fillDisc(ctx: Ctx, v: View, r: number, z: number, color: string | CanvasGradient): void {
  const pts = clipNear(v, disc(r, z));
  if (pts.length < 3) return;
  ctx.beginPath();
  pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * Нарисовать витрину во весь холст. turn — где камера на круге (рад): 0 — сзади, π — спереди.
 * Цвета фона — из палитры вида из машины: в тёмной теме это ночная студия, в светлой — белая
 */
export function drawShowroom(ctx: Ctx, look: { color: string; body?: BodyKind | null }, turn: number): void {
  const p = getPalette();
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const v = lensView(turn, W, H);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // стена студии: сверху темнее, у пола — светлее, и пятно софтбокса за машиной
  const wall = ctx.createLinearGradient(0, 0, 0, H);
  wall.addColorStop(0, p.sky); wall.addColorStop(0.75, p.sky2); wall.addColorStop(1, p.board);
  ctx.fillStyle = wall; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, H * 0.5, 0, W / 2, H * 0.5, W * 0.5);
  glow.addColorStop(0, p.skyGlow); glow.addColorStop(1, clearOf(p.skyGlow));
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  // подиум: тёмный бортик и светлый верх с мягким бликом к центру
  fillDisc(ctx, v, LENS.pad, -4, p.roadEdge); // бортик: тот же круг ниже пола выглядывает полоской
  const top = ctx.createRadialGradient(W / 2, H * 0.62, 0, W / 2, H * 0.62, W * 0.4);
  top.addColorStop(0, p.road); top.addColorStop(1, p.roadEdge);
  fillDisc(ctx, v, LENS.pad, 0, top);
  drawCockpitCar(ctx, v, { x: 0, y: 0, angle: 0, speed: 0, steer: 0.35 * Math.sin(turn * 2) }, look.color, p, 1, look.body ?? null);
}

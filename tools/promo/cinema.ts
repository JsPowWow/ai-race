// «Как в кино» поверх картинки игры: блики фар из кабины, анаморфные полосы от ярких огней, смаз-склейка «вжик».
// Только для трейлера: игра рисует чистую картинку, а здесь — то, что добавила бы настоящая камера и объектив.
import { project, type View } from '../../engine/draw/cockpit/camera.ts';
import { CAR } from '../../engine/world/car.ts';
import { VEHICLES, type TrafficSpot } from '../../engine/world/traffic.ts';

type Vehicle = { x: number; y: number; angle: number; length: number; width: number; braking?: boolean };

/** Машины сцены как «коробки со светом»: своя, соперники и поток */
export function vehiclesOf(cars: { x: number; y: number; angle: number; done?: boolean; controls?: { brake: number } }[], traffic: TrafficSpot[] | null): Vehicle[] {
  const out: Vehicle[] = cars.filter((c) => !c.done).map((c) => ({ x: c.x, y: c.y, angle: c.angle, length: CAR.length, width: CAR.width, braking: (c.controls?.brake ?? 0) > 0.5 }));
  for (const o of traffic ?? []) out.push({ x: o.x, y: o.y, angle: o.angle, length: VEHICLES[o.kind].length, width: VEHICLES[o.kind].width });
  return out;
}

/**
 * Блики фар из кабины: к камере машина повёрнута носом — две белые звезды с лучом вбок,
 * задом — красные огни с мягким ореолом (на тормозе ярче). strength — сколько света в этом мире (ночью 1, днём мало)
 */
export function drawFlares(ctx: CanvasRenderingContext2D, v: View, cars: Vehicle[], strength: number): void {
  if (strength <= 0.02) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const c of cars) {
    const dx = c.x - v.x, dy = c.y - v.y, d = Math.hypot(dx, dy);
    if (d < 30 || d > 900) continue;
    const cos = Math.cos(c.angle), sin = Math.sin(c.angle);
    const facing = (cos * dx + sin * dy) / d < -0.2; // нос к камере
    const end = facing ? c.length / 2 : -c.length / 2;
    const fade = Math.min(1, (900 - d) / 300) * strength;
    for (const side of [-1, 1]) {
      const lx = c.x + cos * end - sin * side * c.width * 0.34, ly = c.y + sin * end + cos * side * c.width * 0.34;
      const p = project(v, lx, ly, facing ? 7 : 8);
      if (!p || p.y > v.horizon + 2000) continue;
      const s = Math.min(3, v.focal / p.f);
      if (facing) star(ctx, p.x, p.y, s, fade);
      else tailGlow(ctx, p.x, p.y, s, fade * (c.braking ? 1.5 : 0.8));
    }
  }
  ctx.restore();
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, k: number): void {
  const r = 26 * s;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgb(255 255 255 / ${0.95 * k})`); g.addColorStop(0.2, `rgb(210 235 255 / ${0.45 * k})`); g.addColorStop(1, 'rgb(120 170 255 / 0)');
  ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  // луч вбок — как у широкоформатного объектива
  const len = 220 * s, h = Math.max(1.2, 2.4 * s);
  const l = ctx.createLinearGradient(x - len, 0, x + len, 0);
  l.addColorStop(0, 'rgb(90 150 255 / 0)'); l.addColorStop(0.5, `rgb(200 225 255 / ${0.6 * k})`); l.addColorStop(1, 'rgb(90 150 255 / 0)');
  ctx.fillStyle = l; ctx.fillRect(x - len, y - h / 2, len * 2, h);
}

function tailGlow(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, k: number): void {
  const r = 18 * s;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgb(255 120 110 / ${Math.min(1, 0.8 * k)})`); g.addColorStop(0.3, `rgb(255 30 40 / ${0.35 * k})`); g.addColorStop(1, 'rgb(255 0 20 / 0)');
  ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/**
 * Анаморфные полосы: яркое (фары, искры, неон) тянется тонкой синеватой линией через кадр.
 * Хитрость: сжать яркие места по ширине в 48 раз и растянуть обратно — каждый огонь размазывается вбок
 */
const thin = Object.assign(document.createElement('canvas'), { width: 40, height: 270 });
const tctx = thin.getContext('2d')!;
export function streaks(ctx: CanvasRenderingContext2D, bright: HTMLCanvasElement, W: number, H: number, amount: number): void {
  if (amount <= 0.02) return;
  tctx.globalCompositeOperation = 'source-over';
  tctx.clearRect(0, 0, thin.width, thin.height);
  tctx.filter = 'brightness(0.55) contrast(4)';
  tctx.drawImage(bright, 0, 0, thin.width, thin.height);
  tctx.filter = 'none';
  tctx.globalCompositeOperation = 'multiply'; // холодный оттенок полос
  tctx.fillStyle = 'rgb(120 170 255)'; tctx.fillRect(0, 0, thin.width, thin.height);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = amount;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(thin, 0, 0, W, H);
  ctx.restore();
}

/**
 * Склейка «вжик»: последние кадры старой сцены и первые новой смазаны вбок — будто камеру рванули.
 * k — сила (0…1), dir — куда рвануло
 */
export function whip(dst: CanvasRenderingContext2D, src: HTMLCanvasElement, k: number, dir: number): void {
  const len = 260 * k * k, taps = 9;
  dst.save();
  dst.drawImage(src, 0, 0);
  for (let i = 1; i <= taps; i++) {
    dst.globalAlpha = 0.5 / (1 + i * 0.4);
    dst.drawImage(src, dir * len * (i / taps), 0);
    dst.drawImage(src, -dir * len * 0.4 * (i / taps), 0);
  }
  dst.restore();
}

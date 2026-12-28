// Небо и горизонт для вида из машины в трейлере. Движок рисует вместо неба стену фотостудии;
// в трейлере небо делаем прозрачным и подкладываем под кадр панораму мира: облака, луну, солнце,
// горы, город. Панорама — кольцо на 360°, рисуется один раз на мир и при повороте камеры
// просто едет вбок: дёшево, как задник в театре.
import { mulberry32, hashString } from '../../engine/core/utils.ts';
import type { WorldName } from './worlds.ts';

/** Пикселей панорамы на радиан поворота — как у камеры с обзором 90° на 1920 px */
const BASE = 960;
const PW = Math.round(Math.PI * 2 * BASE), PH = 620;

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const cache = new Map<WorldName, HTMLCanvasElement>();

function grad(c: Ctx2D, stops: [number, string][], y0 = 0, y1 = PH): CanvasGradient {
  const g = c.createLinearGradient(0, y0, 0, y1);
  for (const [k, col] of stops) g.addColorStop(k, col);
  return g;
}

/** Хребет: ломаная от края до края кольца, концы сходятся — без шва */
function ridge(r: () => number, base: number, amp: number, step: number, rough = 0.5): number[] {
  const n = Math.ceil(PW / step), pts: number[] = [];
  let h = 0, v = 0;
  for (let i = 0; i < n; i++) { v = v * 0.7 + (r() - 0.5) * rough; h = h * 0.85 + v; pts.push(h); }
  // убрать разрыв на шве: плавно сводим конец к началу
  const d = pts[n - 1] - pts[0];
  const max = Math.max(...pts.map(Math.abs)) || 1;
  return pts.map((p, i) => base - ((p - (d * i) / n) / max) * amp);
}
function fillRidge(c: Ctx2D, ys: number[], step: number, style: string | CanvasGradient): void {
  c.fillStyle = style;
  c.beginPath(); c.moveTo(0, PH);
  ys.forEach((y, i) => c.lineTo(i * step, y));
  c.lineTo(PW, ys[0]); c.lineTo(PW, PH); c.closePath(); c.fill();
}
function stars(c: Ctx2D, r: () => number, n: number, top: number, bottom: number): void {
  for (let i = 0; i < n; i++) {
    const x = r() * PW, y = top + Math.pow(r(), 1.6) * (bottom - top), s = r();
    c.fillStyle = `rgb(255 255 255 / ${0.3 + 0.7 * s * (1 - y / bottom)})`;
    c.fillRect(x, y, s > 0.93 ? 2.6 : 1.4, s > 0.93 ? 2.6 : 1.4);
  }
}
function disc(c: Ctx2D, x: number, y: number, r: number, core: string, glow: string, reach: number): void {
  const g = c.createRadialGradient(x, y, r * 0.6, x, y, r * reach);
  g.addColorStop(0, glow); g.addColorStop(1, 'rgb(0 0 0 / 0)');
  c.fillStyle = g; c.fillRect(x - r * reach, y - r * reach, r * reach * 2, r * reach * 2);
  c.fillStyle = core; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
}
function cloud(c: Ctx2D, r: () => number, x: number, y: number, w: number, light: string, shade: string): void {
  // облако: ком пухлых кругов, низ в тени
  const puffs = 7 + Math.floor(r() * 6);
  for (const [col, dy] of [[shade, 6], [light, 0]] as const) {
    c.fillStyle = col;
    const rr = mulberry32(hashString(`${x}|${y}`));
    for (let i = 0; i < puffs; i++) {
      const px = x + (rr() - 0.5) * w, py = y - rr() * w * 0.16, s = w * (0.1 + rr() * 0.14);
      c.beginPath(); c.ellipse(px, py + dy, s, s * 0.62, 0, 0, Math.PI * 2); c.fill();
    }
  }
}
/** Город силуэтом: дома-прямоугольники с огнями окон и вывесками */
function skyline(c: Ctx2D, r: () => number, base: number, hMin: number, hMax: number, body: string, lights: string[], density: number, signs: boolean): void {
  let x = 0;
  while (x < PW) {
    const w = 40 + r() * 120, h = hMin + Math.pow(r(), 1.8) * (hMax - hMin), top = base - h;
    c.fillStyle = body; c.fillRect(x, top, w + 1, h + 1);
    if (r() < 0.3) c.fillRect(x + w * 0.45, top - 30 - r() * 50, 3, 80); // антенна
    if (r() < 0.25) { c.fillStyle = '#ff3040'; c.fillRect(x + w * 0.45 - 1, top - 34, 5, 5); }
    for (let wy = top + 10; wy < base - 8; wy += 12) {
      for (let wx = x + 6; wx < x + w - 6; wx += 10) {
        if (r() < density) { c.fillStyle = lights[Math.floor(r() * lights.length)]; c.fillRect(wx, wy, 5, 6); }
      }
    }
    if (signs && r() < 0.35) {
      const col = lights[Math.floor(r() * lights.length)];
      c.save(); c.shadowColor = col; c.shadowBlur = 18; c.fillStyle = col;
      c.fillRect(x + 8, top + 18 + r() * Math.max(10, h * 0.4), w - 16, 6 + r() * 6);
      c.restore();
    }
    x += w + r() * 14;
  }
}
function firs(c: Ctx2D, r: () => number, base: number, color: string, n: number, hMax: number): void {
  c.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const x = r() * PW, h = hMax * (0.4 + r() * 0.6), w = h * 0.38;
    c.beginPath(); c.moveTo(x, base - h); c.lineTo(x + w, base + 2); c.lineTo(x - w, base + 2); c.closePath(); c.fill();
  }
}

function paint(world: WorldName): HTMLCanvasElement {
  const cv = Object.assign(document.createElement('canvas'), { width: PW, height: PH });
  const c = cv.getContext('2d')!;
  const r = mulberry32(hashString(`небо ${world}`));
  const H = PH; // горизонт — нижний край панорамы
  if (world === 'neon' || world === 'night') {
    const neon = world === 'neon';
    c.fillStyle = grad(c, neon
      ? [[0, '#05020f'], [0.55, '#1c0838'], [0.85, '#5a1060'], [1, '#ff3fa8']]
      : [[0, '#02040a'], [0.6, '#0a1428'], [0.9, '#1f2c44'], [1, '#c47a3a']]);
    c.fillRect(0, 0, PW, H);
    stars(c, r, 700, 0, H * 0.75);
    disc(c, PW * 0.18, H * 0.3, 58, neon ? '#ffe9f6' : '#f4f1e4', neon ? 'rgb(255 120 220 / 0.35)' : 'rgb(220 230 255 / 0.22)', 6);
    disc(c, PW * 0.68, H * 0.38, 40, neon ? '#fff2d0' : '#f4f1e4', 'rgb(255 160 200 / 0.22)', 5);
    skyline(c, r, H, 60, 300, neon ? '#2a0f4a' : '#0d1626', neon ? ['#5ff4ff', '#ff4fd8', '#ffd84a'] : ['#ffcf7a', '#ffe7b0'], 0.12, false);
    skyline(c, r, H, 40, 230, neon ? '#110520' : '#060a12', neon ? ['#5ff4ff', '#ff2bd6', '#fffb8a', '#7a5cff'] : ['#ffc86a', '#ffeeb8'], 0.22, neon);
    c.fillStyle = grad(c, [[0, 'rgb(0 0 0 / 0)'], [1, neon ? 'rgb(255 60 180 / 0.35)' : 'rgb(255 150 70 / 0.25)']], H * 0.75, H);
    c.fillRect(0, H * 0.75, PW, H * 0.25);
  } else if (world === 'winter') {
    c.fillStyle = grad(c, [[0, '#56708f'], [0.6, '#a3b8cc'], [1, '#dbe5ee']]);
    c.fillRect(0, 0, PW, H);
    disc(c, PW * 0.4, H * 0.55, 46, 'rgb(255 250 235 / 0.9)', 'rgb(255 245 220 / 0.45)', 7);
    for (let i = 0; i < 26; i++) cloud(c, r, r() * PW, H * (0.15 + r() * 0.4), 300 + r() * 500, 'rgb(240 245 250 / 0.75)', 'rgb(170 185 205 / 0.6)');
    const far = ridge(r, H - 150, 170, 24, 0.9);
    // вершины в снегу, ниже — сизые склоны
    fillRidge(c, far, 24, grad(c, [[0, '#ffffff'], [0.32, '#eef3f8'], [0.42, '#8197ae'], [1, '#5f748a']], H - 330, H));
    // тени на склонах — полосы потемнее
    const near = ridge(r, H - 60, 90, 18, 0.7);
    fillRidge(c, near, 18, grad(c, [[0, '#f4f8fb'], [0.3, '#dbe4ec'], [0.55, '#7d92a6'], [1, '#6a7f93']], H - 160, H));
    firs(c, r, H, '#24423e', 900, 46);
    firs(c, r, H, '#1a312e', 500, 30);
  } else if (world === 'desert') {
    c.fillStyle = grad(c, [[0, '#2a1640'], [0.35, '#7a2f5a'], [0.65, '#e85a3a'], [0.88, '#ffa54a'], [1, '#ffe08a']]);
    c.fillRect(0, 0, PW, H);
    stars(c, r, 120, 0, H * 0.25);
    disc(c, PW * 0.08, H * 0.86, 150, '#fff3c0', 'rgb(255 200 90 / 0.55)', 4.5);
    disc(c, PW * 0.58, H * 0.86, 120, '#fff0b0', 'rgb(255 190 80 / 0.5)', 4.5);
    for (let i = 0; i < 18; i++) {
      const x = r() * PW, y = H * (0.25 + r() * 0.45), w = 500 + r() * 700;
      c.fillStyle = `rgb(255 150 110 / ${0.18 + r() * 0.2})`;
      c.beginPath(); c.ellipse(x, y, w / 2, 8 + r() * 10, 0, 0, Math.PI * 2); c.fill();
    }
    // столовые горы: плоские вершины, крутые бока
    const mesas = (base: number, col: string, n: number, hMax: number) => {
      c.fillStyle = col;
      for (let i = 0; i < n; i++) {
        const x = r() * PW, w = 160 + r() * 420, h = hMax * (0.35 + r() * 0.65), cap = w * (0.4 + r() * 0.3);
        c.beginPath(); c.moveTo(x - w / 2, base); c.lineTo(x - cap / 2, base - h); c.lineTo(x + cap / 2, base - h); c.lineTo(x + w / 2, base); c.closePath(); c.fill();
      }
    };
    mesas(H, '#a24a3a', 22, 210);
    mesas(H, '#6a2a22', 16, 130);
    c.fillStyle = grad(c, [[0, 'rgb(255 200 120 / 0)'], [1, 'rgb(255 210 140 / 0.55)']], H * 0.7, H);
    c.fillRect(0, H * 0.7, PW, H * 0.3);
  } else if (world === 'autumn') {
    c.fillStyle = grad(c, [[0, '#4d6f9e'], [0.55, '#c99aa0'], [0.85, '#f6c48e'], [1, '#ffe2b4']]);
    c.fillRect(0, 0, PW, H);
    disc(c, PW * 0.3, H * 0.78, 70, '#fff3d6', 'rgb(255 210 150 / 0.5)', 6);
    for (let i = 0; i < 34; i++) cloud(c, r, r() * PW, H * (0.12 + r() * 0.5), 260 + r() * 480, 'rgb(255 232 214 / 0.85)', 'rgb(170 130 160 / 0.6)');
    fillRidge(c, ridge(r, H - 110, 80, 30, 0.6), 30, '#9a7f9e');
    fillRidge(c, ridge(r, H - 55, 55, 22, 0.6), 22, '#8a6448');
    // рыжий лес по ближним холмам
    for (let i = 0; i < 1400; i++) {
      const x = r() * PW, y = H - r() * 50, s = 6 + r() * 10;
      c.fillStyle = ['#b8501c', '#d9861e', '#9a3a16', '#e0aa2a', '#6e4a2a'][Math.floor(r() * 5)];
      c.beginPath(); c.arc(x, y, s, 0, Math.PI * 2); c.fill();
    }
  } else {
    c.fillStyle = grad(c, [[0, '#3f86d6'], [0.7, '#9fcbef'], [1, '#e6f3fb']]);
    c.fillRect(0, 0, PW, H);
    for (let i = 0; i < 30; i++) cloud(c, r, r() * PW, H * (0.15 + r() * 0.5), 260 + r() * 460, 'rgb(255 255 255 / 0.95)', 'rgb(200 215 232 / 0.85)');
    fillRidge(c, ridge(r, H - 90, 70, 28, 0.6), 28, '#9db8a8');
    fillRidge(c, ridge(r, H - 40, 40, 20, 0.6), 20, '#6f9a6a');
  }
  return cv;
}

/**
 * Подложить небо под уже нарисованный вид из машины (небо там прозрачное).
 * v — камера: куда смотрит (angle), сколько пикселей на радиан (focal), где горизонт.
 */
export function skyUnder(c: CanvasRenderingContext2D, v: { angle: number; focal: number; horizon: number; cx: number }, world: WorldName, width: number): void {
  let pano = cache.get(world);
  if (!pano) cache.set(world, (pano = paint(world)));
  const s = v.focal / BASE, w = PW * s, h = PH * s;
  // направление angle — посередине экрана; кольцо повторяется каждые 360°
  let x0 = v.cx - v.angle * v.focal;
  x0 = ((x0 % w) + w) % w - w;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'destination-over';
  for (let x = x0; x < width; x += w) c.drawImage(pano, x, v.horizon + 2 - h, w, h);
  // выше панорамы — цвет её верха
  if (v.horizon + 2 - h > 0) { c.fillStyle = topColor(pano); c.fillRect(0, 0, width, v.horizon + 2 - h + 1); }
  c.restore();
}
const tops = new WeakMap<HTMLCanvasElement, string>();
function topColor(pano: HTMLCanvasElement): string {
  let col = tops.get(pano);
  if (!col) {
    const d = pano.getContext('2d')!.getImageData(5, 1, 1, 1).data;
    tops.set(pano, (col = `rgb(${d[0]} ${d[1]} ${d[2]})`));
  }
  return col;
}

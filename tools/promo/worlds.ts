// Миры трейлера: та же игрушечная трасса, но в другой обстановке — ночной неоновый город под дождём,
// снежная зима, закатная пустыня, осень, солнечный день. Мир — это набор CSS-переменных холста
// (их читает readPalette() движка) плюс погода поверх кадра и свой цвет «как в кино».
import { readPalette } from '../../engine/draw/render.ts';
import { mulberry32, hashString } from '../../engine/core/utils.ts';

export type Weather = 'rain' | 'snow' | 'dust' | 'leaves' | 'none';
export type World = {
  theme: 'dark' | 'light';
  vars: Record<string, string>;
  weather: Weather;
  /** soft-light поверх кадра: от левого верхнего угла к правому нижнему */
  grade: [string, string];
  /** свечение ярких мест: ночью сильнее, на светлом снегу почти нет — иначе всё белеет */
  glow: number;
};

const neon: World = {
  theme: 'dark', weather: 'rain', glow: 0.75,
  grade: ['rgb(0 200 255 / 0.5)', 'rgb(255 40 200 / 0.5)'],
  vars: {
    '--board': '#07060d', '--road': '#17171f', '--road-edge': '#0c0c12', '--marking': 'rgb(80 240 255 / 0.9)',
    '--kerb': '#ff2bd6', '--kerb-2': '#20113a', '--skid': 'rgb(0 0 0 / 0.6)',
    '--tree': '#0a2a30', '--tree-2': '#0f4a4c', '--tree-warm': '#3b1a52', '--tree-cool': '#0b3a5a', '--bush': '#0c3438',
    '--house': '#2c2548', '--roof': '#3b2f66', '--roof-2': '#211b3e', '--panel': '#232842', '--window': '#5ff4ff',
    '--water': '#160c34', '--water-edge': '#2c1d52', '--bank': '#181530', '--soil': '#1a1328', '--pad': '#1a1a28', '--stand': '#2a2a3e',
    '--lamp': '#9cfaff', '--headlight': 'rgb(150 240 255 / 0.32)', '--brake-glow': 'rgb(255 40 120 / 0.55)',
    '--sky': '#04020c', '--sky-2': '#2a0f3e', '--sky-glow': '#ff2bd6', '--vignette': 'rgb(0 0 0 / 0.5)',
    '--traffic': '#8890b8', '--bill': '#120a24', '--crowd-1': '#ff2bd6', '--crowd-2': '#7a5cff', '--crowd-3': '#20f0d0',
  },
};

const winter: World = {
  theme: 'light', weather: 'snow', glow: 0.15,
  grade: ['rgb(120 170 230 / 0.55)', 'rgb(200 220 255 / 0.4)'],
  vars: {
    '--board': '#eef2f6', '--road': '#5a6069', '--road-edge': '#474c54', '--marking': 'rgb(255 255 255 / 0.9)',
    '--skid': 'rgb(40 50 60 / 0.3)',
    '--tree': '#1b3934', '--tree-2': '#2c544b', '--tree-warm': '#465a4e', '--tree-cool': '#23455a', '--bush': '#c9d6de',
    '--house': '#f4efe6', '--roof': '#f3f7fb', '--roof-2': '#c3cfda', '--panel': '#ccd4dd', '--window': '#ffc65a',
    '--water': '#cfe3ee', '--water-edge': '#ffffff', '--bank': '#e2e9ef', '--soil': '#d5dde5', '--pad': '#9aa2ab', '--stand': '#e4e8ec',
    '--sky': '#b9c9d8', '--sky-2': '#e9f0f6', '--sky-glow': '#ffffff', '--headlight': 'rgb(255 244 214 / 0.18)',
  },
};

const desert: World = {
  theme: 'light', weather: 'dust', glow: 0.35,
  grade: ['rgb(255 170 60 / 0.6)', 'rgb(200 60 40 / 0.45)'],
  vars: {
    '--board': '#d8a066', '--road': '#5a463b', '--road-edge': '#46362d', '--marking': 'rgb(255 240 210 / 0.85)',
    '--kerb': '#c2401c', '--kerb-2': '#f3e2c4', '--skid': 'rgb(70 40 20 / 0.35)',
    '--tree': '#6a6a2c', '--tree-2': '#8c8a3a', '--tree-warm': '#a8782c', '--tree-cool': '#58683a', '--bush': '#8e783c',
    '--house': '#ebc898', '--roof': '#c8683a', '--roof-2': '#9a4c2a', '--panel': '#dbb088', '--window': '#4a3656',
    '--water': '#33a6a4', '--water-edge': '#f0d8a4', '--bank': '#c48a52', '--soil': '#a46c3c', '--pad': '#a8866a', '--stand': '#e0c69c',
    '--sky': '#ff8a3a', '--sky-2': '#ffd28a', '--sky-glow': '#fff0c0',
  },
};

const autumn: World = {
  theme: 'light', weather: 'leaves', glow: 0.25,
  grade: ['rgb(255 190 110 / 0.55)', 'rgb(120 60 140 / 0.35)'],
  vars: {
    '--board': '#b7a272', '--road': '#4f4d4c', '--road-edge': '#3d3b3a',
    '--tree': '#9c3e1a', '--tree-2': '#d0751c', '--tree-warm': '#d4a51e', '--tree-cool': '#6e2618', '--bush': '#8a461c',
    '--house': '#efe5d3', '--roof': '#6c3a2a', '--roof-2': '#4a281c', '--panel': '#d8cfc0', '--window': '#6f8fa6',
    '--water': '#4c7a80', '--water-edge': '#cdb98a', '--bank': '#998a4e', '--soil': '#6e5032',
    '--sky': '#e8b484', '--sky-2': '#f6dcc0', '--sky-glow': '#fff4e0',
  },
};

const day: World = { theme: 'light', weather: 'none', glow: 0, grade: ['rgb(255 236 180 / 0.6)', 'rgb(255 190 120 / 0.35)'], vars: {} };
const night: World = { theme: 'dark', weather: 'none', glow: 0.55, grade: ['rgb(40 110 140 / 0.55)', 'rgb(255 150 70 / 0.45)'], vars: {} };

export const WORLDS = { neon, winter, desert, autumn, day, night };
export type WorldName = keyof typeof WORLDS;

const CLEAR_SKY = ['--sky', '--sky-2', '--sky-glow'];
let current: World | null = null;
/** Переключить обстановку: тема, переменные холста, палитра движка */
export function useWorld(name: WorldName): World {
  const w = WORLDS[name];
  if (w === current) return w;
  const root = document.documentElement;
  for (const k of Object.keys(current?.vars ?? {})) root.style.removeProperty(k);
  root.dataset.theme = w.theme;
  for (const [k, v] of Object.entries(w.vars)) root.style.setProperty(k, v);
  // вместо стены фотостудии — прозрачно: под кадр ляжет панорама неба (sky.ts)
  for (const k of CLEAR_SKY) root.style.setProperty(k, 'rgb(0 0 0 / 0)');
  current = w;
  readPalette();
  return w;
}

// ── погода: частицы в экранных координатах, перед объективом ──
type Drop = { x: number; y: number; z: number; s: number; a: number };
const rnd = mulberry32(hashString('погода трейлера'));
let drops: Drop[] = [];
let kind: Weather = 'none';
function seed(w: Weather, W: number, H: number): void {
  kind = w;
  const n = w === 'rain' ? 340 : w === 'snow' ? 420 : w === 'dust' ? 160 : w === 'leaves' ? 46 : 0;
  drops = Array.from({ length: n }, () => ({ x: rnd() * W, y: rnd() * H, z: 0.3 + rnd() * 0.7, s: rnd(), a: rnd() * Math.PI * 2 }));
}

/**
 * Погода поверх кадра. top — вид сверху (капли и снег летят в камеру сверху, их сносит ветром),
 * иначе вид из машины: всё летит навстречу от точки схода у горизонта. pace — скорость (рапид — меньше).
 */
export function drawWeather(ctx: CanvasRenderingContext2D, w: World, W: number, H: number, top: boolean, pace = 1, speed = 1): void {
  if (w.weather === 'none') return;
  if (kind !== w.weather) seed(w.weather, W, H);
  const vx = W / 2, vy = H * 0.42; // точка схода для вида из машины
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineCap = 'round';
  for (const d of drops) {
    if (w.weather === 'rain') {
      // дождь: косые штрихи; из кабины — разлетаются от горизонта
      let dx = -6 * d.z, dy = 46 * d.z;
      if (!top) { const ox = d.x - vx, oy = d.y - vy, l = Math.hypot(ox, oy) || 1; dx = (ox / l) * 30 * d.z * speed + dx * 0.4; dy = (oy / l) * 30 * d.z * speed + dy * 0.6; }
      ctx.strokeStyle = `rgb(200 240 255 / ${0.12 + 0.28 * d.z})`; ctx.lineWidth = 1 + 1.6 * d.z;
      ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x + dx * 1.3, d.y + dy * 1.3); ctx.stroke();
      d.x += dx * pace; d.y += dy * pace;
    } else if (w.weather === 'snow') {
      const r = 1.2 + 4.2 * d.z * d.z;
      let dx = (Math.sin(d.a) * 1.6 + 2.2) * d.z, dy = (2.2 + 3.5 * d.z);
      if (!top) { const ox = d.x - vx, oy = d.y - vy, l = Math.hypot(ox, oy) || 1; dx = (ox / l) * 9 * d.z * speed * (0.3 + l / W) + dx * 0.3; dy = (oy / l) * 9 * d.z * speed * (0.3 + l / W) + dy * 0.4; }
      ctx.fillStyle = `rgb(255 255 255 / ${0.45 + 0.5 * d.z})`;
      ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, Math.PI * 2); ctx.fill();
      d.x += dx * pace; d.y += dy * pace; d.a += 0.05 * pace;
    } else if (w.weather === 'dust') {
      // песок: тёплые пылинки и длинные струйки, их несёт ветром вбок
      const len = 20 + 90 * d.z;
      ctx.strokeStyle = `rgb(255 214 150 / ${0.06 + 0.16 * d.z})`; ctx.lineWidth = 1 + 3 * d.z * d.s;
      ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - len, d.y - len * 0.08); ctx.stroke();
      d.x += (14 + 22 * d.z) * pace; d.y += Math.sin(d.a) * 1.2 * pace; d.a += 0.04 * pace;
    } else {
      // листья: кружатся и падают
      const sz = 7 + 12 * d.z;
      ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.a); ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(d.a * 1.7)));
      ctx.fillStyle = `hsl(${12 + d.s * 34} 85% ${40 + d.s * 16}% / 0.9)`;
      ctx.beginPath(); ctx.ellipse(0, 0, sz, sz * 0.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      d.x += (3 + Math.sin(d.a) * 3) * d.z * pace + (top ? 0 : (d.x - vx) / W * 8 * speed * pace);
      d.y += (2 + 2.5 * d.z) * pace; d.a += 0.07 * pace;
    }
    // вылетела за кадр — вернуть с другой стороны
    if (d.y > H + 60 || d.x > W + 120 || d.x < -120 || d.y < -60) {
      if (top || w.weather === 'dust' || w.weather === 'leaves') {
        if (w.weather === 'dust') { d.x = -100; d.y = rnd() * H; } else { d.x = rnd() * W * 1.1 - W * 0.05; d.y = -40; }
      } else { d.x = vx + (rnd() - 0.5) * W * 0.5; d.y = vy + (rnd() - 0.5) * H * 0.3; }
      d.z = 0.3 + rnd() * 0.7;
    }
  }
  if (w.weather === 'dust') {
    // марево у горизонта
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgb(255 180 90 / 0.22)'); g.addColorStop(0.5, 'rgb(255 200 120 / 0.05)'); g.addColorStop(1, 'rgb(255 160 80 / 0.12)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else if (w.weather === 'rain') {
    ctx.fillStyle = 'rgb(20 30 60 / 0.12)'; ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

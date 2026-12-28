// Мозг машины крупным планом: настоящие веса и сигналы, слои нейронов в объёме, волна от сенсоров к кнопкам.
// Рисует поверх кадра (под ним — машина в расфокусе). Камера облетает сеть; на удар сердца по связям бежит волна.
import { brainSizes, inputLabels, sensorsOf, BUTTONS, type Brain } from '../../engine/net/brain.ts';

/** Сигналы всех слоёв: как вариант «Плавный» (student/think.js) — tanh(2z) внутри, сигмоида(3z) на выходе */
function activations(brain: Brain, inputs: readonly number[]): number[][] {
  const out = [inputs.slice()];
  brain.layers.forEach((layer, k) => {
    const prev = out[k], last = k === brain.layers.length - 1;
    out.push(layer.biases.map((b, j) => {
      let sum = 0;
      for (let i = 0; i < prev.length; i++) sum += prev[i] * layer.weights[i][j];
      return last ? 1 / (1 + Math.exp(-3 * (sum - b))) : Math.tanh(2 * (sum - b));
    }));
  });
  return out;
}

type P3 = { x: number; y: number; z: number };
type P2 = { x: number; y: number; s: number; depth: number };
/** Где стоит каждый нейрон: слои слева направо, нейроны слоя — по дуге, чуть уходящей вглубь */
function layout(sizes: number[]): P3[][] {
  const span = 560, L = sizes.length;
  return sizes.map((n, k) => {
    const gap = Math.min(96, 860 / Math.max(1, n - 1));
    return Array.from({ length: n }, (_, i) => {
      const u = n === 1 ? 0 : i / (n - 1) - 0.5;
      return { x: (k - (L - 1) / 2) * span, y: u * gap * (n - 1), z: Math.cos(u * Math.PI) * 90 - 45 };
    });
  });
}

/** Камера: смотрит на точку aim, с расстояния dist, повёрнута вокруг вертикали на yaw и чуть сверху (pitch) */
export type NetCam = { dist: number; yaw: number; pitch: number; aim: P3; focal: number };
/**
 * Живая сеть: time — часы сцены (с), flow — сколько импульсов бежит постоянно (0 — только волны от сердца),
 * speed — с какой скоростью они бегут, dust — пылинки в пространстве вокруг сети (видно, что камера летит),
 * lines — яркость самих связей (меньше — виднее импульсы), spark — размер импульса
 */
export type NetLife = { time: number; flow: number; speed?: number; dust?: number; lines?: number; spark?: number };

/** Пылинки: одни и те же при каждом запуске */
const DUST: P3[] = (() => {
  let s = 0x9e3779b9;
  const r = () => { s = (s ^ (s << 13)) >>> 0; s = (s ^ (s >>> 17)) >>> 0; s = (s ^ (s << 5)) >>> 0; return s / 4294967296; };
  return Array.from({ length: 420 }, () => ({ x: (r() - 0.5) * 3600, y: (r() - 0.5) * 2000, z: (r() - 0.5) * 2600 }));
})();
/** Свой ритм у каждой связи — импульсы не идут строем */
const phase = (k: number, i: number, j: number) => { const v = Math.sin(k * 127.1 + i * 311.7 + j * 74.7) * 43758.5453; return v - Math.floor(v); };

/**
 * Нарисовать сеть. waves — сколько секунд прошло с недавних ударов сердца (каждый пускает волну),
 * alpha — общая прозрачность (вход и выход сцены)
 */
export function drawNet(ctx: CanvasRenderingContext2D, W: number, H: number, brain: Brain, inputs: readonly number[],
  cam: NetCam, waves: readonly number[], font: string, alpha = 1, life: NetLife = { time: 0, flow: 0 }): void {
  const sizes = brainSizes(brain), acts = activations(brain, inputs), pos = layout(sizes);
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const project = (p: P3): P2 | null => {
    const x = p.x - cam.aim.x, y = p.y - cam.aim.y, z = p.z - cam.aim.z;
    const xr = x * cy - z * sy, zr = x * sy + z * cy;
    const yr = y * cp - zr * sp, zz = y * sp + zr * cp + cam.dist;
    if (zz < 40) return null;
    const s = cam.focal / zz;
    return { x: W / 2 + xr * s, y: H / 2 + yr * s, s, depth: zz };
  };
  const scr = pos.map((layer) => layer.map(project));
  // волна: фронт идёт по слоям, LAYERS_PER_S слоёв в секунду; у каждого слоя — вспышка, когда фронт рядом
  const LAYERS_PER_S = 5;
  const fronts = waves.map((w) => w * LAYERS_PER_S);
  const flashOf = (k: number) => fronts.reduce((m, f) => Math.max(m, Math.exp(-((f - k) ** 2) * 3)), 0);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  // связи: тёплые — «толкает», холодные — «тормозит»; толщина и яркость — сколько сигнала идёт по связи сейчас
  for (let k = 0; k < brain.layers.length; k++) {
    const w = brain.layers[k].weights, a = acts[k], flash = Math.max(flashOf(k), flashOf(k + 1));
    for (let i = 0; i < w.length; i++) {
      const p = scr[k][i];
      if (!p) continue;
      for (let j = 0; j < w[i].length; j++) {
        const q = scr[k + 1][j];
        if (!q) continue;
        const flow = Math.min(1, Math.abs(w[i][j] * a[i]));
        const base = 0.03 + 0.1 * Math.min(1, Math.abs(w[i][j]));
        const op = (base + (0.22 + 0.7 * flash) * flow + 0.06 * flash) * (life.lines ?? 1);
        if (op < 0.035) continue;
        ctx.strokeStyle = w[i][j] >= 0 ? `rgb(255 196 60 / ${op.toFixed(3)})` : `rgb(70 200 255 / ${op.toFixed(3)})`;
        ctx.lineWidth = (0.8 + 2.6 * flow) * Math.sqrt((p.s + q.s) / 2);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      }
    }
  }
  // импульсы: по сильным связям бегут светящиеся точки — там, где сейчас фронт волны
  for (const f of fronts) {
    const k = Math.floor(f), u = f - k;
    if (k < 0 || k >= brain.layers.length) continue;
    const w = brain.layers[k].weights, a = acts[k];
    for (let i = 0; i < w.length; i++) {
      const p = scr[k][i];
      if (!p) continue;
      for (let j = 0; j < w[i].length; j++) {
        const q = scr[k + 1][j], flow = Math.abs(w[i][j] * a[i]);
        if (!q || flow < 0.12) continue;
        const x = p.x + (q.x - p.x) * u, y = p.y + (q.y - p.y) * u, r = (5 + 10 * Math.min(1, flow)) * Math.sqrt(p.s + (q.s - p.s) * u);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
        const warm = w[i][j] >= 0;
        g.addColorStop(0, warm ? 'rgb(255 245 200 / 0.95)' : 'rgb(210 245 255 / 0.95)');
        g.addColorStop(0.3, warm ? 'rgb(255 170 40 / 0.5)' : 'rgb(60 190 255 / 0.5)');
        g.addColorStop(1, 'rgb(0 0 0 / 0)');
        ctx.fillStyle = g; ctx.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
      }
    }
  }
  // постоянный поток: по каждой связи, где идёт сигнал, бегут импульсы — чем сильнее сигнал, тем чаще и ярче
  if (life.flow > 0) {
    const speed = life.speed ?? 1.6;
    for (let k = 0; k < brain.layers.length; k++) {
      const w = brain.layers[k].weights, a = acts[k];
      for (let i = 0; i < w.length; i++) {
        const p = scr[k][i];
        if (!p) continue;
        for (let j = 0; j < w[i].length; j++) {
          const q = scr[k + 1][j], flow = Math.min(1, Math.abs(w[i][j] * a[i]));
          if (!q || flow < 0.06) continue;
          const warm = w[i][j] >= 0, n = flow > 0.5 ? 2 : 1;
          for (let m = 0; m < n; m++) {
            const u = (life.time * speed * (0.55 + flow) + phase(k, i, j) + m / n) % 1;
            const tail = 0.16 + 0.1 * flow, u0 = Math.max(0, u - tail);
            const hx = p.x + (q.x - p.x) * u, hy = p.y + (q.y - p.y) * u, tx = p.x + (q.x - p.x) * u0, ty = p.y + (q.y - p.y) * u0;
            const s2 = Math.sqrt(p.s + (q.s - p.s) * u) * (life.spark ?? 1), op = Math.min(1, (0.35 + 0.65 * flow) * life.flow);
            const g = ctx.createLinearGradient(tx, ty, hx, hy);
            g.addColorStop(0, 'rgb(0 0 0 / 0)');
            g.addColorStop(1, warm ? `rgb(255 225 150 / ${op})` : `rgb(170 235 255 / ${op})`);
            ctx.strokeStyle = g; ctx.lineWidth = (2 + 4 * flow) * s2;
            ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
            const r = (4 + 7 * flow) * s2;
            const h = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 2.5);
            h.addColorStop(0, `rgb(255 255 255 / ${op})`); h.addColorStop(0.35, warm ? `rgb(255 170 40 / ${0.5 * op})` : `rgb(60 190 255 / ${0.5 * op})`); h.addColorStop(1, 'rgb(0 0 0 / 0)');
            ctx.fillStyle = h; ctx.fillRect(hx - r * 2.5, hy - r * 2.5, r * 5, r * 5);
          }
        }
      }
    }
  }
  // пылинки: ближние крупнее и быстрее уплывают — так видно глубину и полёт камеры
  if (life.dust) {
    for (const d of DUST) {
      const p = project(d);
      if (!p || p.x < -20 || p.x > W + 20 || p.y < -20 || p.y > H + 20) continue;
      const r = Math.min(6, 2.2 * p.s), op = Math.min(0.5, 0.9 * p.s) * life.dust;
      ctx.fillStyle = `rgb(200 220 255 / ${op.toFixed(3)})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  // нейроны: чем сильнее сигнал, тем ярче ядро; в миг волны — вспышка
  const nodes: { p: P2; v: number; k: number; i: number }[] = [];
  scr.forEach((layer, k) => layer.forEach((p, i) => { if (p) nodes.push({ p, v: acts[k][i], k, i }); }));
  nodes.sort((m, n) => n.p.depth - m.p.depth);
  for (const { p, v, k } of nodes) {
    const beat = life.flow ? 0.25 * life.flow * Math.max(0, Math.sin(life.time * (9 + k * 2.3) + p.x * 0.01)) : 0;
    const glow = Math.min(1, Math.abs(v)) * 0.7 + flashOf(k) * 0.6 + beat, r = 16 * p.s;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.2);
    const hot = v >= 0;
    g.addColorStop(0, `rgb(255 255 255 / ${Math.min(1, 0.25 + glow)})`);
    g.addColorStop(0.28, hot ? `rgb(255 200 70 / ${0.15 + 0.6 * glow})` : `rgb(90 210 255 / ${0.15 + 0.6 * glow})`);
    g.addColorStop(1, 'rgb(0 0 0 / 0)');
    ctx.fillStyle = g; ctx.fillRect(p.x - r * 3.2, p.y - r * 3.2, r * 6.4, r * 6.4);
  }
  ctx.globalCompositeOperation = 'source-over';
  // ободки нейронов — чтобы сеть читалась как схема, а не туман
  for (const { p } of nodes) {
    ctx.strokeStyle = 'rgb(255 255 255 / 0.55)'; ctx.lineWidth = Math.max(1, 2 * p.s);
    ctx.beginPath(); ctx.arc(p.x, p.y, 13 * p.s, 0, Math.PI * 2); ctx.stroke();
  }
  // подписи: входы слева — что видят сенсоры, выходы справа — кнопки и сила нажатия
  const last = sizes.length - 1, n = sensorsOf(sizes[0]);
  const inLabels = Number.isInteger(n) && n > 0 ? inputLabels(n) : [];
  ctx.textBaseline = 'middle';
  scr[0].forEach((p, i) => {
    if (!p || !inLabels[i]) return;
    ctx.font = `600 ${Math.round(18 * p.s)}px ${font}`; ctx.textAlign = 'right';
    ctx.fillStyle = 'rgb(255 255 255 / 0.55)';
    ctx.fillText(inLabels[i], p.x - 26 * p.s, p.y);
  });
  scr[last].forEach((p, i) => {
    if (!p || i >= BUTTONS.length) return;
    const v = acts[last][i], on = v > 0.5;
    ctx.textAlign = 'left';
    ctx.font = `700 ${Math.round(34 * p.s)}px ${font}`;
    ctx.fillStyle = on ? '#ffd60a' : 'rgb(255 255 255 / 0.75)';
    ctx.fillText(BUTTONS[i].toUpperCase(), p.x + 30 * p.s, p.y - 12 * p.s);
    // полоска силы нажатия
    const bw = 170 * p.s, bh = 9 * p.s, bx = p.x + 30 * p.s, by = p.y + 14 * p.s;
    ctx.fillStyle = 'rgb(255 255 255 / 0.18)'; ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = on ? '#ffd60a' : 'rgb(255 255 255 / 0.7)'; ctx.fillRect(bx, by, bw * v, bh);
    ctx.font = `600 ${Math.round(22 * p.s)}px ${font}`;
    ctx.fillStyle = 'rgb(255 255 255 / 0.8)';
    ctx.fillText(`${Math.round(v * 100)}%`, bx + bw + 10 * p.s, by + bh / 2);
  });
  ctx.restore();
}

/** Где на экране окажется нейрон (слой k, номер i) — чтобы камера могла в него влететь */
export function neuronAt(brain: Brain, k: number, i: number): P3 {
  return layout(brainSizes(brain))[k][i];
}

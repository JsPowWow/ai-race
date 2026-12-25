// Картинка нейросети: слои слева направо, цвет связи — знак веса, яркость — сила.
import { OUTPUT_LABELS, inputLabel, type Brain } from '../net/brain.ts';
import { cssColor as css } from './render.ts';

/** Что выбрано на схеме: связь i → j в слое k (вес) или нейрон j слоя k (порог) */
export type NetPick = { type: 'w'; k: number; i: number; j: number } | { type: 'b'; k: number; j: number };
/** Раскладка схемы: x каждого слоя, y каждого нейрона, радиус кружка — по ней страница понимает, куда щёлкнули */
export type NetLayout = { xs: number[]; ys: number[][]; r: number };
/** Ход мысли: активации нейронов по слоям (trace[k][i]) — чтобы нейроны «горели» */
export type Trace = (number[] | undefined)[];
/** Точка графика обучения (строка истории роя) */
/** Поколение на графике роста: сколько проехала лучшая, доехала ли, сколько машин доехали из скольких, что поменяли */
export type GrowthPoint = { gen: number; progressPct: number; finished: boolean; finishers: number; population?: number; changed?: string[]; ticks?: number };

/** Холст для рисования: без него (очень старый браузер) рисовать нечем */
function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d недоступен');
  return ctx;
}

/** selected — что выбрано, hover — что под курсором (подсвечиваем слабее) */
export function drawNetwork(canvas: HTMLCanvasElement, brain: Brain | null, trace: Trace | null = null, selected: NetPick | null = null, hover: NetPick | null = null): NetLayout | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr)) { canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); }
  const ctx = context2d(canvas);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  if (!brain) return null;

  const pos = css('--pos'), neg = css('--neg'), ink = css('--ink'), muted = css('--muted'), surface = css('--surface'), line = css('--line');
  const sizes = [brain.layers[0].weights.length, ...brain.layers.map((l) => l.biases.length)];
  const padL = 34, padR = 64, padY = 14;
  const maxN = Math.max(...sizes);
  const r = Math.max(4, Math.min(10, (ch - padY * 2) / maxN / 2.6));
  const xs = sizes.map((_, k) => padL + ((cw - padL - padR) * k) / (sizes.length - 1));
  const ys = sizes.map((n) => Array.from({ length: n }, (_, i) => (n === 1 ? ch / 2 : padY + r + ((ch - 2 * padY - 2 * r) * i) / (n - 1))));

  // связи
  brain.layers.forEach((layer, k) => {
    for (let i = 0; i < layer.weights.length; i++) {
      for (let j = 0; j < layer.weights[i].length; j++) {
        const w = layer.weights[i][j];
        ctx.globalAlpha = Math.min(1, Math.abs(w)) * 0.8 + 0.12;
        ctx.strokeStyle = w >= 0 ? pos : neg;
        ctx.lineWidth = 0.6 + Math.abs(w) * 1.6;
        ctx.beginPath();
        ctx.moveTo(xs[k], ys[k][i]);
        ctx.lineTo(xs[k + 1], ys[k + 1][j]);
        ctx.stroke();
      }
    }
  });
  ctx.globalAlpha = 1;

  // выбранная связь и связь под курсором
  const accent = css('--you-text');
  const marks: [NetPick | null, number][] = [[hover, 5], [selected, 7]];
  for (const [sel, width] of marks) {
    if (!sel || sel.type !== 'w' || !brain.layers[sel.k]) continue;
    const { k, i, j } = sel;
    if (ys[k][i] === undefined || ys[k + 1][j] === undefined) continue;
    ctx.globalAlpha = sel === selected ? 1 : 0.5;
    ctx.strokeStyle = accent;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(xs[k], ys[k][i]); ctx.lineTo(xs[k + 1], ys[k + 1][j]); ctx.stroke();
    const w = brain.layers[k].weights[i][j];
    ctx.globalAlpha = 1;
    ctx.strokeStyle = w >= 0 ? pos : neg;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // нейроны
  ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  sizes.forEach((n, k) => {
    for (let i = 0; i < n; i++) {
      const x = xs[k], y = ys[k][i];
      const act = trace && trace[k] ? trace[k][i] : null;
      const bias = k > 0 ? brain.layers[k - 1].biases[i] : null;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = surface;
      ctx.fill();
      if (act !== null && Number.isFinite(act)) {
        ctx.globalAlpha = Math.min(1, Math.abs(act));
        ctx.fillStyle = act >= 0 ? css('--you') : neg;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.lineWidth = 2;
      ctx.strokeStyle = bias === null ? line : bias >= 0 ? pos : neg;
      ctx.stroke();
      const isSel = (sel: NetPick | null): boolean => sel !== null && sel.type === 'b' && sel.k === k - 1 && sel.j === i;
      if (isSel(selected) || isSel(hover)) {
        ctx.beginPath();
        ctx.arc(x, y, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = accent;
        ctx.lineWidth = isSel(selected) ? 3 : 1.5;
        ctx.stroke();
      }
      ctx.fillStyle = muted;
      if (k === 0) {
        ctx.textAlign = 'right';
        ctx.fillText(inputLabel(n, i), x - r - 5, y);
      }
      if (k === sizes.length - 1) {
        ctx.textAlign = 'left';
        ctx.fillStyle = act !== null && act > 0.5 ? ink : muted;
        ctx.fillText(OUTPUT_LABELS[i] ?? `в${i + 1}`, x + r + 6, y);
      }
    }
  });
  return { xs, ys, r };
}

/** Что под курсором: нейрон (порог) или связь (вес). x, y — в CSS-пикселях холста. */
export function hitNetwork(layout: NetLayout | null, brain: Brain | null, x: number, y: number): NetPick | null {
  if (!layout || !brain) return null;
  const { xs, ys, r } = layout;
  // сначала нейроны скрытых и выходного слоёв (у входов порога нет)
  for (let k = 1; k < ys.length; k++) {
    for (let i = 0; i < ys[k].length; i++) {
      if (Math.hypot(x - xs[k], y - ys[k][i]) <= r + 4) return { type: 'b', k: k - 1, j: i };
    }
  }
  // потом ближайшая связь
  let best: NetPick | null = null, bd = 6;
  for (let k = 0; k < brain.layers.length; k++) {
    if (x < xs[k] - 2 || x > xs[k + 1] + 2) continue;
    for (let i = 0; i < ys[k].length; i++) {
      for (let j = 0; j < ys[k + 1].length; j++) {
        const d = distToSegment(x, y, xs[k], ys[k][i], xs[k + 1], ys[k + 1][j]);
        if (d < bd) { bd = d; best = { type: 'w', k, i, j }; }
      }
    }
  }
  return best;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/**
 * Рост роя по поколениям (#30): всё в процентах, без «фитнеса 50k». Линия — сколько трассы проехала лучшая
 * машина поколения (финиш — 100%, зелёная точка); столбики — сколько машин роя доехали. Вертикальные засечки —
 * поколения, где поменяли рецепт: номер засечки — в списке под графиком, так видно, что помогло.
 */
export function drawGrowth(canvas: HTMLCanvasElement, history: GrowthPoint[]): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr)) { canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); }
  const ctx = context2d(canvas);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const muted = css('--muted'), line = css('--line'), accent = css('--you-text'), good = css('--good'), crowd = css('--brain-text'), ink = css('--ink');
  ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
  // доехала хоть раз — справа шкала времени финиша: на 100% линия «проехала» лежит плашмя, а рой ещё ускоряется
  const times = history.flatMap((h) => (h.finished && h.ticks ? [h.ticks] : []));
  const padL = 40, padR = times.length ? 50 : 10, padT = 14, padB = 20;
  const W = cw - padL - padR, H = ch - padT - padB;
  if (!history.length) {
    ctx.fillStyle = muted;
    ctx.textAlign = 'center';
    ctx.fillText('Нажми «Старт» — здесь будет видно, как рой растёт', cw / 2, ch / 2);
    return;
  }
  const n = history.length;
  const slot = W / n;
  const x = (i: number): number => padL + slot * (i + 0.5);
  const y = (pct: number): number => padT + H - (H * Math.max(0, Math.min(100, pct))) / 100;

  // сетка 0, 50, 100%
  ctx.strokeStyle = line; ctx.lineWidth = 1; ctx.fillStyle = muted; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const v of [0, 50, 100]) {
    ctx.globalAlpha = v === 0 ? 1 : 0.5;
    ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(cw - padR, y(v)); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillText(`${v}%`, padL - 6, y(v));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const step = Math.max(1, Math.ceil(n / 7));
  for (let i = 0; i < n; i += step) ctx.fillText(String(history[i].gen), x(i), padT + H + 5);

  // столбики: доля доехавших
  ctx.fillStyle = crowd; ctx.globalAlpha = 0.5;
  const barW = Math.max(1, Math.min(14, slot * 0.7));
  history.forEach((h, i) => {
    const share = h.population ? (100 * h.finishers) / h.population : 0;
    if (share > 0) ctx.fillRect(x(i) - barW / 2, y(share), barW, y(0) - y(share));
  });
  ctx.globalAlpha = 1;

  // засечки: тут поменяли рецепт
  let mark = 0;
  ctx.setLineDash([3, 3]); ctx.strokeStyle = ink; ctx.lineWidth = 1;
  history.forEach((h, i) => {
    if (!h.changed?.length) return;
    mark++;
    const xx = x(i) - slot / 2;
    ctx.globalAlpha = 0.6;
    ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + H); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(String(mark), xx + 3, 1);
  });
  ctx.setLineDash([]);

  // линия: сколько проехала лучшая
  ctx.strokeStyle = accent; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
  ctx.beginPath();
  history.forEach((h, i) => (i ? ctx.lineTo(x(i), y(h.progressPct)) : ctx.moveTo(x(i), y(h.progressPct))));
  ctx.stroke();
  ctx.fillStyle = good;
  history.forEach((h, i) => {
    if (!h.finished) return;
    ctx.beginPath(); ctx.arc(x(i), y(100), Math.min(3.5, Math.max(2, slot / 2)), 0, Math.PI * 2); ctx.fill();
  });
  if (times.length) growthTimes(ctx, history, x, { top: padT, bottom: padT + H, right: cw - padR, color: good, label: muted });
}

/**
 * Время финиша лучшей машины — линией по правой шкале: выше — быстрее (как и всё на графике: вверх — лучше).
 * Шкала — от самого медленного финиша до самого быстрого, с запасом, чтобы ускорение было видно, а не 1 пиксель
 */
function growthTimes(ctx: CanvasRenderingContext2D, history: GrowthPoint[], x: (i: number) => number,
  box: { top: number; bottom: number; right: number; color: string; label: string }): void {
  const secs = history.map((h) => (h.finished && h.ticks ? h.ticks / 60 : null));
  const known = secs.filter((s): s is number => s !== null);
  // первый финиш обычно очень медленный: шкала — не дальше полутора лучших времён, медленнее — прижато к низу
  const fast = Math.min(...known), slow = Math.min(Math.max(...known), fast * 1.5);
  const span = Math.max(1, slow - fast);
  const lo = fast - span * 0.15, hi = slow + span * 0.15; // запас сверху и снизу
  const y = (s: number): number => box.top + ((Math.min(s, hi) - lo) / (hi - lo)) * (box.bottom - box.top);
  ctx.fillStyle = box.label; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const s of fast === slow ? [fast] : [fast, slow]) ctx.fillText(`${s.toFixed(1).replace('.', ',')} с`, box.right + 6, y(s));
  ctx.strokeStyle = box.color; ctx.lineWidth = 1.5; ctx.setLineDash([5, 3]);
  ctx.beginPath();
  let pen = false;
  secs.forEach((s, i) => {
    if (s === null) { pen = false; return; }
    if (pen) ctx.lineTo(x(i), y(s)); else ctx.moveTo(x(i), y(s));
    pen = true;
  });
  ctx.stroke(); ctx.setLineDash([]);
}

/** Простой график одной линии: например, ошибка по эпохам обучения */
export function drawSeries(canvas: HTMLCanvasElement, values: number[], { label = '' } = {}): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr)) { canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); }
  const ctx = context2d(canvas);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const muted = css('--muted'), line = css('--line'), color = css('--ai');
  ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
  if (!values.length) {
    ctx.fillStyle = muted;
    ctx.textAlign = 'center';
    ctx.fillText(label, cw / 2, ch / 2);
    return;
  }
  const padL = 44, padR = 10, padT = 10, padB = 20;
  const W = cw - padL - padR, H = ch - padT - padB;
  const max = Math.max(...values) * 1.1 || 1;
  const x = (i: number): number => padL + (values.length === 1 ? W / 2 : (W * i) / (values.length - 1));
  const y = (v: number): number => padT + H - (H * v) / max;
  ctx.strokeStyle = line; ctx.fillStyle = muted; ctx.lineWidth = 1;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let k = 0; k <= 3; k++) {
    const v = (max * k) / 3;
    ctx.globalAlpha = k ? 0.5 : 1;
    ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(cw - padR, y(v)); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillText(v.toFixed(3), padL - 6, y(v));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText('1', x(0), padT + H + 5);
  ctx.fillText(String(values.length), x(values.length - 1), padT + H + 5);
  ctx.strokeStyle = color; ctx.lineWidth = 2.5;
  ctx.beginPath();
  values.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
  ctx.stroke();
}

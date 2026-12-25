// Графики обучения: рост роя по поколениям и простая кривая (ошибка «Я учу»). Схему мозга рисует табло (app/brain-board).
import { cssColor as css } from './render.ts';

/** Поколение на графике роста: сколько проехала лучшая, доехала ли, сколько машин доехали из скольких, что поменяли */
export type GrowthPoint = { gen: number; progressPct: number; finished: boolean; finishers: number; population?: number; changed?: string[]; ticks?: number; trackName?: string };

/** Сглаживание в «Миксе»: среднее за столько последних поколений */
const SMOOTH = 5;

/**
 * Трасса меняется почти каждое поколение («Микс»): проценты разных трасс скачут, а время финиша разных трасс
 * не сравнить. Тогда линию сглаживаем, а время не рисуем
 */
export function mixedTracks(history: readonly GrowthPoint[]): boolean {
  let changes = 0;
  for (let i = 1; i < history.length; i++) if (history[i].trackName !== history[i - 1].trackName) changes++;
  return changes > 3;
}

/** Время финиша — только на трассе последнего поколения: время разных трасс на одной шкале — каша */
const timed = (history: readonly GrowthPoint[]): GrowthPoint[] =>
  mixedTracks(history) ? [] : history.filter((h) => h.trackName === history.at(-1)?.trackName);

/** Холст для рисования: без него (очень старый браузер) рисовать нечем */
function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d недоступен');
  return ctx;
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
  const mixed = mixedTracks(history);
  const times = timed(history).flatMap((h) => (h.finished && h.ticks ? [h.ticks] : []));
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

  // засечки: тут поменяли рецепт. Стоят вплотную (поменял две вещи подряд) — одна подпись «1–2», а не «12»
  ctx.setLineDash([3, 3]); ctx.strokeStyle = ink; ctx.lineWidth = 1;
  const marks = history.flatMap((h, i) => (h.changed?.length ? [x(i) - slot / 2] : []));
  const groups: { at: number; from: number; to: number }[] = [];
  marks.forEach((xx, k) => {
    ctx.globalAlpha = 0.6;
    ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + H); ctx.stroke();
    const last = groups.at(-1);
    if (last && xx - last.at < ctx.measureText(`${last.from}–${k + 1}`).width + 8) last.to = k + 1; // подпись не влезает до следующей
    else groups.push({ at: xx, from: k + 1, to: k + 1 });
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = ink; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  for (const g of groups) ctx.fillText(g.from === g.to ? String(g.from) : `${g.from}–${g.to}`, g.at + 3, 1);
  ctx.setLineDash([]);

  // линия: сколько проехала лучшая. В «Миксе» — тонкой по поколениям и жирной в среднем: видно, растёт ли рой, а не какая трасса выпала
  const polyline = (values: number[]): void => {
    ctx.beginPath();
    values.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
    ctx.stroke();
  };
  const raw = history.map((h) => h.progressPct);
  ctx.strokeStyle = accent; ctx.lineJoin = 'round';
  if (mixed) {
    ctx.lineWidth = 1.2; ctx.globalAlpha = 0.4; polyline(raw); ctx.globalAlpha = 1;
    const mean = raw.map((_, i) => { const part = raw.slice(Math.max(0, i - SMOOTH + 1), i + 1); return part.reduce((a, b) => a + b, 0) / part.length; });
    ctx.lineWidth = 2.5; polyline(mean);
  } else {
    ctx.lineWidth = 2.5; polyline(raw);
  }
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
  // другая трасса — пропускаем, не разрывая линию; не доехала на этой — разрыв
  const track = history.at(-1)?.trackName;
  const secs = history.map((h) => (h.trackName !== track ? undefined : h.finished && h.ticks ? h.ticks / 60 : null));
  const known = secs.filter((s): s is number => typeof s === 'number');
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
    if (s === undefined) return;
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

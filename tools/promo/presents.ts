// Заставка трейлера «sasarik.com представляет…» — плитками табло, в духе логотипа reely
// (engine/draw/reely-logo.ts): плитка 40 × 56 со швом посередине, буквы — линии толщиной 8, горит одна плитка — «r».
// А вокруг «r» в слове уже стоят «a» и «i»: они вспыхивают голубым неоном — получается «AI», обнимающее «r».
// Сам логотип reely здесь не рисуется и не меняется: это своя надпись тем же почерком.
import { UI_FONT } from '../../engine/draw/render.ts';

type Ctx = CanvasRenderingContext2D;

const TILE = { w: 40, h: 56, step: 43, ink: 8 };
const TOP_HALF = 'M3 0h34a3 3 0 0 1 3 3v25H0V3a3 3 0 0 1 3-3z';
// Буквы в осях плитки: строчные от 13 до 43, как «r» и «e» у reely
const GLYPHS: Record<string, string> = {
  s: 'M28.5 18c-1.8-2.6-4.6-4-8.6-4-5.2 0-8.6 2.6-8.6 6.6 0 8.4 18.2 5.2 18.2 14 0 4.6-3.8 7.4-9.6 7.4-4.2 0-7.6-1.6-9.6-4.6',
  a: 'M29.5 16v27M29.5 29.5a9.5 11.5 0 1 0-19 0a9.5 11.5 0 1 0 19 0',
  r: 'M15 43V13.5M15 26.5c0-7 4.5-10 13.5-10',
  i: 'M20 17v26M20 5v7',
  k: 'M12.5 5v38M30 16.5 13 31.5M19 26.5 31 43',
  '.': 'M20 35v8',
  c: 'M27 20a9.5 11 0 1 0 0 16.5',
  o: 'M29.5 28.5a9.5 11.5 0 1 0-19 0a9.5 11.5 0 1 0 19 0',
  m: 'M7.5 43V17M7.5 25.5c0-5.5 2.4-8.5 6.3-8.5s6.2 3 6.2 8.5V43M20 25.5c0-5.5 2.4-8.5 6.3-8.5s6.2 3 6.2 8.5V43',
};
const WORD = 'sasarik.com'.split('');
const LIT_AT = WORD.indexOf('r');
const AI_AT = [LIT_AT - 1, LIT_AT + 1]; // a и i по бокам от r

type Tone = { top: string; bottom: string; hinge: string; ink: string };
// цвета плиток — те же, что у марки reely
const LIT: Tone = { top: '#f5c518', bottom: '#e9b90c', hinge: '#a88600', ink: '#0d1115' };
const DARK: Tone = { top: '#2b3743', bottom: '#222c36', hinge: '#0d1115', ink: '#e9edf1' };
export const GROUND = '#0d1115';
const NEON = { tube: '#3d4a56', light: '#38d6ff', core: '#c9f4ff' };

let paths: { top: Path2D; glyph: Record<string, Path2D> } | null = null;
function ready(): NonNullable<typeof paths> {
  paths ??= { top: new Path2D(TOP_HALF), glyph: Object.fromEntries(Object.entries(GLYPHS).map(([k, d]) => [k, new Path2D(d)])) };
  return paths;
}

/** Одна плитка; flap 0…1 — верхняя половина ещё падает (перещёлк табло); neon — буква неоновой трубкой, 0…1 — накал */
function tile(ctx: Ctx, ch: string, tone: Tone, flap = 0, neon?: number): void {
  const p = ready();
  ctx.fillStyle = tone.bottom; ctx.beginPath(); ctx.roundRect(0, 0, TILE.w, TILE.h, 3); ctx.fill();
  ctx.fillStyle = tone.top; ctx.fill(p.top);
  ctx.lineWidth = TILE.ink; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.miterLimit = 4;
  if (neon === undefined) { ctx.strokeStyle = tone.ink; ctx.stroke(p.glyph[ch]); }
  else tube(ctx, p.glyph[ch], neon);
  if (flap > 0) {
    // падающая створка: верхняя половина, сжатая к шву
    ctx.save();
    ctx.translate(0, 28); ctx.scale(1, flap); ctx.translate(0, -28);
    ctx.fillStyle = tone.top; ctx.fill(p.top);
    ctx.fillStyle = `rgb(0 0 0 / ${0.35 * (1 - flap)})`; ctx.fill(p.top);
    ctx.restore();
  }
  ctx.fillStyle = tone.hinge; ctx.fillRect(0, 27.5, TILE.w, 1);
}

/** Неоновая трубка: холодная — серая, горячая — голубой свет с белой серединой */
function tube(ctx: Ctx, glyph: Path2D, level: number): void {
  ctx.strokeStyle = NEON.tube; ctx.stroke(glyph);
  if (level <= 0) return;
  ctx.save();
  ctx.globalAlpha = level;
  ctx.shadowColor = NEON.light; ctx.shadowBlur = 9;
  ctx.strokeStyle = NEON.light; ctx.stroke(glyph); ctx.stroke(glyph);
  ctx.shadowBlur = 0; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
  ctx.strokeStyle = NEON.core; ctx.stroke(glyph);
  ctx.restore();
}

// Неон зажигается, как вывеска: пара подмигиваний, потом горит ровно
const NEON_AT = 1.78;
const BLINKS = [[0, 0.05, 0.9], [0.11, 0.14, 0.5], [0.22, 0.26, 1], [0.3, 99, 1]] as const;
function neonLevel(t: number): number {
  const u = t - NEON_AT;
  for (const [a, b, v] of BLINKS) if (u >= a && u < b) return v * (b === 99 ? Math.min(1, 0.8 + (u - a) * 2) : 1);
  return 0;
}
/** Когда вспыхивает неон — для звука: [момент, длительность] */
export const presentsNeon = (): [number, number][] => BLINKS.map(([a, b]) => [NEON_AT + a, b === 99 ? 1.2 : b - a]);

const CHARS = Object.keys(GLYPHS);
const FLIP = 0.07; // с на одну букву
/** Сколько перещёлков у плитки i и когда она начинает */
const plan = (i: number) => ({ start: 0.25 + i * 0.06, flips: 3 + ((i * 5) % 4) });

/** Когда щёлкают плитки — для звука */
export function presentsClicks(): number[] {
  const out: number[] = [];
  WORD.forEach((_, i) => { const { start, flips } = plan(i); for (let k = 0; k <= flips; k++) out.push(start + k * FLIP); });
  return out;
}
export const PRESENTS = { litAt: 1.55, line: 1.95, out: 3.1, end: 3.5 };

type Look = { line: boolean; out: number; end: number; fadeIn?: number };
/** Кадр заставки в момент t (с от начала), холст W × H. В конце ролика — та же доска без «представляет…» и с долгим уходом в черноту */
export function drawPresents(ctx: Ctx, t: number, W: number, H: number, look: Look = { line: true, out: PRESENTS.out, end: PRESENTS.end }): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const bg = ctx.createRadialGradient(W / 2, H * 0.45, 60, W / 2, H * 0.45, W * 0.7);
  bg.addColorStop(0, '#16202a'); bg.addColorStop(1, GROUND);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  const k = 2.55, width = (WORD.length - 1) * TILE.step + TILE.w;
  const x0 = (W - width * k) / 2, y0 = H * (look.line ? 0.42 : 0.47) - (TILE.h * k) / 2;
  const lit = t >= PRESENTS.litAt;
  // свет горящей плитки на «стене»
  if (lit) {
    const cx = x0 + (LIT_AT * TILE.step + TILE.w / 2) * k, cy = y0 + (TILE.h / 2) * k;
    const glow = Math.min(1, (t - PRESENTS.litAt) / 0.25);
    const g = ctx.createRadialGradient(cx, cy, 20, cx, cy, 420);
    g.addColorStop(0, `rgb(245 197 24 / ${0.22 * glow})`); g.addColorStop(1, 'rgb(245 197 24 / 0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  // голубой свет неона на «стене»
  const neon = neonLevel(t);
  if (neon > 0) for (const i of AI_AT) {
    const cx = x0 + (i * TILE.step + TILE.w / 2) * k, cy = y0 + (TILE.h / 2) * k;
    const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, 210);
    g.addColorStop(0, `rgb(56 214 255 / ${0.13 * neon})`); g.addColorStop(1, 'rgb(56 214 255 / 0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  WORD.forEach((ch, i) => {
    const { start, flips } = plan(i);
    if (t < start) return;
    const step = Math.floor((t - start) / FLIP), settled = step >= flips;
    const shown = settled ? ch : CHARS[(i * 3 + step * 7) % CHARS.length];
    const flap = settled && t - start - flips * FLIP > FLIP ? 0 : 1 - ((t - start) % FLIP) / FLIP;
    ctx.save();
    ctx.translate(x0 + i * TILE.step * k, y0);
    ctx.scale(k, k);
    const inNeon = settled && AI_AT.includes(i) && t >= NEON_AT;
    tile(ctx, shown, lit && i === LIT_AT ? LIT : DARK, flap, inNeon ? neon : undefined);
    ctx.restore();
  });
  // «представляет…» — тихо, широко
  const a = Math.min(1, Math.max(0, (t - PRESENTS.line) / 0.5));
  if (a > 0 && look.line) {
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `500 44px ${UI_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${16 + 6 * (t - PRESENTS.line)}px`;
    ctx.fillStyle = '#e9edf1';
    ctx.fillText('представляет…', W / 2, y0 + TILE.h * k + 110 + 10 * (1 - a));
    ctx.restore();
  }
  // из черноты (в конце ролика) и в черноту
  const into = look.fadeIn ? Math.max(0, 1 - t / look.fadeIn) : 0;
  const out = Math.max(into, Math.min(1, Math.max(0, (t - look.out) / (look.end - look.out))));
  if (out > 0) { ctx.fillStyle = `rgb(0 0 0 / ${out})`; ctx.fillRect(0, 0, W, H); }
}

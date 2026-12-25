// Логотип reely на щитах и стенах — по правилам марки (DESIGN.md сайта reely, раздел «Logo»):
// «reely» — пять плиток табло, буквы — нарисованные линии, а не шрифт, по середине плитки — шов;
// горит только первая плитка. Контуры и цвета — из SVG марки один в один: не перекрашивать,
// не растягивать по одной оси, без обводки и тени. Вокруг — поле в полплитки, на тёмном спокойном фоне.
// Мельче 72 px логотип не читается — тогда только знак: горящая плитка «r».
type Ctx = CanvasRenderingContext2D;

/** Фон тёмной версии логотипа — поле щита */
export const REELY_GROUND = '#0d1115';
const CHEQUER = '#e9edf1'; // клетка по краям баннера

// Плитка 40 × 56, шаг 43; буквы — линии толщиной 8 в осях плитки
const TILE = { w: 40, h: 56, step: 43, ink: 8 };
const GLYPHS = {
  r: 'M15 43V13.5M15 26.5c0-7 4.5-10 13.5-10',
  e: 'M10.5 28h19a9.5 11 0 1 0-3.4 8.4',
  l: 'M18 5v29c0 6 3 9 9 9',
  y: 'M10 13l10.5 25M30 13 18.6 45.5c-1.4 3.6-3.8 5.3-8 5.3',
};
type Glyph = keyof typeof GLYPHS;
const WORD: readonly Glyph[] = ['r', 'e', 'e', 'l', 'y'];
const TOP_HALF = 'M3 0h34a3 3 0 0 1 3 3v25H0V3a3 3 0 0 1 3-3z';

type Tone = { top: string; bottom: string; hinge: string; ink: string };
const LIT: Tone = { top: '#f5c518', bottom: '#e9b90c', hinge: '#a88600', ink: '#0d1115' };
const DARK: Tone = { top: '#2b3743', bottom: '#222c36', hinge: '#0d1115', ink: '#e9edf1' };

/** Поле вокруг — полплитки с каждой стороны */
const CLEAR = TILE.w / 2;
const MIN_LOGO = 72; // px на экране: мельче — только знак

// Path2D собираем при первом рисунке: модуль грузят и в Node (тесты), где Path2D нет
let cache: { top: Path2D; glyph: Record<Glyph, Path2D> } | null = null;
function paths(): NonNullable<typeof cache> {
  cache ??= {
    top: new Path2D(TOP_HALF),
    glyph: { r: new Path2D(GLYPHS.r), e: new Path2D(GLYPHS.e), l: new Path2D(GLYPHS.l), y: new Path2D(GLYPHS.y) },
  };
  return cache;
}

/** Буква линией, как в SVG: концы без скруглений, углы — острые до miterlimit 4 */
function ink(ctx: Ctx, glyph: Glyph, color: string): void {
  ctx.strokeStyle = color; ctx.lineWidth = TILE.ink; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.miterLimit = 4;
  ctx.stroke(paths().glyph[glyph]);
}

/** Одна плитка в осях 40 × 56 */
function tile(ctx: Ctx, glyph: Glyph, tone: Tone): void {
  ctx.fillStyle = tone.bottom; ctx.beginPath(); ctx.roundRect(0, 0, TILE.w, TILE.h, 3); ctx.fill();
  ctx.fillStyle = tone.top; ctx.fill(paths().top);
  ink(ctx, glyph, tone.ink);
  ctx.fillStyle = tone.hinge; ctx.fillRect(0, 27.5, TILE.w, 1);
}

/** Пять плиток в осях 212 × 56 */
function word(ctx: Ctx): void {
  WORD.forEach((g, i) => {
    ctx.save(); ctx.translate(i * TILE.step, 0); tile(ctx, g, i === 0 ? LIT : DARK); ctx.restore();
  });
}

/** Сколько пикселей экрана в единице холста вдоль x: щит повёрнут и сжат видом, но ширина — вдоль доски */
function pixels(ctx: Ctx): number {
  const t = ctx.getTransform();
  return Math.hypot(t.a, t.b);
}

/** Картинка размером bw × bh — целиком внутри w × h, по центру, одной шкалой на обе оси */
function fit(ctx: Ctx, w: number, h: number, bw: number, bh: number, draw: () => void, dy = 0.5): void {
  const k = Math.min(w / bw, h / bh);
  ctx.save();
  ctx.translate((w - bw * k) / 2, (h - bh * k) * dy);
  ctx.scale(k, k);
  draw();
  ctx.restore();
}

/** Логотип влезает так, чтобы его можно было прочесть? bw — ширина рисунка с полями, logo — сам логотип в нём */
const readable = (ctx: Ctx, w: number, h: number, bw: number, bh: number, logo: number): boolean =>
  logo * Math.min(w / bw, h / bh) * pixels(ctx) >= MIN_LOGO;

/** Знак с полями: одна горящая плитка */
function markBox(ctx: Ctx, w: number, h: number, dy = 0.5): void {
  fit(ctx, w, h, TILE.w + 2 * CLEAR, TILE.h + 2 * CLEAR, () => { ctx.translate(CLEAR, CLEAR); tile(ctx, 'r', LIT); }, dy);
}

/** Щит: тёмное поле, логотип в строку (212 × 56) с полями; мелко — знак */
export function paintReelyBoard(ctx: Ctx, w: number, h: number): void {
  ctx.fillStyle = REELY_GROUND; ctx.fillRect(0, 0, w, h);
  const bw = 212 + 2 * CLEAR, bh = TILE.h + 2 * CLEAR;
  if (readable(ctx, w, h, bw, bh, 212)) fit(ctx, w, h, bw, bh, () => { ctx.translate(CLEAR, CLEAR); word(ctx); });
  else markBox(ctx, w, h);
}

/**
 * Баннер вдоль бордюра — баннер марки 896 × 112: клетка по краям, плитки посередине (поля в нём уже есть).
 * Издалека слово не прочесть — тогда вдоль всей полосы знаки, как марка на ограждении настоящей трассы
 */
export function paintReelyBanner(ctx: Ctx, w: number, h: number): void {
  ctx.fillStyle = REELY_GROUND; ctx.fillRect(0, 0, w, h);
  if (readable(ctx, w, h, 896, 112, 371)) { fit(ctx, w, h, 896, 112, () => banner(ctx)); return; }
  const cell = ((TILE.w + 2 * CLEAR) * h) / (TILE.h + 2 * CLEAR);
  const cells = Math.max(1, Math.floor(w / cell));
  for (let c = 0; c < cells; c++) {
    ctx.save(); ctx.translate((w - cells * cell) / 2 + c * cell, 0); markBox(ctx, cell, h); ctx.restore();
  }
}

/** Баннер марки в своих осях 896 × 112 */
function banner(ctx: Ctx): void {
  ctx.fillStyle = CHEQUER;
  for (const x0 of [0, 658]) for (let y = 0; y < 112; y += 14) for (let x = x0; x < x0 + 238; x += 14) {
    if (((x - x0) / 14 + y / 14) % 2 === 0) ctx.fillRect(x, y, 14, 14);
  }
  WORD.forEach((g, i) => {
    ctx.save(); ctx.translate(262.5 + i * 75.25, 7); ctx.scale(1.75, 1.75); tile(ctx, g, i === 0 ? LIT : DARK); ctx.restore();
  });
}

/** Роспись на высокой узкой стене: логотип столбиком (150 × 180) — большая горящая «r», под ней слово линиями */
export function paintReelyMural(ctx: Ctx, w: number, h: number): void {
  ctx.fillStyle = REELY_GROUND; ctx.fillRect(0, 0, w, h);
  const bw = 150 + 2 * CLEAR, bh = 180 + 2 * CLEAR;
  if (!readable(ctx, w, h, bw, bh, 150)) { markBox(ctx, w, h, 0.3); return; }
  fit(ctx, w, h, bw, bh, () => {
    ctx.translate(CLEAR, CLEAR);
    ctx.save(); ctx.translate(35, 0); ctx.scale(2, 2); tile(ctx, 'r', LIT); ctx.restore();
    WORD.forEach((g, i) => {
      ctx.save(); ctx.translate([0, 26, 57, 80.5, 105.5][i] ?? 0, 120); ink(ctx, g, DARK.ink); ctx.restore();
    });
  }, 0.3);
}

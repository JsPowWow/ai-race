// Холст с трассой: камера, отрисовка сцены, подсказки поверх (HUD, баннер).
import { Camera, fitCanvas, clear, drawTrack, cssColor } from '../engine/draw/render.ts';
import { drawTraffic, drawCar, drawSensors, drawPack, type CarView, type CarLook, type PackCar } from '../engine/draw/car-draw.ts';
import { TILT } from '../engine/core/tilt.ts';
import { Chase, viewOf, CHASE, type Ground } from '../engine/draw/cockpit/camera.ts';
import { groundAt } from '../engine/world/hills.ts';
import { drawCockpit, type CockpitScene } from '../engine/draw/cockpit/scene.ts';
import { drawDash, type DashColors, type DashPlace } from '../engine/draw/cockpit/dash.ts';
import { setSceneryMotion } from '../engine/draw/scenery-draw.ts';
import { trafficAt, type TrafficSpot } from '../engine/world/traffic.ts';
import { lapOf, type Track } from '../engine/world/track.ts';
import { BUMP_PENALTY, type Car } from '../engine/world/car.ts';
import type { Point } from '../engine/world/turtle.ts';
import { clamp } from '../engine/core/utils.ts';
import { calm, phone, field } from './ui.ts';
import { element } from './dom.ts';
import { stored } from './storage.ts';
import { isBoolean } from '@reely/basics';
import { effect } from '@reely/dommy';
import { listen, size } from '@reely/dommy-kit';

export const canvas = element<HTMLCanvasElement>('#stage');
const ctx = context2d(canvas);
const canvasSize = size(canvas);
const cam = new Camera();
let dpr = 1;

// Ветряк у трассы крутится, только если человек не просил в системе меньше движения
effect(() => setSceneryMotion(!calm.value));

function context2d(el: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = el.getContext('2d');
  if (!found) throw new Error('холст трассы не рисует 2D');
  return found;
}

export function beginFrame(): void {
  dpr = fitCanvas(canvas, canvasSize.value);
}

/** Положение машин трафика на тике tick (или null, если трафика нет) */
export const trafficOn = (track: Track, tick: number): TrafficSpot[] | null => (track.traffic ? trafficAt(track, track.traffic, tick) : null);

// На телефоне «вся трасса» — холст по пропорциям трассы: иначе длинная трасса — тонкая полоска среди пустоты
const viewport = element('#viewport');
let viewportRatio = '';
function fitViewport(track: Track, camera: string): void {
  const b = track.bbox;
  const ratio = camera === 'fit' && phone.value ? clamp((b.maxX - b.minX + 80) / ((b.maxY - b.minY + 80) * TILT), 0.9, 2.2).toFixed(2) : ''; // пол сжат наклоном
  if (ratio !== viewportRatio) viewport.style.aspectRatio = viewportRatio = ratio;
}

/**
 * Файлы, брошенные на трассу. active() — наша ли сейчас вкладка: трасса одна на все вкладки.
 * Пока файл несут над трассой — пунктирная рамка. Перешёл на кнопку пульта поверх трассы —
 * это всё ещё трасса: рамка не гаснет и не мигает.
 */
export function onTrackDrop(active: () => boolean, drop: (data: DataTransfer) => void): void {
  listen(viewport, 'dragover', (e) => {
    if (!active()) return;
    e.preventDefault(); // иначе браузер не даст бросить файл сюда
    viewport.classList.add('drop');
  });
  listen(viewport, 'dragleave', (e) => {
    if (!viewport.contains(e.relatedTarget as Node | null)) viewport.classList.remove('drop');
  });
  listen(viewport, 'drop', (e) => {
    if (!active() || !e.dataTransfer) return;
    e.preventDefault();
    viewport.classList.remove('drop');
    drop(e.dataTransfer);
  });
}

// Что лежит поверх холста (табло, кнопки вида): «вся трасса» вписывается между ними, чтобы ничего не пряталось под табло.
// Меряем, только когда что-то из них меняет размер, — не каждый кадр
const overlays = ['#hud', '#teachView', '#raceView', '.keys-hint'].map((q) => element(q));
const covered = { top: 0, bottom: 0 }; // CSS px
function measureCover(): void {
  const box = canvas.getBoundingClientRect();
  covered.top = 0; covered.bottom = 0;
  for (const el of overlays) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= box.top || r.top >= box.bottom) continue;
    if (r.top + r.height / 2 < box.top + box.height / 2) covered.top = Math.max(covered.top, r.bottom - box.top);
    else covered.bottom = Math.max(covered.bottom, box.bottom - r.top);
  }
}
const watchCover = new ResizeObserver(measureCover);
for (const el of [canvas, ...overlays]) watchCover.observe(el);

/** Что показать на трассе: камера ('fit' — вся трасса, 'follow' — за машиной follow), трафик и тик;
 * under — сколько CSS px снизу займёт то, что вкладка нарисует на холсте поверх (полоса прогресса финала) */
export type SceneView = { camera?: string; follow?: CarView | null; traffic?: TrafficSpot[] | null; tick?: number; under?: number };

/** Трасса и трафик на тике tick */
export function drawScene(track: Track, { camera = 'fit', follow = null, traffic = null, tick = 0, under = 0 }: SceneView = {}): void {
  fitViewport(track, camera);
  setStageLabel('Трасса');
  cam.mode = camera;
  cam.inset = { top: covered.top * dpr, bottom: Math.max(covered.bottom, under) * dpr };
  cam.update(canvas, track, follow, dpr);
  clear(ctx, canvas);
  cam.apply(ctx, canvas);
  drawTrack(ctx, track, cam, tick);
  drawTraffic(ctx, traffic, follow?.passing);
}

/** Лучи сенсоров у твоей машины в заезде: видно, что видит мозг. Мешают смотреть — L прячет (components/view-switch.tsx) */
export const raysShown = stored('rays', true, isBoolean);

const chase = new Chase();
const grounds = new WeakMap<Track, Ground>();
/** Высота стола на трассе с горками (одна функция на трассу); у плоской — null */
function groundOf(track: Track): Ground | null {
  if (!track.hills) return null;
  let g = grounds.get(track);
  if (!g) grounds.set(track, (g = (x, y) => groundAt(track, x, y)));
  return g;
}
/** Откуда смотреть на заезд: сверху, камерой за машиной, — или из машины (#25) */
export type RideView = 'top' | 'cockpit';

/**
 * Кадр заезда за одной машиной: scene.me с сенсорами и номером, полупрозрачный призрак или соперники, трафик.
 * Одна сцена — оба вида. Из машины всё высокое (машины, деревья) рисуется одним списком по глубине:
 * в перспективе дерево может стоять перед машиной, поэтому машины вкладка поверх не дорисовывает
 */
export function drawRide(track: Track, scene: CockpitScene, view: RideView = 'top'): void {
  const { me, ghost, traffic = null, tick = 0 } = scene;
  if (view === 'cockpit') {
    fitViewport(track, 'follow');
    setStageLabel('Трасса, вид из машины');
    const ground = groundOf(track);
    chase.follow(me.car, calm.value ? CHASE.calm : CHASE.smooth, calm.value, ground); // меньше движения — камера поворачивает мягче
    drawCockpit(ctx, track, viewOf(chase, canvas, ground), { ...scene, dpr, rays: raysShown.value });
    drawDash(ctx, track, { me: { ...me.car, speed: me.car.done ? 0 : me.car.speed }, ghost: ghost?.car, others: scene.others, traffic }, dashPlace(), { ...dashColors(), you: me.color, ghost: ghost?.color ?? '' }, dpr);
    return;
  }
  drawScene(track, { camera: 'follow', follow: me.car, traffic, tick });
  for (const rival of [ghost, ...(scene.others ?? [])]) if (rival) paintCar(rival.car, { color: rival.color, body: rival.body, alpha: rival.alpha, label: rival.label });
  paintCar(me.car, { color: me.color, body: me.body, sensors: raysShown.value, number: 1, marks: true });
}

/**
 * Где приборка (мини-карта со спидометром): на широком экране — справа под кнопками вида,
 * на телефоне — в левом нижнем углу дороги (табло сверху там в две строки, кнопка вида — справа внизу)
 */
function dashPlace(): DashPlace {
  const r = (phone.value ? 46 : 62) * dpr;
  return phone.value
    ? { x: r + 10 * dpr, y: canvas.height - r - 22 * dpr, r }
    : { x: canvas.width - r - 16 * dpr, y: r + 64 * dpr, r };
}

let dashInk: Omit<DashColors, 'you' | 'ghost'> | null = null;
/** Цвета приборки — тёмное табло в обеих темах, поэтому читаем один раз; ты и призрак — своими цветами */
function dashColors(): Omit<DashColors, 'you' | 'ghost'> {
  return (dashInk ??= { bg: cssColor('--hud-bg'), ink: cssColor('--hud-ink'), muted: cssColor('--hud-muted'), digit: cssColor('--hud-digit') });
}

/** Подпись холста для читалки экрана: какой вид сейчас */
export function setStageLabel(text: string): void {
  if (canvas.getAttribute('aria-label') !== text) canvas.setAttribute('aria-label', text);
}

export const paintCar = (car: CarView, options: CarLook = {}): void => drawCar(ctx, car, { ...options, cam });
export const paintSensors = (car: CarView): void => drawSensors(ctx, car);
export const paintPack = (cars: PackCar[]): void => drawPack(ctx, cars);

/** Рисовать поверх трассы в пикселях экрана: draw(ctx, ширина, высота, dpr) */
export function paintScreen(draw: (ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number) => void): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  draw(ctx, canvas.width, canvas.height, dpr);
  ctx.restore();
}

/** Полоса холста между табло сверху и тем, что снизу (кнопки, полоса прогресса), px холста: подписи держатся в ней */
export const freeBand = (): { top: number; bottom: number } => ({ top: cam.inset.top, bottom: canvas.height - cam.inset.bottom });

/** Точка трассы → пиксели экрана (для подписей поверх) */
export const toScreen = (x: number, y: number): Point => cam.toScreen(canvas, x, y);

/** Машина под пальцем или курсором (или null) */
export function carAt<C extends Point>(event: { clientX: number; clientY: number }, cars: readonly C[], radiusPx = 28): C | null {
  const rect = canvas.getBoundingClientRect();
  const p = cam.toWorld(canvas, (event.clientX - rect.left) * dpr, (event.clientY - rect.top) * dpr);
  let best: C | null = null;
  let bestDist = (radiusPx * dpr) / cam.scale;
  for (const car of cars) {
    const d = Math.hypot(car.x - p.x, car.y - p.y);
    if (d < bestDist) [best, bestDist] = [car, d];
  }
  return best;
}

// ── HUD и баннер ──

const hud = element('#hud');
const HUD_EVERY_MS = 100; // цифры меняются 10 раз в секунду — их успеваешь прочитать, и они не дребезжат
let hudAt = 0, hudCount = 0;
/** «круг 2/3» для табло: какой круг едет машина, доехавшая до s */
export const lapText = (track: Track, s: number): string => `${field('круг', lapOf(track, s))}/${track.laps}`;

/**
 * Табло над трассой: по полю на строку. Поля — HTML-строки: field(), bold(), lapText()… — свой текст только через них или esc(). Пустые
 * (false, '', null) пропускаем — так поле можно показывать по условию: lead && lapText(…)
 */
export function setHud(list: (string | false | null | undefined)[]): void {
  const items = list.filter((item) => !!item);
  const now = performance.now();
  if (items.length === hudCount && now - hudAt < HUD_EVERY_MS) return; // набор полей тот же — ждём следующего «тика» табло
  const html = items.map((item) => `<span>${item}</span>`).join('');
  if (hud.innerHTML !== html) hud.innerHTML = html;
  hudAt = now;
  hudCount = items.length;
}

const banner = element('#banner');
let bannerTimer = 0;
/**
 * Короткая надпись поверх трассы. head — первое слово крупным акцентом («Авария!», «Финиш!»).
 * Встаёт сразу под табло (--below): на полосе «Я учу» она не закрывает ни машину, ни дорогу впереди
 */
/** kind 'finish' — праздничная плашка финиша (стили вкладки решают, как она выглядит) */
export function showBanner(text: string, ms = 1800, head = '', kind: '' | 'finish' = ''): void {
  banner.dataset.kind = kind;
  banner.replaceChildren(...(head ? [Object.assign(document.createElement('b'), { textContent: head }), ' '] : []), text);
  banner.style.setProperty('--below', `${hud.offsetTop + hud.offsetHeight + 8}px`);
  banner.hidden = false;
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = setTimeout(hideBanner, ms);
}
/** Удар без аварии: сколько стоил и сколько ещё выдержит заезд (limit — Driver.bumps) */
export function bumpBanner(car: Pick<Car, 'knocks' | 'bumpedInto'>, limit: number): void {
  const left = limit - 1 - car.knocks;
  const into = car.bumpedInto === 'car' ? 'в машину' : 'о бордюр';
  showBanner(`${into} · +${BUMP_PENALTY / 60} с · ${left > 0 ? `машина выдержит ещё ${left}` : 'следующий — авария'}`, 1600, 'Удар!');
}
export function hideBanner(): void {
  banner.hidden = true;
}

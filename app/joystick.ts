// Джойстик на сенсорном экране (#25): один большой палец рулит всем. Стик появляется там, куда поставил палец,
// и возвращается в середину, когда отпустил. Два режима — по тому, откуда смотришь:
//  • из машины «вверх» на экране — это вперёд: вверх газ, вниз тормоз, вбок руль, по диагонали — газ с поворотом;
//  • сверху машина едет по экрану куда угодно — поэтому стик ведёт её туда, куда показывает палец:
//    газ и руль в сторону пальца, пока машина не повернёт к нему; палец назад — тормоз. Засечка газа
//    поворачивается вместе с машиной — видно, где у неё «вперёд».
// Он не рулит машиной сам: наклон превращается в те же стрелки, что на клавиатуре, — их ловит handleKey() из controls.js.
// Виден только при пальце вместо мыши (pointer: coarse), иначе — кнопки пульта (стили — app/styles/teach.css).
import { hold } from '@reely/dommy-kit';
import { element } from './dom.ts';
import { press, touchPad } from './manual-drive.ts';

/** Наклон дальше этой доли радиуса — клавиша нажата: в середине — мёртвая зона, чтобы дрожь пальца не рулила */
const DEAD = 0.32;
const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
type Key = typeof KEYS[number];
/** Засечка на основании, которая горит при этой стрелке */
const MARK: Record<Key, string> = { ArrowUp: 'is-gas', ArrowDown: 'is-brake', ArrowLeft: 'is-left', ArrowRight: 'is-right' };

/** Палец почти по ходу машины (рад) — руль прямо: иначе машина виляла бы туда-сюда вокруг пальца */
const AIMED = (12 * Math.PI) / 180;
/** Палец дальше этого от хода машины (рад) — это «назад»: тормоз */
const BACK = (115 * Math.PI) / 180;

/** Какие стрелки «нажаты» при наклоне (dx, dy) от центра стика радиусом r (y экрана — вниз) */
function stickKeys(dx: number, dy: number, r: number): Set<Key> {
  if (heading !== null) return aimKeys(dx, dy, r, heading);
  const on = new Set<Key>();
  if (dy < -DEAD * r) on.add('ArrowUp');
  if (dy > DEAD * r) on.add('ArrowDown');
  if (dx < -DEAD * r) on.add('ArrowLeft');
  if (dx > DEAD * r) on.add('ArrowRight');
  return on;
}

/** Вид сверху: куда показывает палец — туда и едем. ahead — куда смотрит машина на экране (рад, y вниз) */
function aimKeys(dx: number, dy: number, r: number, ahead: number): Set<Key> {
  const on = new Set<Key>();
  if (Math.hypot(dx, dy) < DEAD * r) return on;
  const off = Math.atan2(Math.sin(Math.atan2(dy, dx) - ahead), Math.cos(Math.atan2(dy, dx) - ahead)); // −π…π, + — правее
  if (Math.abs(off) > BACK) { on.add('ArrowDown'); return on; }
  on.add('ArrowUp');
  if (off < -AIMED) on.add('ArrowLeft');
  if (off > AIMED) on.add('ArrowRight');
  return on;
}

const zone = element('#stick');
const base = element('#stickBase');
const knob = element('#stickKnob');
let steering = false; // стик держат пальцем (второй палец его не перехватит — hold держит одно нажатие)
let held = new Set<Key>();
let heading: number | null = null; // куда смотрит машина на экране; null — вид из машины, там «вперёд» всегда вверх
let tilt = { dx: 0, dy: 0, r: 1 }; // где ручка: машина поворачивает и под неподвижным пальцем
const marks = base.querySelector('svg');
const hints = [...zone.querySelectorAll('.stick-hint')];
const HINTS = { axes: ['← руль →', '↑ газ · ↓ тормоз'], aim: ['Веди пальцем', 'туда, куда ехать'], start: ['Старт: тяни', 'к красной стрелке'] };
/** То же для экранного диктора: в виде сверху «вверх» — не газ, а просто вверх по экрану */
const LABELS = {
  axes: 'Джойстик: вверх газ, вниз тормоз, вбок руль',
  aim: 'Джойстик: веди пальцем туда, куда ехать; назад — тормоз',
  start: 'Джойстик: на старте тяни туда, куда смотрит машина',
};
let shown: keyof typeof HINTS | null = null;

/**
 * Каждый кадр: куда смотрит машина на экране (рад, y вниз) — или null в виде из машины; waiting — машина ждёт старта.
 * Сверху машина поворачивает к пальцу, даже если палец стоит, — поэтому пересчитываем нажатое и здесь.
 */
export function aimStick(ahead: number | null, waiting = false): void {
  // ждёт старта — «призрачный палец» тянет ручку вперёд: новичок толкает вверх, как газ, а машина смотрит вбок
  base.classList.toggle('is-waiting', waiting && !steering);
  heading = ahead;
  if (marks) marks.style.rotate = ahead === null ? '' : `${(ahead + Math.PI / 2).toFixed(3)}rad`;
  const want = ahead === null ? 'axes' : waiting ? 'start' : 'aim';
  if (want !== shown) {
    hints.forEach((h, i) => (h.textContent = HINTS[want][i]));
    zone.setAttribute('aria-label', LABELS[want]);
  }
  shown = want;
  if (steering) pressKeys(stickKeys(tilt.dx, tilt.dy, tilt.r));
}

/** Отжать то, что отпустили, и нажать новое — в handleKey() только перемены, как у клавиатуры */
function pressKeys(next: Set<Key>): void {
  for (const key of held) if (!next.has(key)) press(key, false);
  for (const key of next) if (!held.has(key)) press(key, true);
  held = next;
  for (const key of KEYS) base.classList.toggle(MARK[key], held.has(key)); // засечки по краю горят, как кнопки пульта
}

/** Поставить основание стика под палец — но не дальше края полосы, чтобы его было видно целиком */
function placeBase(x: number, y: number): void {
  const box = zone.getBoundingClientRect(), r = base.offsetWidth / 2;
  const cx = Math.max(r, Math.min(box.width - r, x - box.left));
  const cy = Math.max(r * 0.6, Math.min(box.height - r * 0.6, y - box.top));
  base.style.left = `${cx}px`; base.style.top = `${cy}px`;
}

function moveKnob(x: number, y: number): void {
  const box = base.getBoundingClientRect(), r = box.width / 2;
  let dx = x - (box.left + r), dy = y - (box.top + r);
  const d = Math.hypot(dx, dy), reach = r * 0.62; // дальше края основания ручка не уходит
  if (d > reach) { dx *= reach / d; dy *= reach / d; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  tilt = { dx, dy, r: reach };
  pressKeys(stickKeys(dx, dy, reach));
}

function release(): void {
  steering = false;
  zone.classList.remove('on');
  knob.style.transform = '';
  base.style.left = ''; base.style.top = ''; // основание — обратно на место по умолчанию
  pressKeys(new Set());
}

// палец на стике: основание встаёт под палец, ручка ходит за ним, отпустил — всё на место
hold(zone, (down) => {
  steering = true;
  zone.classList.add('on');
  touchPad();
  placeBase(down.clientX, down.clientY);
  moveKnob(down.clientX, down.clientY);
  return { move: (e) => moveKnob(e.clientX, e.clientY), up: release };
}, { prevent: true });

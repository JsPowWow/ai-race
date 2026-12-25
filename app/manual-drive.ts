// Ручное управление: клавиатура, кнопки и джойстик на экране (app/joystick.ts) → функция handleKey() из student/controls.js.
// Вкладка, где сейчас можно рулить руками, отдаёт сюда controls своей машины. handleKey() пишет в «нажато»,
// а в машину оно попадает каждый тик через applyKeys() — с помощником газа (app/drive-assist.ts).
import { live } from './student-code.ts';
import { showBanner } from './stage.ts';
import { $$, isTyping } from './ui.ts';
import type { Controls } from '../engine/world/car.ts';
import { hold, listen } from '@reely/dommy-kit';
import { messageOf } from '@reely/basics';
import { assistGas } from './drive-assist.ts';

let target: Controls | null = null; // пульт машины, которой рулят руками
const pressed: Controls = { gas: 0, brake: 0, left: 0, right: 0 }; // что сейчас нажато: сюда пишет handleKey()
let onPadTouch: (() => void) | null = null;

/** controls — чем рулить; onTouch — что сделать, если нажали кнопку на экране, а руками пока не рулят */
export function steerWith(controls: Controls | null, { onTouch = null }: { onTouch?: (() => void) | null } = {}): void {
  target = controls;
  onPadTouch = onTouch;
}

/** Нажать или отпустить клавишу — как будто на клавиатуре. true — handleKey() её взял */
export function press(key: string, down: boolean): boolean {
  if (!target) return false;
  try {
    return !!live.controls.handleKey(key, down, pressed);
  } catch (e) {
    showBanner(`Ошибка в handleKey(): ${messageOf(e)}`, 3000);
    return false;
  }
}

listen(window, 'keydown', (e) => {
  if (isTyping(e.target)) return;
  touched = false;
  if (!e.repeat && e.key.startsWith('Arrow')) touchPad(); // стрелка — как пульт: руками не рулили — вкладка пересадит за руль
  const handled = e.repeat ? !!target && e.key.startsWith('Arrow') : press(e.key, true);
  if (handled) e.preventDefault();
});
listen(window, 'keyup', (e) => {
  if (!isTyping(e.target)) press(e.key, false);
});
listen(window, 'blur', () => {
  Object.assign(pressed, { gas: 0, brake: 0, left: 0, right: 0 }); // отпустили окно — отпустили и кнопки
});

/**
 * Нажатое — в пульт машины, один раз за тик перед её шагом. Руль до упора на скорости — газ отпущен,
 * иначе машина не впишется в поворот. true — помощник отпустил газ (видно на табло)
 */
export function applyKeys(speed: number): boolean {
  if (!target) return false;
  const { eased, ...controls } = assistGas(pressed, speed);
  Object.assign(target, controls);
  return eased;
}

let touched = false; // рулили пальцем по экрану, а не клавиатурой

/** Тронули пульт или джойстик на экране: если руками пока не рулят — вкладка пересадит тебя за руль */
export function touchPad(): void {
  touched = true;
  if (!target) onPadTouch?.();
}

/** Врезался, рулишь с телефона — коротко дрогнуть: глаза на дороге, удар слышно пальцем. Где вибрации нет — ничего */
export function buzz(): void {
  if (touched) navigator.vibrate?.(90);
}

for (const button of $$('.pad button')) {
  const key = button.dataset.key ?? '';
  const release = () => {
    button.classList.remove('on');
    press(key, false);
  };
  hold(button, () => {
    button.classList.add('on');
    touchPad();
    press(key, true);
    return { up: release };
  }, { prevent: true });
}

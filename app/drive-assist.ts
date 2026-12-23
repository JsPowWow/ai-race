// Помощник газа для ручной езды (#29). На скорости машина не может повернуть круто: на полной дуга не круче
// 250 px, а повороты учебных трасс — 140–220 px (maxCurve в engine/world/car.ts). С газом в пол поворот
// не пройти никаким рулём, а с клавиатуры газ бывает только «в пол». Опыт tools/keyboard-experiment.mjs:
// водитель «газ в пол» доезжает 0–22% заездов, с помощником — 89%. Физику не трогаем: помощник только
// отпускает нажатый газ, пока руль до упора. Подруливать короткими нажатиями можно быстрее — он не мешает.
import type { Controls } from '../engine/world/car.ts';

/** Быстрее этого с рулём до упора газ отпускается: на такой скорости дуга ~90 px — круче любого поворота трасс */
export const ASSIST_SPEED = 3;

/** Что ехать на этом тике: нажатое, но с отпущенным газом, если руль до упора на скорости. eased — помог ли */
export function assistGas(pressed: Controls, speed: number): Controls & { eased: boolean } {
  const fullLock = Math.abs(pressed.right - pressed.left) >= 1;
  const eased = fullLock && pressed.gas > 0 && speed > ASSIST_SPEED;
  return { ...pressed, gas: eased ? 0 : pressed.gas, eased };
}

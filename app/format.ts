// Числа и слова для людей: десятичная запятая, секунды, размер файла, «1 заезд — 5 заездов».
// Без DOM — проверяется тестами в Node (test/app/format.test.mjs).
import { plural as pluralOf } from '@reely/strings';

/** Число с запятой, как пишут по-русски: num(12.44) → «12,4» */
export const num = (x: number, digits = 1): string => x.toFixed(digits).replace('.', ',');

/** Тики → «12,4 с» (60 тиков = 1 секунда) */
export const secs = (ticks: number, digits = 1): string => `${num(ticks / 60, digits)} с`;
/** Доля в процентах, целым числом: 37.6 → «38%» */
export const pct = (value: number): string => `${Math.round(value)}%`;

/** Байты по-человечески: 319 Б, 1,5 КБ, 2,3 МБ, 1,1 ГБ */
export function bytes(n: number): string {
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) [n, i] = [n / 1024, i + 1];
  return `${i ? num(n) : n} ${units[i]}`;
}

/** Сколько ударов без аварии: «1 удар», «2 удара» (мягкий заезд, Driver.bumps) */
export const bumpsText = (n: number): string => `${n} ${plural(n, 'удар', 'удара', 'ударов')}`;

/** Форма слова для числа n: plural(n, 'заезд', 'заезда', 'заездов'). Правила — русские, из Intl (@reely/strings) */
export const plural = (n: number, one: string, few: string, many: string): string =>
  pluralOf(n, { one, few, many, other: few }, 'ru');

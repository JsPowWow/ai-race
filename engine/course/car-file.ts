// Файл машины для гонки: сенсоры, слои, вариант мозга, веса — и облик (имя, цвет).
// Здесь только проверка: модуль не знает ни про страницу, ни про код игрока,
// поэтому его используют и вкладки, и расчёт финала в Web Worker, и скрипты в tools/.
import { isPlainObject, isString } from '@reely/basics';
import { layerSizes, checkBrain, LIMITS, type Brain } from '../net/brain.ts';
import { rayCount, BACK_SPREAD, BODIES, type Sensors, type BodyKind } from '../world/car.ts';
import { BUDGET, cost } from './build.ts';

// car@3 — мозг с памятью и дорожным знаком: сенсоры мгновение назад, знак и заметки (см. engine/net/brain.ts).
// Мозги car@1 и car@2 к ней не подходят: у них другое число входов.
export const FORMAT = 'ai-race/car@3';
const OLD_FORMATS = ['ai-race/car@1', 'ai-race/car@2', 'neuro-race/car@1'];

/** Цвета машин по умолчанию (если в файле своего нет) */
export const CAR_COLORS = ['#ffd60a', '#ff9f1c', '#ff3b30', '#ff3d7f', '#9b5cff', '#22d3ee', '#3ddc84', '#a3e635'];

export const NAME_MAX = 24;
export const CODE_MAX = 20000;

/** Файл машины, каким он пришёл: JSON от кого угодно, ни одному полю верить нельзя */
type RawCarFile = {
  format?: unknown; name?: unknown; color?: unknown; body?: unknown;
  sensors?: { count?: unknown; spread?: unknown; length?: unknown; back?: unknown; backLength?: unknown; backSpread?: unknown };
  layers?: unknown; brain?: unknown; think?: unknown; thinkSource?: unknown;
};

/** Проверенный файл машины. code — текст своего модуля think.js (только для варианта «Мой»), think ещё не выбран */
export type ParsedCar = {
  name: string; color: string | null; body: BodyKind | null;
  sensors: Sensors; sizes: number[]; brain: Brain; thinkId: string; code: string | null;
};

/** Проверить файл участника. Бросает Error с понятным текстом */
export function parseCarFile(input: unknown): ParsedCar {
  const file: RawCarFile = isPlainObject(input) ? input : {};
  if (isString(file.format) && OLD_FORMATS.includes(file.format)) {
    throw new Error(`${String(file.name || 'Машина').slice(0, NAME_MAX)}: файл старого формата (мозг без знака) — обучи мозг заново и сохрани файл`);
  }
  if (file.format !== FORMAT) {
    throw new Error(`это не файл машины (нет format: "${FORMAT}")`);
  }
  const name = String(file.name || 'Без имени').trim().slice(0, NAME_MAX) || 'Без имени';
  const fail = (msg: string): never => { throw new Error(`${name}: ${msg}`); };

  const color = isString(file.color) && /^#[0-9a-f]{6}$/i.test(file.color) ? file.color.toLowerCase() : null;
  // кузов — только облик: незнакомый (или его нет, как в старых файлах) — седан
  const body = BODIES.find((k) => k === file.body) ?? null;
  // старые файлы могли нести SVG-аватар: машины теперь объёмные, облик — цвет и кузов; это поле просто не читаем

  const s = file.sensors ?? {};
  const sensors: Sensors = { count: Number(s.count) | 0, spread: Number(s.spread), length: Number(s.length) };
  if (sensors.count < LIMITS.sensorsMin || sensors.count > LIMITS.sensorsMax) fail(`сенсоров должно быть от ${LIMITS.sensorsMin} до ${LIMITS.sensorsMax}`);
  if (!(sensors.spread >= 30 && sensors.spread <= 180)) fail('угол обзора вне 30–180°');
  if (!(sensors.length >= 80 && sensors.length <= 260)) fail('дальность вне 80–260 px');
  if (s.back) { // сенсоры назад — по желанию; в старых файлах их нет
    const back = Number(s.back) | 0, backLength = Number(s.backLength), backSpread = Number(s.backSpread ?? BACK_SPREAD);
    Object.assign(sensors, { back, backLength, backSpread });
    if (back < 0 || back > LIMITS.backMax) fail(`сенсоров назад — не больше ${LIMITS.backMax}`);
    if (!(backLength >= 40 && backLength <= 200)) fail('дальность сенсоров назад вне 40–200 px');
    if (!(backSpread >= 10 && backSpread <= 180)) fail('угол обзора сзади вне 10–180°');
  }

  const layers: unknown[] = Array.isArray(file.layers) ? file.layers : [];
  const hidden = layers.slice(1, -1).filter((n) => typeof n === 'number');
  const tooBig = hidden.length !== Math.max(0, layers.length - 2) || hidden.length > LIMITS.hiddenLayersMax
    || hidden.some((n) => !(n >= LIMITS.neuronsMin && n <= LIMITS.neuronsMax));
  if (tooBig) fail('сеть больше разрешённой');
  const price = cost({ sensors, hidden });
  if (price > BUDGET) fail(`сборка стоит ${price} очков, а бюджет — ${BUDGET}`);
  const sizes = layerSizes(rayCount(sensors), hidden);
  const brainError = checkBrain(file.brain, sizes);
  if (brainError) fail(brainError);

  const thinkId = String(file.think ?? '');
  let code = null;
  if (thinkId === 'mine') {
    if (!isString(file.thinkSource) || !file.thinkSource.trim()) return fail('вариант «Мой», но нет thinkSource');
    code = file.thinkSource.slice(0, CODE_MAX);
  }
  return { name, color, body, sensors, sizes, brain: file.brain as Brain, thinkId, code }; // мозг проверен checkBrain выше
}

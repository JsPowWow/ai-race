// Вызов другу ссылкой: машина (облик, сборка, мозг), трасса по seed и машины на дороге — прямо в адресе страницы.
// Сервер не нужен, а честно — благодаря детерминизму: по ссылке друг увидит ровно тот заезд, что был у тебя.
// Свой вариант мозга (thinkSource) в ссылку не кладём: чужой код на странице — только после ручного «Разрешить».
// Работает в браузере и в Node: CompressionStream, Blob и btoa есть и там, и там.
import { isPlainObject, isString } from '@reely/basics';
import { parseCarFile, type ParsedCar } from './car-file.ts';
import { TRAFFIC_LEVELS, type TrafficLevel } from '../world/traffic.ts';

/** Вызов: файл машины (как для гонки), фраза трассы и сколько машин на дороге */
export type Challenge = { car: object; seed: string; traffic: TrafficLevel };
/** Вызов из ссылки: машина уже проверена (parseCarFile), file — как пришла, для участника гонки */
export type ReceivedChallenge = { car: ParsedCar; file: object; seed: string; traffic: TrafficLevel };

/** Версия упаковки: поменяется формат — старые ссылки скажут понятное «устарела», а не сломаются молча */
const VERSION = 1;
export const SEED_MAX = 80;
/** Больше такого ссылка не бывает (самый большой мозг — около 10 тысяч знаков): защита от подсунутого мусора */
const LINK_MAX = 30000;
const JSON_MAX = 200000;
/** Как save() на странице: 5 знаков после запятой — мозг тот же, ссылка короче */
const round = (x: number): number => Math.round(x * 1e5) / 1e5;

/** Упаковать вызов в строку для адреса (base64url). Свой вариант мозга не кладём — бросает Error */
export async function packChallenge({ car, seed, traffic }: Challenge): Promise<string> {
  const parsed = parseCarFile(car);
  if (parsed.code !== null) throw new Error('свой вариант мозга («Мой») в ссылку не кладём — выбери встроенный на «Профиле» или отправь файл машины');
  const brain = { layers: parsed.brain.layers.map((l) => ({ weights: l.weights.map((row) => row.map(round)), biases: l.biases.map(round) })) };
  const file = { ...car, brain, thinkSource: undefined, trainedGenerations: undefined }; // undefined JSON не запишет
  const json = JSON.stringify({ v: VERSION, car: file, seed: seed.slice(0, SEED_MAX), traffic });
  return toBase64url(await squeeze(new TextEncoder().encode(json), 'compress'));
}

/** Распаковать вызов из ссылки и проверить всё, что в нём есть. Бросает Error с понятным текстом */
export async function unpackChallenge(link: string): Promise<ReceivedChallenge> {
  if (!/^[\w-]+$/.test(link) || link.length > LINK_MAX) throw new Error('ссылка испорчена: скопируй её целиком');
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(await squeeze(fromBase64url(link), 'decompress')));
  } catch {
    throw new Error('ссылка испорчена: скопируй её целиком');
  }
  if (!isPlainObject(data) || data.v !== VERSION) throw new Error('ссылка от другой версии игры — попроси прислать новую');
  const { car: file, seed, traffic } = data;
  const level = TRAFFIC_LEVELS.find((t) => t.id === traffic)?.id;
  if (!isString(seed) || !seed.trim() || seed.length > SEED_MAX || !level) throw new Error('в ссылке нет трассы');
  if (!isPlainObject(file)) throw new Error('в ссылке нет машины');
  const car = parseCarFile(file);
  if (car.code !== null) throw new Error(`${car.name}: в ссылке свой код мозга — такие машины приходят только файлом, с проверкой «Разрешить»`);
  return { car, file, seed, traffic: level };
}

/** Сжать или разжать байты (deflate-raw); разжатое — не больше JSON_MAX, чтобы короткая ссылка не раздулась в гигабайты */
async function squeeze(bytes: Bytes, how: 'compress' | 'decompress'): Promise<Bytes> {
  const stream = new Blob([bytes]).stream().pipeThrough(how === 'compress' ? new CompressionStream('deflate-raw') : new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Bytes[] = [];
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    const chunk = r.value;
    size += chunk.length;
    if (size > JSON_MAX) {
      await reader.cancel();
      throw new Error('слишком большая ссылка');
    }
    chunks.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

type Bytes = Uint8Array<ArrayBuffer>;

const toBase64url = (bytes: Bytes): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

const fromBase64url = (text: string): Bytes =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

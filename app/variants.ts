// Новый вариант мозга (#24). Его приносят два учителя: ты («Я учу») и рой («Учится само»).
// Твой мозг он сам не заменяет: сначала оба едут одинаковый контрольный заезд (engine/course/control.ts),
// и вердикт — ▲ лучше, ▼ хуже или = так же. Лучше — галочка «Брать лучшее само» (включена) берёт его сразу:
// мозг растёт без лишнего шага, прежний — в «Истории». Сняли галочку — рядом с трассой карточка «Взять», решаешь ты. Мозга ещё нет — первый вариант берём сразу: заменять нечего.
// Вкладки друг друга не знают: обе зовут propose() отсюда и рисуют ленту попыток компонентом components/tries.tsx.
import { signal, effect } from '@reely/dommy';
import { isPlainObject } from '@reely/basics';
import { hashString } from '../engine/core/utils.ts';
import { cloneBrain, type Brain } from '../engine/net/brain.ts';
import { controlRun, verdict, controlText, controlPower, legPower, type ControlLeg, type ControlResult, type Mark } from '../engine/course/control.ts';
import { getTrainingTrack, type Track } from '../engine/world/track.ts';
import { withTraffic, type TrafficLevel } from '../engine/world/traffic.ts';
import { state, thinkFn, on, emit, type Shape } from './state.ts';
import { setBrain } from './library.ts';
import { listen } from '@reely/dommy-kit';
import { stored, load, save, compactJson, asSaved } from './storage.ts';
import { fromEvents } from './signals.ts';

export type Source = 'teach' | 'train';

/** Вариант мозга: сам мозг, его форма и как его назвать в «Истории» */
export type Variant = { brain: Brain; config: Shape; by: Source; note: string };

/**
 * Попытка в ленте: чем кончилась. 'first' — мозга не было, вариант стал первым.
 * power — сила варианта на контрольном (0…1, controlPower), base — сила твоего мозга в тот момент (мозга нет — null):
 * по ним рисуется лестница прогресса
 */
export type Attempt = {
  id: number; mark: Mark | 'first'; text: string; result: string; label: string; taken: boolean;
  power: number; base: number | null;
  /** По трассам контрольного: сила варианта и доехал ли */
  legs: LegMark[];
  /** Твой мозг в тот момент по тем же трассам — с ним сравниваем ячейки (мозга не было — null) */
  baseLegs: LegMark[] | null;
  /** Первая из схлопнутых подряд — её подпись («поколение 25»), чтобы показать «поколения 25–36» */
  from?: string;
  /** Сколько таких подряд: рой каждое поколение приносит «лучше» того же твоего мозга — это одна строка, а не десять */
  count: number;
};

/** Трасса контрольного на табло: сила 0…1, время финиша (не доехал — null) и какую долю проехал */
export type LegMark = { power: number; seconds: number | null; progress: number };
const legMarks = (result: ControlResult, tracks: readonly Track[]): LegMark[] =>
  result.legs.map((leg, i) => ({ power: legPower(leg, tracks[i]), seconds: leg.seconds, progress: leg.progress }));

/** Вариант, который лучше твоего, ждёт «Взять» */
export type Offer = Variant & { attempt: Attempt };

/** Сколько попыток помнит лента: видно, как машина росла, а старое не мешает */
const FEED_SIZE = 12;

/** «Брать лучшее само»: вариант лучше — сразу твой, без карточки */
export const autoTake = stored<boolean>('autoTake', true);

const feeds = signal<Record<Source, readonly Attempt[]>>({ teach: [], train: [] });
const offers = signal<Record<Source, Offer | null>>({ teach: null, train: null });
export const feed = (source: Source): readonly Attempt[] => feeds.value[source];
export const offer = (source: Source): Offer | null => offers.value[source];

// ── контрольный заезд ──

/**
 * Мерка мозга — одна на весь сайт: те же три трассы на «Я учу» и в рое, что бы ты ни выбрал для езды.
 * Так «лучше» значит одно и то же везде, а по трассам видно, где мозг вырос: «Разминка» — цель урока 1,
 * «Змейка» — трасса, которой не учили, «Змейка» с машинами — цель урока 2
 */
const CONTROL: { id: string; traffic: TrafficLevel; name: string }[] = [
  { id: 'warmup', traffic: 'none', name: 'Разминка' },
  { id: 'snake', traffic: 'none', name: 'Змейка' },
  { id: 'snake', traffic: 'all', name: 'Змейка с машинами' },
];
let built: Track[] | null = null;
/** Трассы контрольного (строятся один раз) */
export const controlTracks = (): Track[] => (built ??= CONTROL.map((c) => withTraffic(getTrainingTrack(c.id), c.traffic)));
/** Трассы контрольного — короткими именами, по порядку */
export const CONTROL_NAMES = CONTROL.map((c) => c.name);
/** Трассы контрольного словами: «трассы «Разминка», «Змейка» и «Змейка с машинами»» */
export const controlNames = (): string => `трассы «${CONTROL_NAMES.slice(0, -1).join('», «')}» и «${CONTROL_NAMES.at(-1)}»`;

const tracksKey = (tracks: readonly Track[]) => tracks.map((t) => `${t.id}|${t.trafficLevel ?? 'none'}`).join();
const drive = (brain: Brain, config: Shape, tracks: readonly Track[]): ControlResult =>
  controlRun(tracks, { brain: cloneBrain(brain), think: thinkFn(config.think), sensors: config.sensors });

/** Твой мозг на трассах: считаем раз, пока мозг тот же (сменился — кэш чистит on('champion')) */
let yourCache = new Map<string, ControlResult>();
function yourResult(tracks: readonly Track[]): ControlResult | null {
  if (!state.champion) return null;
  const key = tracksKey(tracks);
  let result = yourCache.get(key);
  if (!result) yourCache.set(key, (result = drive(state.champion, state.config, tracks)));
  return result;
}

/** Твой мозг на контрольном: сила, по трассам и как проехал (мозга нет — null) */
export function yourControl(): { power: number; legs: LegMark[]; result: ControlResult } | null {
  const tracks = controlTracks();
  const result = yourResult(tracks);
  return result && { power: controlPower(result, tracks), legs: legMarks(result, tracks), result };
}

/** Твой мозг на трассе, где ты ездишь (для «ты против мозга»; мозга нет — null) */
export const yourLessonLeg = (lesson: Track): ControlLeg | null => yourResult([lesson])?.legs[0] ?? null;

// ── предложить и взять ──

let lastId = 0;
/** Рой приносит вариант каждое поколение, но лучший часто тот же, что и в прошлый раз: второй раз его не проверяем */
const lastBrain: Record<Source, string> = { teach: '', train: '' };

/**
 * Учитель принёс вариант: контрольный заезд, строка в ленте, а если лучше — карточка «Взять»
 * (или сразу «Взять», если стоит галочка). Тот же мозг, что и в прошлый раз, — ничего не делаем, вернём null.
 */
export function propose(proposed: Variant, label: string): Attempt | null {
  // меряем тот мозг, что сохранится, а не его точную копию: после F5 он должен ехать так же, как на табло
  const variant = { ...proposed, brain: asSaved(proposed.brain) };
  const source = variant.by;
  const json = JSON.stringify(variant.brain);
  // тот же, что в прошлый раз, или просто твой мозг (рой начал с него) — сравнивать не с чем
  if (json === lastBrain[source] || (state.champion && json === JSON.stringify(state.champion))) return null;
  lastBrain[source] = json;
  const tracks = controlTracks();
  const before = yourResult(tracks);
  const now = drive(variant.brain, variant.config, tracks);
  const judged = before && verdict(now, before, tracks);
  const attempt: Attempt = {
    id: ++lastId,
    mark: judged?.mark ?? 'first',
    text: judged?.text ?? 'первый мозг — теперь он твой',
    result: controlText(now),
    label,
    taken: false,
    power: controlPower(now, tracks),
    base: before && controlPower(before, tracks),
    legs: legMarks(now, tracks),
    baseLegs: before && legMarks(before, tracks),
    count: 1,
  };
  // тот же вердикт против того же твоего мозга — одна строка («поколения 29–88»), а не десять одинаковых;
  // в ней — самый сильный из слитых вариантов (с «Брать лучшее само» «лучше» сразу берётся — сливать нечего)
  const prev = feeds.peek()[source].at(-1);
  const repeat = !!prev && !prev.taken && prev.mark === attempt.mark && prev.mark !== 'first' && prev.base === attempt.base
    && !(attempt.mark === 'better' && autoTake.peek());
  const row: Attempt = repeat
    ? { ...(attempt.power > prev.power ? attempt : prev), id: prev.id, label: attempt.label, from: prev.from ?? prev.label, count: prev.count + 1 }
    : attempt;
  feeds.update((all) => ({ ...all, [source]: [...(repeat ? all[source].slice(0, -1) : all[source]), row].slice(-FEED_SIZE) }));
  if (row.mark === 'better') emit('did', 'brain:better'); // значок «Мозг подрос»
  if (row.mark === 'first' || (row.mark === 'better' && autoTake.peek())) return takeVariant(variant, row);
  if (row.mark === 'better') {
    // «Взять» ждёт самый сильный вариант: рой может принести «лучше твоего», но слабее прежнего предложения
    const waiting = offers.peek()[source];
    if (!waiting || attempt.power > waiting.attempt.power) offers.update((all) => ({ ...all, [source]: { ...variant, attempt: row } }));
    else if (repeat && waiting.attempt === prev) offers.update((all) => ({ ...all, [source]: { ...waiting, attempt: row } })); // строка та же, слилась
  }
  return row;
}

/** Вариант — в твой мозг. Возвращает строку ленты, отмеченную «взят» */
function takeVariant(variant: Variant, attempt: Attempt): Attempt {
  const source = variant.by;
  const taken = { ...attempt, taken: true };
  feeds.update((all) => ({ ...all, [source]: all[source].map((a) => (a === attempt ? taken : a)) }));
  // номер поколения — счёт роя, он идёт своим чередом: мозг его не меняет
  setBrain(cloneBrain(variant.brain), { config: structuredClone(variant.config), by: source, generation: state.generation, note: variant.note });
  return taken;
}

/** «Взять»: вариант становится твоим мозгом, прежний — в «Историю» */
export function take(source: Source): void {
  const now = offers.peek()[source];
  if (now) takeVariant(now, now.attempt);
}

/** «Не надо»: карточку убираем, строка в ленте остаётся */
export function dismiss(source: Source): void {
  offers.update((all) => ({ ...all, [source]: null }));
}

// Твой мозг сменился (взяли вариант, вернули из «Истории», поправили руками): прежние сравнения уже не про него
on('champion', () => {
  yourCache = new Map();
  offers.value = { teach: null, train: null };
});
// Другая форма сети: и твой мозг проедет иначе, и варианты старой формы уже не подходят
on('config', () => {
  yourCache = new Map();
  offers.value = { teach: null, train: null };
});
// Другая машина или сброс — её попытки начинаются заново
const forget = () => {
  yourCache = new Map(); // у другой машины — другой мозг
  feeds.value = { teach: [], train: [] };
  offers.value = { teach: null, train: null };
};
on('car', forget);
on('reset', forget);

// ── пережить F5 и закрытие вкладки: «Взять» и лента попыток не пропадают ──
// Рой мог полчаса искать мозг сильнее твоего — терять его из-за перезагрузки обидно. Помним в браузере,
// но только для того же мозга: сменился (другая машина, взял, сбросил) — старое не про него

const KEPT = 'variants';
// мозг на диске — с 5 знаками после запятой (compactJson): сравниваем так же, иначе после F5 он «другой»
const brainMark = (): number => (state.champion ? hashString(compactJson(state.champion)) : 0);
let restored = false;

function restore(): void {
  restored = true;
  const kept = load<unknown>(KEPT, null);
  if (!isPlainObject(kept) || kept.brain !== brainMark() || !isPlainObject(kept.feeds) || !isPlainObject(kept.offers)) return;
  const list = (x: unknown): Attempt[] => (Array.isArray(x) ? x.filter(isPlainObject) as Attempt[] : []);
  const one = (x: unknown): Offer | null => (isPlainObject(x) && isPlainObject(x.brain) && isPlainObject(x.attempt) ? x as Offer : null);
  const lists = { teach: list(kept.feeds.teach), train: list(kept.feeds.train) };
  const keptOffers = kept.offers;
  // строка ленты и карточка «Взять» — один и тот же объект (takeVariant ищет строку по ссылке): связываем по id
  const linked = (source: Source): Offer | null => {
    const o = one(keptOffers[source]);
    const row = o && lists[source].find((a) => a.id === o.attempt.id);
    return o && row ? { ...o, attempt: row } : null;
  };
  feeds.value = lists;
  offers.value = { teach: linked('teach'), train: linked('train') };
  lastId = Math.max(0, ...feeds.peek().teach.map((a) => a.id), ...feeds.peek().train.map((a) => a.id));
}
// машина открывается из гаража уже после загрузки модулей — тогда и вспоминаем
on('garage', () => {
  if (!restored) restore();
});
// рой в «Турбо» приносит варианты каждый кадр — пишем не чаще раза в секунду, но и не позже: «когда утихнет»
// в «Турбо» не наступает никогда, и закрытая вкладка теряла найденное «Взять». И ещё раз — перед уходом со страницы
let timer: ReturnType<typeof setTimeout> | null = null;
function persist(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  save(KEPT, { brain: brainMark(), feeds: feeds.peek(), offers: offers.peek() });
}
effect(() => {
  void feeds.value; void offers.value;
  if (restored && !timer) timer = setTimeout(persist, 1000);
});
listen(window, 'pagehide', () => { if (timer) persist(); });

/**
 * Твой мозг на контрольном как сигнал (табло «Рост мозга», цель урока). Объявлен после обработчиков выше:
 * на смену мозга сначала чистится кэш, потом сигнал пересчитывается
 */
export const yours = fromEvents(['champion', 'config', 'car', 'reset'], () => yourControl());

// «Я учу», обучение на заездах: мозг учится повторять за тобой — по эпохе за кадр, чтобы было видно,
// как падает ошибка. Учёба продолжает копию твоего мозга; выученное — новый вариант: контрольный заезд
// против твоего мозга, и если лучше — «Взять» (app/variants.ts). Сам мозг учёба не меняет.
//
// Учим не один мозг, а несколько попыток с разных случайных весов (TRIES) и берём ту, что дальше проехала
// трассу урока. Одни и те же заезды с клавиатуры (руль короткими нажатиями) дают то готовый мозг, то
// заглохший у старта: в опыте доезжала одна попытка из двух-трёх. Из пяти — почти всегда хоть одна (tools/teach-tries.mjs).
import { signal, effect, canvas } from '@reely/dommy';
import { isPlainObject } from '@reely/basics';
import { createBrain, cloneBrain, checkBrain } from '../../engine/net/brain.ts';
import type { Brain } from '../../engine/net/brain.ts';
import { trainEpoch, agreement, TEACH_THINK } from '../../engine/learn/imitation.ts';
import { controlRun } from '../../engine/course/control.ts';
import type { Sample } from '../../engine/learn/imitation.ts';
import { drawSeries } from '../../engine/draw/netviz.ts';
import { state, sizesOf, brainTitle, thinkVariant, thinkVariants, thinkFn, on } from '../state.ts';
import { stored } from '../storage.ts';
import { bestRun, trainingSamples } from '../runs.ts';
import { propose, yourLessonLeg } from '../variants.ts';
import { getTrainingTrack, type Track } from '../../engine/world/track.ts';
import { withTraffic, TRAFFIC_LEVELS } from '../../engine/world/traffic.ts';
import { fromEvents, SHAPE_EVENTS } from '../signals.ts';
import { plural, num } from '../format.ts';
import { Seg, type Choice } from '../components/controls.tsx';

/** Трасса урока — та, где ты ездишь: на ней (и ещё на одной) вариант едет контрольный заезд */
export const lessonTrack = (): Track => withTraffic(getTrainingTrack(state.drive.trackId), state.drive.traffic);

const sec = (s: number) => `${num(s)} с`;
const triesText = (n: number) => `${n} ${plural(n, 'попытки', 'попыток', 'попыток')}`;

/**
 * Ты против мозга на трассе урока: твой лучший финиш из «Моих заездов» (та же трасса и те же машины)
 * и мозг на контрольном — там тот же трафик с первого тика. Нечего сравнивать — пустая строка.
 */
export const duel = fromEvents(['save', 'champion', 'config', 'car', 'reset'], (): string => {
  const track = lessonTrack();
  const best = bestRun(track.name, state.drive.traffic);
  // секунды — до десятых, как на экране: иначе «22,4 и 22,3 — быстрее на 0,2»
  const tenths = (s: number) => Math.round(s * 10) / 10;
  const you = best ? tenths(best.ticks / 60) : null;
  let leg;
  try {
    leg = yourLessonLeg(track);
  } catch {
    return ''; // think.js сломан — мозг не поедет; что не так, скажет вкладка «Код»
  }
  if (you === null && !leg) return '';
  // на какой трассе сравниваем — словами: после роя тут может стоять «Змейка» с машинами, а ездил ты по «Разминке»
  const machines = state.drive.traffic === 'none' ? '' : `, ${TRAFFIC_LEVELS.find((t) => t.id === state.drive.traffic)?.title.toLowerCase() ?? ''}`;
  const youText = `«${track.name}»${machines} — ${you === null ? 'ты: ещё не доезжал' : `ты: ${sec(you)}`}`;
  if (!leg) return `${youText} · мозга пока нет`;
  if (leg.seconds === null) return `${youText} · мозг: ${leg.status === 'crashed' ? `разбивается на ${leg.lap}-м круге` : 'не доезжает'}`;
  const brain = tenths(leg.seconds);
  const brainText = `${youText} · мозг: ${sec(brain)}`;
  if (you === null) return brainText;
  const diff = tenths(you - brain);
  if (Math.abs(diff) < 0.1) return `${brainText} — поровну`;
  return `${brainText} — ${diff < 0 ? 'ты' : 'мозг'} быстрее на ${sec(Math.abs(diff))}`;
});

/** Меньше примеров — учить не на чем: это около 3 секунд езды (60 примеров в секунду) */
export const MIN_SAMPLES = 200;

/** Сколько раз пройти по всем примерам (эпох) — простыми словами */
const REPEATS: Choice<number>[] = [{ id: 10, title: 'Мало' }, { id: 20, title: 'Средне' }, { id: 50, title: 'Много' }];
/** Насколько сильно двигать веса за раз (шаг обучения) */
const RATES: Choice<number>[] = [{ id: 0.01, title: 'Чуть-чуть' }, { id: 0.05, title: 'Обычно' }, { id: 0.2, title: 'Сильно' }, { id: 1, title: 'Очень' }];

/** Сколько эпох и какой шаг — помним между заходами. Чего нет среди кнопок (старые настройки) — по умолчанию */
type Settings = { epochs: number; rate: number };
const isSettings = (v: unknown): v is Settings =>
  isPlainObject(v) && REPEATS.some((r) => r.id === v.epochs) && RATES.some((r) => r.id === v.rate);
const settings = stored<Settings>('teach', { epochs: 20, rate: 0.05 }, isSettings);
const change = (next: Partial<Settings>) => settings.update((now) => ({ ...now, ...next }));

/** Сколько попыток учить разом: каждая — с своих случайных весов, берём лучшую */
export const TRIES = 5;

/**
 * Идёт обучение: чему учим (попытки — копии мозга, на странице он не меняется, пока не доучится) и на чём.
 * Попытки учатся по очереди, по эпохе за кадр: done — сколько эпох уже прошло у всех вместе.
 */
type Lesson = { brains: Brain[]; samples: Sample[]; total: number; runs: number; fresh: boolean; before: string; done: number; round: number[] };
export const lesson = signal<Lesson | null>(null);
/** Средняя по попыткам ошибка после каждой эпохи — для графика; после обучения остаётся на экране */
const losses = signal<readonly number[]>([]);
/** Эпох уже прошло */
export const epoch = () => losses.value.length;
/** Почему обучение остановилось, не доучившись ('' — не останавливалось) */
export const stopped = signal('');
/** «Как учится» раскрыт */
const open = signal(false);

// ── вариант «думания»: обучение на примерах работает только с «Плавным» (см. engine/learn/imitation.ts) ──

const think = fromEvents(SHAPE_EVENTS, () => ({ now: state.config.think, can: !!thinkVariants()[TEACH_THINK] }));
const titleOf = (id: string) => thinkVariant(id)?.title ?? id;
/** В think.js есть «Плавный» — без него учиться на примерах нельзя */
export const canLearn = () => think().can;
/** Учёба сменит вариант мозга? Тогда скажем об этом заранее, а не молча */
export function thinkSwitch(): string {
  if (!think().can) return `В think.js нет варианта «${TEACH_THINK}» — на примерах учится только он. Верни его на вкладке «Код».`;
  if (think().now === TEACH_THINK) return '';
  return `Учёба переключит «Как думает» с «${titleOf(think().now)}» на «${titleOf(TEACH_THINK)}»: на примерах учится только плавный мозг.`;
}

// ── обучение ──

/** Начать учиться на отмеченных заездах. Нет мозга — начинаем со случайных весов */
export function startTraining(): void {
  const { samples, runs } = trainingSamples(sizesOf()[0]);
  if (samples.length < MIN_SAMPLES || !canLearn()) return;
  // есть мозг — первая попытка продолжает его, остальные начинают с новых случайных весов: вдруг твой застрял
  const start = (i: number): Brain => (state.champion && i === 0 ? cloneBrain(state.champion) : createBrain(sizesOf()));
  lesson.value = {
    brains: Array.from({ length: TRIES }, (_, i) => start(i)),
    samples, total: settings.peek().epochs, runs: runs.length,
    fresh: !state.champion,
    before: brainTitle(),
    done: 0, round: [],
  };
  losses.value = [];
  stopped.value = '';
  open.value = true;
}

function stop(why: string): void {
  if (!lesson.peek()) return;
  lesson.value = null;
  stopped.value = why;
}
// Пока учился, пересели в другую машину или поменяли форму сети (в «Профиле») — выученное сюда уже не подходит
on('car', () => stop('Обучение остановлено: ты пересел в другую машину.'));
on('config', () => {
  const now = lesson.peek();
  if (now && checkBrain(now.brains[0], sizesOf())) stop('Обучение остановлено: поменялась форма сети, выученное к ней не подходит.');
});

/** Что показать, когда доучился: текст баннера и стал ли вариант твоим мозгом */
export type Learned = { text: string; taken: boolean };

/**
 * Одна эпоха (зовёт кадровый цикл, пока идёт обучение). Доучился — вариант идёт на контрольный заезд,
 * возвращаем, чем кончилось; иначе null.
 */
export function trainStep(): Learned | null {
  const now = lesson.peek();
  if (!now) return null;
  const turn = now.done % TRIES;
  now.round.push(trainEpoch(now.brains[turn], now.samples, settings.peek().rate));
  now.done++;
  if (turn === TRIES - 1) { // эпоха прошла у всех попыток — точка на графике
    const mean = now.round.reduce((a, b) => a + b, 0) / TRIES;
    now.round = [];
    losses.update((list) => [...list, mean]);
  }
  if (now.done < now.total * TRIES) return null;
  lesson.value = null;
  const { brain, finished } = bestTry(now.brains);
  const match = Math.round(agreement(brain, now.samples) * 100);
  const switched = state.config.think !== TEACH_THINK;
  const base = now.before.replace(/(, доучен| \+ твои заезды).*$/, ''); // «…, доучен…, доучен…» не копим
  const runs = `${now.runs} ${plural(now.runs, 'заезде', 'заездах', 'заездах')}`;
  const attempt = propose({
    brain,
    config: { ...state.config, think: TEACH_THINK },
    by: 'teach',
    note: `${now.fresh ? 'выучен' : `${base}, доучен`} на твоих заездах (${now.runs})`,
  }, `учёба на ${runs}`);
  const outcome = finished ? `доехали ${finished} из ${triesText(TRIES)}, взял лучшую` : `ни одна из ${triesText(TRIES)} не доехала`;
  // что было внутри «учёбы» — одной фразой, иначе она выглядит как фокус: нажал — и мозг поехал
  const first = losses.peek()[0], lastLoss = losses.peek().at(-1);
  const how = first !== undefined && lastLoss !== undefined
    ? `Мозг ${now.total} ${plural(now.total, 'раз', 'раза', 'раз')} пересмотрел ${now.samples.length} ${plural(now.samples.length, 'твой пример', 'твоих примера', 'твоих примеров')} и подгонял веса (ошибка ${num(first, 3)} → ${num(lastLoss, 3)}). `
    : '';
  // «всего 45%, а едет лучше меня?» — совпадать в каждом кадре не нужно: нажал руль на миг позже — пример не совпал
  const repeats = `${how || 'Мозг '}${how ? 'Жмёт' : 'жмёт'} те же кнопки, что ты, в ${match}% примеров — в остальных обычно на миг раньше или позже (${outcome})`;
  if (!attempt) return { text: `${repeats}. Едет так же, как твой`, taken: false };
  const advice = finished ? '' : '. Прокатись ещё пару чистых кругов — плавнее, без рывков руля — или поставь «Много» в «Как учится»';
  if (attempt.mark === 'first') return { text: `${repeats}${finished ? ' и едет сам' : ''}${switched ? `, думает теперь «${titleOf(TEACH_THINK)}»` : ''}${advice}`, taken: true };
  if (attempt.taken) return { text: `Новый вариант лучше: ${attempt.text}. Взят — прежний в «Истории»`, taken: true };
  if (attempt.mark === 'better') return { text: `Новый вариант лучше: ${attempt.text}. Жми «Взять мозг лучше» на трассе`, taken: false };
  return { text: `${attempt.mark === 'worse' ? 'Новый вариант хуже' : 'Новый вариант едет так же'}: ${attempt.text}. Твой мозг остался прежним${advice}`, taken: false };
}

/** Лучшая попытка — та, что быстрее (или дальше) проехала трассу урока; и сколько попыток доехали */
function bestTry(brains: Brain[]): { brain: Brain; finished: number } {
  const track = lessonTrack();
  const think = thinkFn(TEACH_THINK);
  const runs = brains.map((brain) => controlRun([track], { brain, think, sensors: state.config.sensors }));
  const best = runs.reduce((b, r, i) => (r.score < runs[b].score ? i : b), 0);
  return { brain: brains[best], finished: runs.filter((r) => r.legs[0].seconds !== null).length };
}

// ── «Как учится»: график ошибки, эпохи и шаг ──

const chart = canvas({ id: 'lossChart', className: 'chart', aria: { ariaLabel: 'Ошибка по эпохам' } });
const drawLoss = (values: readonly number[]) => drawSeries(chart, [...values], { label: 'эпоха за эпохой линия ползёт вниз' });
/** Перерисовать график (сменилась тема или размер) */
export const redrawLoss = () => drawLoss(losses.peek());

function summary(): string {
  const loss = losses.value.at(-1);
  if (loss === undefined) return 'Здесь появится график ошибки: чем ниже, тем точнее мозг повторяет за тобой.';
  const total = lesson.value?.total;
  return `Эпоха ${epoch()}${total ? ` из ${total}` : ''} · ошибка ${num(loss, 3)} (средняя у ${TRIES} попыток)`;
}

export function LearnBox(): Node {
  effect(() => drawLoss(losses.value)); // новая эпоха — новая точка на графике
  return (
    <details className="learn-box" open={open} onToggle={(e) => {
      open.value = e.currentTarget.open;
      if (open.value) redrawLoss(); // свёрнутый холст был без размера
    }}>
      <summary>Как учится</summary>
      {chart}
      <p className="note" id="lrSummary">{summary}</p>
      <div className="field stack">
        <span className="lbl">Сколько повторять</span>
        <Seg label="Сколько повторять" items={REPEATS} value={() => settings.value.epochs} pick={(epochs) => change({ epochs })} />
      </div>
      <div className="field stack">
        <span className="lbl">Как сильно поправлять</span>
        <Seg label="Как сильно поправлять" items={RATES} value={() => settings.value.rate} pick={(rate) => change({ rate })} />
      </div>
      <p className="hint">Повторять — сколько раз пройти по всем твоим примерам (один проход — эпоха). Поправлять — насколько сильно двигать веса за раз: слишком сильно — мозг скачет и не учится. Учатся сразу {triesText(TRIES)} с разных случайных весов (есть мозг — одна продолжает его): с одних и тех же примеров они выходят разными. Лучшая по трассе урока — новый вариант: он проедет контрольный заезд, и под трассой будет видно, лучше он или хуже.</p>
    </details>
  );
}

// Финал, шаг 3: шоу. Показываем посчитанную запись этапа: отсчёт, машины на трассе, HUD, баннер в конце.
// Тик меняется каждый кадр, поэтому он — обычная переменная; таблице раз в BOARD_EVERY кадров
// отдаём порядок машин (boardOrder), а не перестраиваем её на каждый кадр.
import { emit } from '../state.ts';
import { batch, computed, effect, signal, untracked } from '@reely/dommy';
import { isSuperfinal, stageLabel, trafficSnapshot } from '../../engine/world/rally.ts';
import { getTrainingTrack } from '../../engine/world/track.ts';
import { startCountdown, stopCountdown, updateCountdown } from '../countdown.ts';
import { drawScene, setHud, lapText, showBanner, hideBanner } from '../stage.ts';
import { field, bold } from '../ui.ts';
import { secs } from '../format.ts';
import { StageReplay, countStatuses, drawStage, drawProgressStrip, stripSpace } from './show.ts';
import type { Placed, ReplayRow } from './show.ts';
import { calc, STAGE_COUNT } from './calc.ts';
import type { Calc } from './calc.ts';
import { pool, racers } from './works.ts';
import type { FinalEntry } from './entries.ts';
import { flipRows } from '../components/flip-rows.ts';
import { openPodium, podiumOpen } from './podium.tsx';

// Обновлять таблицу раз в столько кадров — раз в секунду. Чаще нельзя: строка переезжает 250 мс,
// а флапы долистывают имя за ~0,4 с — при частых перестановках строки вечно в пути и наезжают друг на друга,
// а на табло вместо имён мелькают «~ЖАВ~Я» и «·%» (при двух обновлениях в секунду плитки листались почти всё время)
const BOARD_EVERY = 60;

/** Строки таблицы финала (board.tsx) переезжают плавно: порядок меняем только через boardRows.run */
export const boardRows = flipRows();

/** ready — стоим (в начале или после финиша этапа), counting — «3… 2… 1…», running — едут, paused — пауза посреди этапа */
export type Phase = 'ready' | 'counting' | 'running' | 'paused';
export type CameraMode = 'follow' | 'fit';

/** Какой этап показываем (0…STAGES, последний — суперфинал) */
export const stage = signal(0);
export const replay = signal<StageReplay | null>(null);
export const phase = signal<Phase>('ready');
export const speed = signal(1);
export const camera = signal<CameraMode>('follow');
/** Этапы, которые уже досмотрели до конца: после них таблица показывает общий зачёт */
export const watched = signal<ReadonlySet<number>>(new Set());
/** Порядок машин для таблицы — обновляется не каждый кадр */
export const boardOrder = signal<Placed[]>([]);
/** Что ищут в таблице */
export const query = signal('');
/** Тик записи, который сейчас на экране */
let tick = 0;

/** Участник, которого ищут: сначала точный ник, потом часть ника или имени машины */
export const found = computed((): FinalEntry | null => {
  const q = query.value.trim().toLowerCase();
  if (!q) return null;
  const { entries } = pool.value;
  return entries.find((x) => x.author.toLowerCase() === q)
    ?? entries.find((x) => x.author.toLowerCase().includes(q) || x.name.toLowerCase().includes(q))
    ?? null;
});
/** Сколько участников подходит под поиск: больше одного — подскажем уточнить (подсвечен всегда один) */
export const matches = computed((): number => {
  const q = query.value.trim().toLowerCase();
  return q ? pool.value.entries.filter((x) => x.author.toLowerCase().includes(q) || x.name.toLowerCase().includes(q)).length : 0;
});
/** Идёт этап (или стоит на паузе): таблица показывает живой порядок */
export const live = () => phase.value === 'running' || phase.value === 'paused';

// Новый расчёт — смотрим с первого этапа; расчёт сброшен — показывать нечего
effect(() => {
  const done = calc.value;
  untracked(() => {
    watched.value = new Set();
    if (done) selectStage(0, done);
    else {
      stopCountdown();
      replay.value = null;
      phase.value = 'ready';
    }
  });
});

export function selectStage(i: number, done = calc.peek()): void {
  if (!done) return;
  stopCountdown();
  const rows: ReplayRow[] = [];
  for (const entry of done.entries) {
    const result = done.results[i].get(entry.id);
    if (result && !entry.dq) rows.push({ entry, result });
  }
  const next = new StageReplay(done.tracks[i], rows);
  tick = 0;
  boardRows.run(() => batch(() => {
    stage.value = i;
    replay.value = next;
    phase.value = 'ready';
    boardOrder.value = next.order(0);
  }));
}

/**
 * Какой этап запустит «Старт»: досмотрели этот — следующий (иначе ведущий забудет переключить, и залу покажут
 * повтор). Суперфинал последний — его можно только пересмотреть
 */
export function upcoming(): number {
  const i = stage.value;
  return watched.value.has(i) && i + 1 < STAGE_COUNT ? i + 1 : i;
}

/** Кнопка «Старт этапа» / «Пауза» / «Дальше» */
export function play(): void {
  if (phase.peek() === 'ready') {
    const next = untracked(upcoming);
    if (next !== stage.peek()) selectStage(next);
  }
  const now = replay.peek();
  if (!now) return;
  switch (phase.peek()) {
    case 'running':
      phase.value = 'paused';
      boardOrder.value = now.order(tick);
      break;
    case 'paused':
      phase.value = 'running';
      break;
    case 'ready':
      podiumOpen.value = false; // поехали снова — пьедестал не загораживает трассу
      hideBanner(); // «Этап 3: быстрее всех…» к старту следующего этапа уже не новость
      tick = 0;
      phase.value = 'counting';
      boardOrder.value = now.order(0);
      startCountdown();
      break;
    case 'counting':
      break; // кнопка и так выключена
  }
}

function stageEnded(done: Calc, now: StageReplay): void {
  const i = stage.peek();
  const order = now.order(tick);
  // этап доехал — таблица переходит к общему зачёту: строки переезжают на свои новые места
  boardRows.run(() => batch(() => {
    phase.value = 'ready';
    watched.update((seen) => new Set([...seen, i]));
    boardOrder.value = order;
  }));
  if (isSuperfinal(i)) {
    openPodium(); // пьедестал и номинации поверх трассы — app/final/podium.tsx
    emit('did', 'final:superfinal');
  } else {
    const leader = order[0]?.row.entry;
    showBanner(leader ? `${stageLabel(i)}: быстрее всех ${leader.name}` : `${stageLabel(i)} завершён`, 4000);
  }
}

/** Кадр шоу: отсчёт, ход записи, рисунок */
export function frame(frameNo: number): void {
  if (updateCountdown() && phase.peek() === 'counting') phase.value = 'running';
  const now = replay.peek();
  const done = calc.peek();
  if (!now || !done) {
    drawWaiting();
    return;
  }
  if (phase.peek() === 'running') {
    tick = Math.min(tick + speed.peek(), now.length);
    if (tick >= now.length) stageEnded(done, now);
    else if (frameNo % BOARD_EVERY === 0) boardRows.run(() => (boardOrder.value = now.order(tick)));
  }
  drawReplay(now);
}

/** До расчёта: пустая разминочная трасса и подсказка, что делать */
function drawWaiting(): void {
  drawScene(getTrainingTrack('warmup'));
  const count = racers.peek().length;
  setHud([bold('Большой финал'), count ? field('участников', count) : 'загрузите работы', calc.peek() ? '' : 'потом — «Посчитать финал»']);
}

function drawReplay(now: StageReplay): void {
  const order = now.order(tick);
  const foundId = found.peek()?.id ?? null;
  // камера — за найденным участником, иначе за первым, кто ещё едет
  const target = order.find((x) => x.row.entry.id === foundId) ?? order.find((x) => x.car.status === 'driving') ?? order[0];
  const { track } = now;
  const follow = target && { x: target.car.x, y: target.car.y, angle: target.car.angle }; // камере нужно только где машина
  drawScene(track, { camera: camera.peek(), follow, traffic: trafficSnapshot(track, tick), tick, under: stripSpace() });
  drawStage(order, { foundId });
  drawProgressStrip(order, { foundId });
  const count = countStatuses(order);
  setHud([
    bold(stageLabel(stage.peek())),
    field('время', secs(tick)),
    target ? lapText(track, track.startS + target.car.progress * (track.finishS - track.startS)) : '',
    field('на трассе', count.driving),
    field('финиш', count.finished),
    field('сошли', count.out),
    speed.peek() > 1 ? `×${speed.peek()}` : '',
  ]);
}

// «Гонка», сам заезд: все участники на одной секретной трассе, тик за тиком, после отсчёта «3 — 2 — 1».
// Машины двигает кадровый цикл (tickRace); страница узнаёт итоги через сигналы: таблица, номинации, кнопка старта.
import { effect, signal, untracked } from '@reely/dommy';
import { Car, maxTicksFor, SOFT_BUMPS } from '../../engine/world/car.ts';
import { withTraffic } from '../../engine/world/traffic.ts';
import type { TrafficLevel } from '../../engine/world/traffic.ts';
import { lapOf, type Track } from '../../engine/world/track.ts';
import { state, emit, on, persist } from '../state.ts';
import { reportGoal } from '../goals.ts';
import { seedTrack } from '../tracks.ts';
import { num, secs } from '../format.ts';
import { startCountdown, stopCountdown, updateCountdown } from '../countdown.ts';
import { trafficOn, showBanner, bumpBanner } from '../stage.ts';
import { entrants } from './race-entrants.tsx';
import type { Entrant } from './race-entrants.tsx';
import { standings, resultText, nominations, winStreak, beatBots, yourRace, driverRace, botLesson } from './race-results.ts';
import type { Racer, Award } from './race-results.ts';
import type { FlapRow } from '../components/flap-board.tsx';
import { flipRows } from '../components/flip-rows.ts';
import { steerWith, applyKeys, buzz } from '../manual-drive.ts';
import { cockpitTip } from '../components/view-switch.tsx';

export const DEFAULT_SEED = 'урок-1';
/** Как часто обновлять таблицу во время заезда: раз в столько кадров (чаще глаз не успевает) */
const BOARD_EVERY_FRAMES = 6;
/** Места на табло-флапах — три раза в секунду: флапы успевают долистаться */
const FLAPS_EVERY_FRAMES = 20;
/** Отставание едущих — раз в секунду: чаще цифры только мельтешат */
const GAPS_EVERY_FRAMES = 60;

/** Строка таблицы. podium — 'p1'…'p3' у доехавших на пьедестал */
export type BoardRow = { entrant: Entrant; result: string; podium: string | null };

/** Заезд. Меняется каждый тик, поэтому это обычный объект, а не сигнал: кадры рисуются из него */
export const race = {
  track: null as Track | null, // трассу строим, когда вкладку открыли в первый раз
  cars: [] as Racer<Entrant>[],
  tick: 0,
  maxTicks: 0,
  /** Докуда доехал лидер к каждому тику: по нему отставание — «лидер был здесь столько-то секунд назад» */
  leaderAt: [] as number[],
  running: false,
  finished: false,
};

/** Трасса гонки: фраза и машины на дороге. Помним между визитами; поменяли — все на старт заново */
export const trackChoice = signal<{ seed: string; traffic: TrafficLevel }>({ seed: state.race.seed, traffic: state.race.traffic });

export function chooseTrack(seed: string, traffic: TrafficLevel): void {
  state.race = { seed: seed.trim(), traffic };
  trackChoice.value = { ...state.race };
  persist();
  prepare();
}

/** Сколько тиков за кадр: ×1, ×2, ×4, ×8 */
export const speed = signal(1);
/** Нажали «Старт гонки»: кнопка теперь — «Заново» */
export const started = signal(false);
/** Таблица и номинации — для страницы */
export const board = signal<readonly BoardRow[]>([]);
export const awards = signal<readonly Award[]>([]);
/** Строки таблицы (race-board.tsx) при обгоне переезжают плавно: таблицу меняем только через boardRows.run */
export const boardRows = flipRows();
/** Колонки табло-флапов над трассой */
export type FlapKey = 'place' | 'name' | 'lap' | 'gap';
/** Табло-флапы: все по местам (сколько показать, решает табло) */
export const flaps = signal<readonly FlapRow<FlapKey>[]>([]);

/** Поставить всех на старт: трасса по seed, у каждого участника с работающим мозгом — своя машина */
export function prepare(): void {
  // уровень трафика берём из списка на странице; чужое значение из хранилища makeTraffic просто не узнает
  const track = withTraffic(seedTrack(state.race.seed || DEFAULT_SEED), state.race.traffic as TrafficLevel);
  race.track = track;
  // у тебя за рулём мозга нет (think — null): машина едет от пульта, его наполняет applyKeys()
  race.cars = entrants.peek().filter((e) => e.think || e.source === 'driver').map((entrant) => ({ entrant, car: new Car(track, { ...entrant, bumps: SOFT_BUMPS }) }));
  Object.assign(race, { tick: 0, maxTicks: maxTicksFor(track), running: false, finished: false, leaderAt: [track.startS] });
  stopCountdown();
  started.value = false;
  awards.value = [];
  gaps.clear();
  publishBoard();
  publishFlaps();
  steerHere();
}

/** Ты за рулём в этой гонке (или null) */
export const driver = (): Racer<Entrant> | null => race.cars.find((r) => r.entrant.source === 'driver') ?? null;

/** Клавиши и пульт — машине, где ты за рулём. Только на «Гонке»: «Я учу» отдаёт их своей машине сам */
export function steerHere(): void {
  if (state.tab === 'race') steerWith(driver()?.car.controls ?? null);
}

// Участники поменялись — заезд заново. Пока вкладку не открывали, трассу не строим: это сделает первый prepare()
effect(() => {
  void entrants.value; // читаем список — значит, подписаны на его перемены
  if (untracked(() => race.track)) untracked(prepare);
});

export function start(): void {
  prepare();
  if (!race.cars.length) return showBanner('Добавь участников');
  startCountdown();
  started.value = true;
}

/** Кадр гонки: отсчёт, потом speed тиков */
export function tickRace(frameNo: number): void {
  if (updateCountdown() && !race.finished) race.running = true;
  if (!race.running) return;
  advance();
  if (frameNo % BOARD_EVERY_FRAMES === 0) publishBoard();
  if (frameNo % FLAPS_EVERY_FRAMES === 0) publishFlaps(frameNo % GAPS_EVERY_FRAMES === 0);
}

/** Несколько тиков за кадр: все машины видят один и тот же трафик */
function advance(): void {
  const { track } = race;
  if (!track) return;
  const me = driver();
  // пока ты едешь, время — настоящее: ×4 под руками не проедешь
  const ticks = me && !me.car.done ? 1 : speed.peek();
  for (let k = 0; k < ticks; k++) {
    const traffic = trafficOn(track, race.tick);
    const handsOn = !!me && !me.car.done;
    if (handsOn) applyKeys(me.car.speed);
    // ещё не тронулся с места — не «глохнет»: человек мог засмотреться на старте, время и так идёт
    if (handsOn && me.car.distance === 0) me.car.lastImprove = me.car.ticks;
    let driving = 0;
    let lead = race.leaderAt[race.tick] ?? track.startS;
    const myBumps = me?.car.bumps ?? 0;
    for (const { car } of race.cars) {
      car.step(track, race.maxTicks, traffic);
      if (!car.done) driving++;
      lead = Math.max(lead, car.bestS);
    }
    race.tick++;
    race.leaderAt[race.tick] = lead;
    if (handsOn && me.car.done) driverDone(me);
    else if (handsOn && me.car.bumps > myBumps) {
      buzz();
      bumpBanner(me.car, SOFT_BUMPS);
    }
    if (!driving) return finish();
  }
}

/** Ты доехал или разбился, а гонка идёт дальше: сказать сразу, а не когда доедут все */
function driverDone(me: Racer<Entrant>): void {
  if (me.car.status !== 'finished') {
    const crashed = me.car.status === 'crashed';
    if (crashed) buzz();
    const tip = crashed ? cockpitTip() : '';
    const head = crashed ? 'Авария!' : me.car.status === 'stalled' ? 'Заглох.' : 'Время вышло.';
    return showBanner(`R или «Заново» — новый старт.${tip ? ` ${tip}` : ''}`, tip ? 4200 : 2600, head);
  }
  const place = standings(race.cars).indexOf(me) + 1;
  showBanner(secs(me.car.finishTick ?? me.car.ticks), 2600, place === 1 ? 'Ты первый!' : `Финиш: ${place}-й`, 'finish');
}

function finish(): void {
  race.running = false;
  race.finished = true;
  publishBoard();
  publishFlaps();
  if (!race.track) return;
  const you = yourRace(race.cars, race.track);
  const hands = driverRace(race.cars, race.track);
  const lesson = botLesson(race.cars); // «Дедушка» сошёл — объясняем почему, а не оставляем «сломанным ботом»
  awards.value = [...(hands ? [{ ...hands, you: true }] : []), ...(you ? [{ ...you, you: true }] : []), ...nominations(race.cars, race.track), ...(lesson ? [lesson] : [])];
  const [winner] = standings(race.cars);
  const won = winner?.car.status === 'finished';
  showBanner(!won ? 'Никто не доехал' : winner.entrant.source === 'driver' ? 'Победа за тобой!' : `Победил ${winner.entrant.name}!`, 3000);
  if (won && winner.entrant.source === 'mine') emit('did', 'race:won'); // значок «Быстрее ботов»
  if (won && winner.entrant.source === 'driver') emit('did', 'race:hands'); // значок «Сам быстрее всех»
  // шаг урока «Гонка» засчитан, когда доехала гонка с твоей машиной (свой мозг или гибрид), а не одни боты:
  // следующий шаг — «разбери, почему победил», а разбирать до финиша нечего
  if (entrants.peek().some((e) => e.source === 'mine' || e.source === 'cross')) emit('did', 'race:start');
  streak = winStreak(streak, state.race.seed || DEFAULT_SEED, beatBots(race.cars));
  reportStreak();
}

// ── цель урока 5: обогнать всех ботов на трёх трассах подряд, не перебирая их ──

/** Трассы (seed), на которых твой мозг обогнал всех ботов подряд. Новый мозг — серия заново */
let streak: string[] = [];
const STREAK_GOAL = 3;
function reportStreak(): void {
  const n = Math.min(streak.length, STREAK_GOAL);
  const text = !streak.length ? 'Обгони всех ботов — серия побед начнётся'
    : n >= STREAK_GOAL ? `Цель достигнута: ${STREAK_GOAL} трассы подряд — «${streak.slice(-STREAK_GOAL).join('», «')}»`
    : `Побед подряд: ${n} из ${STREAK_GOAL} — «${streak.join('», «')}». Дальше — новая трасса`;
  reportGoal('race', { share: n / STREAK_GOAL, text, reached: n >= STREAK_GOAL });
}
on('champion', () => {
  streak = [];
  reportStreak();
});
reportStreak();

/** Таблица сейчас — каждый раз новые строки: так строки на странице узнают, что результат поменялся */
function publishBoard(): void {
  const { track } = race;
  if (!track) return;
  const rows = standings(race.cars).map(({ entrant, car }, i) => ({
    entrant,
    result: resultText(car, track),
    podium: car.status === 'finished' && i < 3 ? `p${i + 1}` : null,
  }));
  boardRows.run(() => (board.value = rows));
}

// ── табло-флапы ──

/** Тики → «12,4» без «с»: в табло секунды и так понятны */
const short = (ticks: number) => num(ticks / 60);

/** Когда лидер впервые доехал до s: первый тик, где leaderAt ≥ s (leaderAt только растёт — ищем делением пополам) */
function tickLeaderPassed(s: number): number {
  const at = race.leaderAt;
  let lo = 0;
  let hi = at.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((at[mid] ?? Infinity) >= s) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Последнее показанное отставание едущих (по id участника): между пересчётами табло держит его */
const gaps = new Map<number, string>();

/**
 * Правая колонка. Щёлкает только по событию: время на финише, авария, сход, медленная зона.
 * Бегущее время не показываем; у едущих — отставание от лидера, пересчёт — когда fresh.
 */
function gapText({ entrant, car }: Racer<Entrant>, place: number, winnerTicks: number | null, fresh: boolean): string {
  if (car.status === 'finished') {
    const ticks = car.finishTick ?? car.ticks;
    return place === 0 || winnerTicks === null ? short(ticks) : `+${short(ticks - winnerTicks)}`;
  }
  if (car.status === 'crashed') return car.crashedInto === 'car' ? 'АВАРИЯ' : 'БОРДЮР';
  if (car.status !== 'driving') return 'СОШЁЛ';
  if (!race.tick) return '';
  if (car.slow) return 'ПОЛЗЁТ'; // свернул на путь с медленной зоной
  if (place === 0) return 'ЛИДЕР';
  if (fresh || !gaps.has(entrant.id)) gaps.set(entrant.id, `+${short(race.tick - tickLeaderPassed(car.bestS))}`);
  return gaps.get(entrant.id) ?? '';
}

/** Табло-флапы сейчас; freshGaps — пересчитать и отставания */
function publishFlaps(freshGaps = true): void {
  const { track } = race;
  if (!track) return;
  const order = standings(race.cars);
  const [first] = order;
  const winnerTicks = first?.car.status === 'finished' ? (first.car.finishTick ?? first.car.ticks) : null;
  flaps.value = order.map((racer, i) => ({
    id: racer.entrant.id,
    color: racer.entrant.color,
    rank: i + 1,
    you: racer.entrant.source === 'mine' || racer.entrant.source === 'driver',
    cells: {
      place: String(i + 1),
      name: racer.entrant.name,
      lap: racer.car.status === 'finished' ? 'ФИН' : `${lapOf(track, racer.car.bestS)}/${track.laps}`,
      gap: gapText(racer, i, winnerTicks, freshGaps),
    },
  }));
}

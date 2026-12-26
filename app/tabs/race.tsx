// Вкладка «Гонка» (урок 5): участники, секретная трасса, отсчёт, таблица и номинации.
// Панель и кнопки под трассой — на @reely/dommy (#20); трассу с машинами рисует кадровый цикл (frame).
//   race-entrants.tsx — участники: добавить, убрать, проверить чужой код, скрестить
//   race-run.ts       — сам заезд;  race-results.ts — места и номинации;  race-board.tsx — таблица
//   race-flaps.tsx    — табло-флапы рядом с трассой
import { mount, Show, effect } from '@reely/dommy';
import { TRAFFIC_LEVELS, type TrafficLevel } from '../../engine/world/traffic.ts';
import { state } from '../state.ts';
import { drawScene, drawRide, paintCar, paintSensors, trafficOn, setHud, lapText, raysShown } from '../stage.ts';
import { field, bold, isTyping, phone } from '../ui.ts';
import { stored } from '../storage.ts';
import { listen } from '@reely/dommy-kit';
import { secs } from '../format.ts';
import { element } from '../dom.ts';
import { Seg, Select, type Choice } from '../components/controls.tsx';
import { ViewSwitch, cockpitOn } from '../components/view-switch.tsx';
import { SoundSwitch, hearRide } from '../components/sound-switch.tsx';
import { Entrants, entrants, addMine, addDriver } from './race-entrants.tsx';
import { Board, Awards } from './race-board.tsx';
import './race-flaps.tsx';
import { race, prepare, start, tickRace, speed, started, driver, steerHere, trackChoice, chooseTrack } from './race-run.ts';
import { ChallengeFriend } from './race-challenge.tsx';
import { SEED_MAX } from '../../engine/course/challenge.ts';
import { aimStick } from '../joystick.ts';
import { TILT } from '../../engine/core/tilt.ts';
import { standings, type Racer } from './race-results.ts';
import type { Entrant } from './race-entrants.tsx';

const SPEEDS: Choice<number>[] = [1, 2, 4, 8].map((x) => ({ id: x, title: `×${x}` }));

type RaceCamera = 'fit' | 'follow';
const CAMERAS: Choice<RaceCamera>[] = [{ id: 'fit', title: 'Вся трасса' }, { id: 'follow', title: 'Крупно' }];
/** Камера сверху, пока смотришь гонку. Не выбирал — на телефоне сразу «Крупно»: там вся трасса — машинки с булавочную головку */
const camera = stored<RaceCamera | null>('raceCamera', null, (v): v is RaceCamera | null => v === null || v === 'fit' || v === 'follow');
const cameraNow = (): RaceCamera => camera.value ?? (phone.value ? 'follow' : 'fit');

function FinalLink(): Node {
  return (
    <section className="block final-link">
      <h2>Большой финал — для ведущих</h2>
      <p className="hint">Здесь — гонка на несколько машин. Для общего финала на сотни участников (этапы, суперфинал, живая таблица, стрим) есть отдельный режим.</p>
      {/* data-open ловит app/main.ts: финал грузится, только когда его открыли */}
      <button className="btn small" data-open="final">Открыть финал</button>
    </section>
  );
}

/** Seed и трафик помним между визитами; поменяли — все на старт заново */
function SecretTrack(): Node {
  const change = (key: 'seed' | 'traffic', value: string) => {
    const now = trackChoice.peek();
    if (key === 'traffic') chooseTrack(now.seed, value as TrafficLevel); // одно из TRAFFIC_LEVELS
    else chooseTrack(value, now.traffic);
  };
  return (
    <section className="block">
      <h2>Трасса по seed</h2>
      <div className="field">
        <label htmlFor="rSeed">Seed</label>
        <input type="text" id="rSeed" maxLength={SEED_MAX} value={() => trackChoice.value.seed} onChange={(e) => change('seed', e.currentTarget.value)} />
      </div>
      <div className="field wide">
        <label htmlFor="rTraffic">Машины</label>
        <Select id="rTraffic" items={TRAFFIC_LEVELS} value={() => trackChoice.value.traffic} pick={(id) => change('traffic', id)} />
      </div>
      <p className="hint">Одна и та же фраза — одна и та же трасса на любом компьютере: впиши её, и все поедут по одной дороге. На финале фразу держат в секрете до старта. Время считается в тиках (60 тиков = 1 секунда), поэтому мощность компьютера на результат не влияет.</p>
      <ChallengeFriend />
    </section>
  );
}

function Toolbar(): Node {
  return (
    <>
      <button className="btn primary" id="rStart" onClick={start}>{() => (started.value ? 'Заново' : 'Старт гонки')}</button>
      {/* одни боты — гонка не про тебя: кнопка рядом со стартом, а не в списке участников на два экрана ниже */}
      <Show when={() => !entrants.value.some((e) => e.source === 'mine')}>
        <button className="btn small" id="rAddMineNow" onClick={addMine}>+ Мой мозг</button>
      </Show>
      <Show when={() => !entrants.value.some((e) => e.source === 'driver')}>
        <button className="btn small" id="rDriveNow" onClick={addDriver} title="Сам за рулём: стрелки (R — заново) или пульт">+ Я за рулём</button>
      </Show>
      <Seg label="Скорость гонки" items={SPEEDS} value={speed} pick={(x) => (speed.value = x)} />
      {/* сам за рулём — камера и так за тобой */}
      <Show when={() => !entrants.value.some((e) => e.source === 'driver')}>
        <Seg label="Камера" items={CAMERAS} value={cameraNow} pick={(id) => (camera.value = id)} />
      </Show>
    </>
  );
}

mount(element('#racePanel'), () => (
  <>
    <SecretTrack />
    <Board />
    {/* финал — для ведущих: вниз, чтобы игроку сверху было своё — трасса и участники */}
    <FinalLink />
  </>
));
mount(element('#raceToolbar'), Toolbar);
mount(element('#raceAwards'), Awards);
mount(element('#raceEntrants'), Entrants);
mount(element('#raceView'), () => <><SoundSwitch id="rSound" /><ViewSwitch id="rView" /></>);
// R — заново, как на «Я учу»: врезался — сразу новый старт. Только когда ты за рулём: смотреть гонку ботов R не мешает
listen(window, 'keydown', (e) => {
  if (e.code !== 'KeyR' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || state.tab !== 'race' || isTyping(e.target) || !driver()) return;
  e.preventDefault();
  start();
});
// ты в гонке — на трассе появляется пульт (джойстик на сенсорном экране): стили — app/styles/teach.css
effect(() => document.body.toggleAttribute('data-driver', entrants.value.some((e) => e.source === 'driver')));

/**
 * За кем камера из машины: за твоей машиной (свой мозг, потом гибрид), а если тебя в гонке нет — за первым в списке.
 * Не за лидером: лидер меняется на каждом обгоне, и камера прыгала бы с машины на машину
 */
function seat(cars: readonly Racer<Entrant>[]): Racer<Entrant> | undefined {
  return driver() ?? cars.find((r) => r.entrant.source === 'mine') ?? cars.find((r) => r.entrant.source === 'cross') ?? cars[0];
}
/** Разбился — даём досмотреть аварию (2 секунды), потом камера пересаживается к лидеру среди едущих: гонка-то идёт */
const WATCH_CRASH = 120;
/** К кому пересели после аварии. Один раз: лидеры вровень меняются местами каждый кадр — камера не должна метаться */
let rider: Racer<Entrant> | null = null;

function seatNow(order: readonly Racer<Entrant>[]): Racer<Entrant> | undefined {
  const mine = seat(race.cars);
  if (!mine || mine.car.status !== 'crashed' || race.tick - mine.car.ticks < WATCH_CRASH) {
    rider = null; // новый заезд или ещё досматриваем аварию
    return mine;
  }
  if (!rider || !race.cars.includes(rider) || (rider.car.status === 'crashed' && race.tick - rider.car.ticks >= WATCH_CRASH)) {
    rider = order.find((r) => !r.car.done) ?? rider ?? mine;
  }
  return rider;
}

/** За кем «Крупно» без тебя в гонке: первые две секунды — за тем, кто вырвался вперёд, дальше — за ним же, пока не сойдёт */
let watched: Racer<Entrant> | null = null;
function watchNow(order: readonly Racer<Entrant>[]): Racer<Entrant> | undefined {
  if (race.cars.some((r) => r.entrant.source === 'mine' || r.entrant.source === 'cross')) return seatNow(order);
  const gone = !watched || !race.cars.includes(watched) || (watched.car.done && race.tick - watched.car.ticks >= WATCH_CRASH);
  if (gone || race.tick < WATCH_CRASH) watched = order.find((r) => !r.car.done) ?? order[0] ?? null;
  return watched ?? undefined;
}

/** Подписи ближе этого (px трассы) слипаются в одно слово */
const LABEL_GAP = 90;
/**
 * Кого подписать. Издалека — только лидера (first): подписи всех слипнутся. Крупно — сначала того, за кем камера,
 * потом остальных едущих по местам, если рядом ещё нет подписи
 */
function labelled(order: readonly Racer<Entrant>[], first: Racer<Entrant> | undefined, close: boolean): Set<Racer<Entrant>['car']> {
  const named = new Set<Racer<Entrant>['car']>();
  if (first) named.add(first.car);
  if (!close) return named;
  for (const { car } of order) {
    if (car.status === 'crashed') continue; // разбитая стоит полупрозрачной — её имя есть на табло, а подпись только мешает
    if (![...named].some((o) => Math.hypot(o.x - car.x, o.y - car.y) < LABEL_GAP)) named.add(car);
  }
  return named;
}

/** Ты за рулём, вид сверху: камера едет за тобой, как на «Я учу» (вся трасса целиком — машинка с ноготь, не порулишь) */
function drawDriving(me: Racer<Entrant>, order: readonly Racer<Entrant>[]): void {
  const { track } = race;
  if (!track) return;
  // подпись соперника — только если рядом нет твоей машины и другой подписи: на старте все стоят в куче, и имя легло бы на тебя
  const named: Racer<Entrant>['car'][] = [me.car];
  const others = order.filter((r) => r !== me).map(({ entrant, car }) => {
    const free = car.status !== 'crashed' && !named.some((o) => Math.hypot(o.x - car.x, o.y - car.y) < LABEL_GAP);
    if (free) named.push(car);
    return { car, color: entrant.color, body: entrant.body, alpha: car.status === 'crashed' ? 0.5 : 1, label: free ? entrant.name : undefined };
  });
  drawRide(track, { me: { car: me.car, color: me.entrant.color, body: me.entrant.body }, others, traffic: trafficOn(track, race.tick), tick: race.tick }, 'top');
  setDriverHud(me, order);
}

function setDriverHud(me: Racer<Entrant>, order: readonly Racer<Entrant>[]): void {
  const { track } = race;
  if (!track) return;
  setHud([
    !phone.value && bold('ты за рулём'), // на телефоне табло в одну строку: дорога впереди важнее
    field('место', `${order.indexOf(me) + 1}/${order.length}`),
    me.car.status === 'finished' ? 'финиш' : lapText(track, me.car.bestS),
    field('время', secs(race.tick)),
    !race.running && !race.finished && (started.peek() ? '' : 'жми «Старт гонки»'),
  ]);
}

/** Гонка из машины: соперники рядом в перспективе, на приборке — все точками своих цветов; на табло — твоё место и круг */
function drawFromSeat(mine: Racer<Entrant> | undefined, order: readonly Racer<Entrant>[]): void {
  const { track } = race;
  if (!track || !mine) return;
  const look = ({ entrant, car }: Racer<Entrant>) => ({ car, color: entrant.color, body: entrant.body, alpha: car.status === 'crashed' ? 0.5 : 1 });
  const others = order.filter((r) => r !== mine).map((r) => ({ ...look(r), label: r.entrant.name }));
  drawRide(track, { me: look(mine), others, traffic: trafficOn(track, race.tick), tick: race.tick }, 'cockpit');
  if (mine.entrant.source === 'driver') return setDriverHud(mine, order);
  setHud([
    bold(mine.entrant.name),
    field('место', `${order.indexOf(mine) + 1}/${order.length}`),
    mine.car.status === 'finished' ? 'финиш' : lapText(track, mine.car.bestS),
    field('время', secs(race.tick)),
    race.running ? `×${speed.peek()}` : !race.finished && 'ждём старта',
  ]);
}

export const raceTab = {
  enter(): void {
    if (!race.running && !race.finished) prepare();
    else steerHere();
  },
  frame(frameNo: number): void {
    tickRace(frameNo);
    const { track } = race;
    if (!track) return;
    const me = driver();
    if (me) {
      const waiting = !race.running && !race.finished;
      aimStick(cockpitOn() ? null : Math.atan2(Math.sin(me.car.angle) * TILT, Math.cos(me.car.angle)), waiting && started.peek());
    }
    const order = standings(race.cars);
    const close = cameraNow() === 'follow';
    // кого слышно: за кем камера; издалека — лидера. Рядом — моторы соперников и трафика
    const heard = cockpitOn() ? seatNow(order) : me ?? (close ? watchNow(order) : order[0]);
    hearRide(heard?.car, [
      ...(trafficOn(track, race.tick) ?? []),
      ...race.cars.filter((r) => r !== heard && !r.car.done).map(({ car }) => ({ x: car.x, y: car.y, speed: car.speed, loud: 0.8 })),
    ]);
    if (cockpitOn()) return drawFromSeat(heard, order);
    if (me) return drawDriving(me, order);
    const watching = close ? heard : undefined;
    drawScene(track, { camera: cameraNow(), follow: watching?.car ?? null, traffic: trafficOn(track, race.tick), tick: race.tick });
    const named = labelled(order, close ? watching : order[0], close);
    // подписанные — последними: иначе соседняя машина ляжет поверх подписи
    for (const { entrant, car } of [...race.cars].sort((a, b) => Number(named.has(a.car)) - Number(named.has(b.car)))) {
      paintCar(car, { color: entrant.color, body: entrant.body, alpha: car.status === 'crashed' ? 0.5 : 1, label: named.has(car) ? entrant.name : null });
    }
    const shown = close ? watching : order[0]; // сенсоры — у того, за кем камера, а издалека — у лидера
    if (shown && !shown.car.done && raysShown.value) paintSensors(shown.car);
    // места, круги и отставания — на табло-флапах; над трассой — только время и что сейчас происходит
    setHud([
      field('время', secs(race.tick)),
      race.running ? `×${speed.peek()}` : race.finished ? 'финиш' : 'ждём старта',
    ]);
  },
};

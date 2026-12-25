// Вкладка «Гонка» (урок 5): участники, секретная трасса, отсчёт, таблица и номинации.
// Панель и кнопки под трассой — на @reely/dommy (#20); трассу с машинами рисует кадровый цикл (frame).
//   race-entrants.tsx — участники: добавить, убрать, проверить чужой код, скрестить
//   race-run.ts       — сам заезд;  race-results.ts — места и номинации;  race-board.tsx — таблица
//   race-flaps.tsx    — табло-флапы рядом с трассой
import { mount, Show, effect } from '@reely/dommy';
import { TRAFFIC_LEVELS, type TrafficLevel } from '../../engine/world/traffic.ts';
import { state, persist } from '../state.ts';
import { drawScene, drawRide, paintCar, paintSensors, trafficOn, setHud, lapText } from '../stage.ts';
import { field, bold, isTyping } from '../ui.ts';
import { listen } from '@reely/dommy-kit';
import { secs } from '../format.ts';
import { element } from '../dom.ts';
import { Seg, Select, type Choice } from '../components/controls.tsx';
import { ViewSwitch, cockpitOn } from '../components/view-switch.tsx';
import { Entrants, entrants, addMine, addDriver } from './race-entrants.tsx';
import { Board, Awards } from './race-board.tsx';
import './race-flaps.tsx';
import { race, prepare, start, tickRace, speed, started, driver, steerHere } from './race-run.ts';
import { aimStick } from '../joystick.ts';
import { TILT } from '../../engine/core/tilt.ts';
import { standings, type Racer } from './race-results.ts';
import type { Entrant } from './race-entrants.tsx';

const SPEEDS: Choice<number>[] = [1, 2, 4, 8].map((x) => ({ id: x, title: `×${x}` }));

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
    if (key === 'traffic') state.race.traffic = value as TrafficLevel; // одно из TRAFFIC_LEVELS
    else state.race.seed = value.trim();
    persist();
    prepare();
  };
  return (
    <section className="block">
      <h2>Трасса по seed</h2>
      <div className="field">
        <label htmlFor="rSeed">Seed</label>
        <input type="text" id="rSeed" maxLength={80} value={state.race.seed} onChange={(e) => change('seed', e.currentTarget.value)} />
      </div>
      <div className="field wide">
        <label htmlFor="rTraffic">Машины</label>
        <Select id="rTraffic" items={TRAFFIC_LEVELS} value={() => state.race.traffic} pick={(id) => change('traffic', id)} />
      </div>
      <p className="hint">Одна и та же фраза — одна и та же трасса на любом компьютере: впиши её, и все поедут по одной дороге. На финале фразу держат в секрете до старта. Время считается в тиках (60 тиков = 1 секунда), поэтому мощность компьютера на результат не влияет.</p>
    </section>
  );
}

function Toolbar(): Node {
  return (
    <>
      <button className="btn primary" id="rStart" onClick={start}>{() => (started.value ? 'Заново' : 'Старт гонки')}</button>
      {/* одни боты — гонка не про тебя: кнопка рядом со стартом, а не в списке участников на два экрана ниже */}
      <Show when={() => !entrants.value.some((e) => e.source === 'mine')}>
        <button className="btn small" id="rAddMineNow" onClick={addMine}>+ Мой мозг в гонку</button>
      </Show>
      <Show when={() => !entrants.value.some((e) => e.source === 'driver')}>
        <button className="btn small" id="rDriveNow" onClick={addDriver} title="Сам за рулём: стрелки (R — заново) или пульт">+ Я за рулём</button>
      </Show>
      <Seg label="Скорость гонки" items={SPEEDS} value={speed} pick={(x) => (speed.value = x)} />
    </>
  );
}

mount(element('#racePanel'), () => (
  <>
    <SecretTrack />
    <Entrants />
    <Board />
    {/* финал — для ведущих: вниз, чтобы игроку сверху было своё — трасса и участники */}
    <FinalLink />
  </>
));
mount(element('#raceToolbar'), Toolbar);
mount(element('#raceAwards'), Awards);
mount(element('#raceView'), () => <ViewSwitch id="rView" />);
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

/** Ты за рулём, вид сверху: камера едет за тобой, как на «Я учу» (вся трасса целиком — машинка с ноготь, не порулишь) */
function drawDriving(me: Racer<Entrant>, order: readonly Racer<Entrant>[]): void {
  const { track } = race;
  if (!track) return;
  const others = order.filter((r) => r !== me).map(({ entrant, car }) => ({ car, color: entrant.color, body: entrant.body, alpha: car.status === 'crashed' ? 0.5 : 1, label: entrant.name }));
  drawRide(track, { me: { car: me.car, color: me.entrant.color, body: me.entrant.body }, others, traffic: trafficOn(track, race.tick), tick: race.tick }, 'top');
  setDriverHud(me, order);
}

function setDriverHud(me: Racer<Entrant>, order: readonly Racer<Entrant>[]): void {
  const { track } = race;
  if (!track) return;
  setHud([
    bold('ты за рулём'),
    field('место', `${order.indexOf(me) + 1}/${order.length}`),
    me.car.status === 'finished' ? 'финиш' : lapText(track, me.car.bestS),
    field('время', secs(race.tick)),
    !race.running && !race.finished && (started.peek() ? '' : 'жми «Старт гонки»'),
  ]);
}

/** Гонка из машины: соперники рядом в перспективе, на приборке — все точками своих цветов; на табло — твоё место и круг */
function drawFromSeat(order: readonly Racer<Entrant>[]): void {
  const { track } = race;
  const mine = seatNow(order);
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
    if (cockpitOn()) return drawFromSeat(standings(race.cars));
    if (me) return drawDriving(me, standings(race.cars));
    drawScene(track, { traffic: trafficOn(track, race.tick), tick: race.tick });
    const [leader] = standings(race.cars);
    for (const { entrant, car } of race.cars) {
      const isLeader = leader?.car === car;
      paintCar(car, { color: entrant.color, body: entrant.body, alpha: car.status === 'crashed' ? 0.5 : 1, label: isLeader ? entrant.name : null });
    }
    if (leader && !leader.car.done) paintSensors(leader.car);
    // места, круги и отставания — на табло-флапах; над трассой — только время и что сейчас происходит
    setHud([
      field('время', secs(race.tick)),
      race.running ? `×${speed.peek()}` : race.finished ? 'финиш' : 'ждём старта',
    ]);
  },
};

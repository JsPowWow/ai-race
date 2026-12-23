// Вкладка «Гонка» (урок 5): участники, секретная трасса, отсчёт, таблица и номинации.
// Панель и кнопки под трассой — на @reely/dommy (#20); трассу с машинами рисует кадровый цикл (frame).
//   race-entrants.tsx — участники: добавить, убрать, проверить чужой код, скрестить
//   race-run.ts       — сам заезд;  race-results.ts — места и номинации;  race-board.tsx — таблица
//   race-flaps.tsx    — табло-флапы рядом с трассой
import { mount, Show } from '@reely/dommy';
import { TRAFFIC_LEVELS, type TrafficLevel } from '../../engine/world/traffic.ts';
import { state, persist } from '../state.ts';
import { drawScene, paintCar, paintSensors, trafficOn, setHud } from '../stage.ts';
import { field } from '../ui.ts';
import { secs } from '../format.ts';
import { element } from '../dom.ts';
import { Seg, Select, type Choice } from '../components/controls.tsx';
import { Entrants, entrants, addMine } from './race-entrants.tsx';
import { Board, Awards } from './race-board.tsx';
import './race-flaps.tsx';
import { race, prepare, start, tickRace, speed, started } from './race-run.ts';
import { standings } from './race-results.ts';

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

export const raceTab = {
  enter(): void {
    if (!race.running && !race.finished) prepare();
  },
  frame(frameNo: number): void {
    tickRace(frameNo);
    const { track } = race;
    if (!track) return;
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

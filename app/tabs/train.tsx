// Вкладка «Учится само» (урок 2): рой и эволюция — поколения, отбор, мутация, кроссовер.
// Кнопки, «Рой сейчас» и панель справа — компоненты @reely/dommy (#20): обновляются сами от сигналов роя.
// Трасса и «Мозг лидера» — холсты: их рисует кадр вкладки (frame). Сам рой — train-swarm.ts, он учится и в фоне.
import { mount } from '@reely/dommy';
import { Car } from '../../engine/world/car.ts';
import type { Track } from '../../engine/world/track.ts';
import { state } from '../state.ts';
import { canvas, drawScene, paintCar, trafficOn, carAt, setHud, lapText, showBanner } from '../stage.ts';
import { field, bold, phone } from '../ui.ts';
import { secs } from '../format.ts';
import { element } from '../dom.ts';
import { train } from './train-settings.ts';
import { currentSwarm, currentTrack, pickedCars, togglePick, results, trackForGeneration, isYours, isRunning, leaderOf, toggleRunning } from './train-swarm.ts';
import { TrainToolbar, SwarmNow } from './train-controls.tsx';
import { TrainPanel } from './train-panel.tsx';
import { drawSwarmChart } from './train-growth.tsx';
import { showLeaderBrain } from './train-leader.ts';
import { updateTrainFlaps, updateReplayFlaps } from './train-flaps.tsx';
import { currentReplay, stepReplay, type Replay, type Rider } from './train-timeline.ts';
import { rivalInfo } from './train-rivals.tsx';
import { listen } from '@reely/dommy-kit';
import { Tries } from '../components/tries.tsx';
import { controlNames } from '../variants.ts';

export { isRunning as isTraining, updateTraining } from './train-swarm.ts';

mount(element('.toolbar[data-for="train"]'), () => <TrainToolbar />);
mount(element('#swarmNow'), () => <SwarmNow />);
mount(element('#trainPanel'), () => <TrainPanel />);
mount(element('#trainTries'), () => (
  <Tries source="train" empty="Нажми «Старт»: после каждого поколения лучший роя едет контрольный заезд против твоего мозга."
    control={controlNames} />
));

/** Как подписать твою машину: имя из «Профиля» или просто «Ты» */
const yourName = (): string => state.profile.name.trim() || 'Ты';

/** Трасса и машина до старта. Кэш по настройкам: строить трассу и машину заново каждый кадр незачем */
let idle: { key: string; track: Track; car: Car } | null = null;
function idleScene(): { track: Track; car: Car } {
  const key = JSON.stringify([train().trackId, train().seed, train().traffic, results().generation, state.config.sensors]);
  if (idle?.key !== key) {
    const track = trackForGeneration(results().generation);
    idle = { key, track, car: new Car(track, { sensors: state.config.sensors }) };
  }
  return idle;
}

/** Подпись трассы на табло: в «Миксе» видно, что трасса — одна из многих, а не та, что выбрана */
const trackTitle = (track: Track): string => (train().trackId === 'mix' ? `Микс · ${track.name}` : track.name);

function drawIdle(): void {
  const { track, car } = idleScene();
  drawScene(track, { traffic: trafficOn(track, 0) });
  paintCar(car, { color: state.profile.color, body: state.profile.body });
  // «Старт» на телефоне — экраном ниже трассы, поэтому до старта рой запускает и касание трассы (обработчик щелчка ниже)
  const start = phone.value ? 'коснись трассы — старт' : 'нажми «Старт» или щёлкни трассу';
  const gen = results().generation;
  setHud([bold(trackTitle(track)), gen > 0 ? `поколение ${gen + 1} — ${start}` : start]);
  showLeaderBrain(null);
  updateTrainFlaps(null, null, results().generation);
}

/** Тиков за кадр в «Машине времени»: скорость — та же кнопка, что у роя (турбо — как ×16) */
const replaySpeed = (): number => (train().speed === 'turbo' ? 16 : +train().speed);

const riderLabel = ({ gen, now }: Rider): string => (now ? `сейчас ${gen}` : `пок. ${gen}`);

/** «Машина времени»: лучшие разных поколений едут вместе; старые — бледнее */
function drawReplay(replay: Replay): void {
  const driving = stepReplay(replaySpeed());
  const { track, riders, tick, traffic } = replay;
  const lead = leaderOf(riders.map((r) => r.car));
  drawScene(track, { camera: train().camera, follow: lead, traffic: traffic ?? trafficOn(track, 0), tick });
  const color = state.profile.color;
  riders.forEach((rider, i) => {
    const fresh = riders.length > 1 ? i / (riders.length - 1) : 1; // 0 — самое старое поколение, 1 — самое новое
    // разбившиеся без подписи: они стоят кучкой, и таблички налезают друг на друга — кто сошёл, видно на табло
    const label = rider.car.status === 'crashed' ? null : riderLabel(rider);
    if (rider.car !== lead) paintCar(rider.car, { color, alpha: (rider.car.done ? 0.5 : 1) * (0.35 + 0.65 * fresh), label });
  });
  const leader = riders.find((r) => r.car === lead);
  if (leader) paintCar(leader.car, { color, sensors: true, label: riderLabel(leader) }); // лидер — поверх всех, с сенсорами
  showLeaderBrain(lead, driving);
  updateReplayFlaps(replay);
  setHud([
    bold('машина времени'),
    field('время', secs(tick)),
    driving ? field('едут', `${riders.filter((r) => !r.car.done).length}/${riders.length}`) : 'заезд окончен — итог на табло',
    bold(track.name),
  ]);
}

export const trainTab = {
  enter(): void {
    drawSwarmChart(true); // пока вкладка была скрыта, холст графика мог поменять размер
  },
  frame(): void {
    drawSwarmChart();
    const replay = currentReplay();
    if (replay) return drawReplay(replay);
    const evo = currentSwarm(), track = currentTrack();
    if (!evo || !track) return drawIdle();
    const color = state.profile.color, body = state.profile.body;
    const picked = pickedCars();
    const lead = leaderOf(evo.cars);
    drawScene(track, { camera: train().camera, follow: lead, traffic: evo.traffic ?? trafficOn(track, 0), tick: evo.tick });
    // лучший прошлого поколения едет без изменений — хорошее не теряется; на трассе он с номером 1
    const elite = evo.parent ? evo.cars[0] : null;
    for (const car of evo.cars) {
      if (car !== lead && car !== elite && !picked.includes(car)) paintCar(car, { color, body, alpha: car.done ? 0.18 : 0.35, ghost: true });
    }
    if (elite && elite !== lead && !picked.includes(elite)) paintCar(elite, { color, body, alpha: elite.done ? 0.4 : 0.8, number: 1 });
    // твой мозг и соперники — своим цветом и с именем: в отбор они не идут, просто едут рядом
    evo.rivalCars.forEach((car, i) => {
      const rival = evo.rivals[i];
      // твой мозг едет рядом с роем — подписан словами, иначе «Молния» на трассе ни о чём не говорит
      const info = rival && (isYours(rival) ? { color, body, name: `${yourName()} · твой мозг` } : rivalInfo(rival));
      paintCar(car, { color: info?.color ?? color, body: info?.body, alpha: car.status === 'crashed' ? 0.5 : 1, label: info?.name ?? null });
    });
    // выбранные щелчком — с жёлтой рамкой и подписью: из сотни машин их должно быть видно сразу
    for (const car of picked) if (car !== lead) paintCar(car, { color, body, highlight: true, label: 'родитель' });
    if (lead) paintCar(lead, { color, sensors: true, highlight: picked.includes(lead), label: picked.includes(lead) ? 'родитель' : null, number: lead === elite ? 1 : null });
    showLeaderBrain(lead, isRunning());
    updateTrainFlaps(evo, lead, results().generation);
    // в «Турбо» поколение мелькает быстрее кадра: «едут», «доехали» и время посреди заезда ни о чём не говорят
    // («доехали 0» всегда). Там честнее итог последнего законченного поколения — тот же, что на графике
    const last = train().speed === 'turbo' && isRunning() ? state.history.at(-1) : undefined;
    if (last) return setHud([
      field('поколение', results().generation + 1),
      field(`доехали в ${last.gen}-м`, `${last.finishers}/${last.population ?? evo.cars.length}`),
      bold(trackTitle(track)),
    ]);
    setHud([
      field('поколение', results().generation + 1),
      field('едут', `${evo.cars.filter((c) => !c.done).length}/${evo.cars.length}`),
      field('доехали', evo.cars.filter((c) => c.status === 'finished').length),
      field('время', secs(evo.tick)),
      lead ? lapText(track, lead.bestS) : '',
      bold(trackTitle(track)),
    ]);
  },
};

// Щелчок по машине на трассе — выбрать её в родители следующего поколения
listen(canvas, 'click', (e: MouseEvent) => {
  const evo = currentSwarm();
  if (state.tab !== 'train' || currentReplay()) return;
  if (!evo) return toggleRunning(); // роя ещё нет — трасса работает как «Старт»
  const car: Car | null = carAt(e, evo.cars);
  if (!car) return showBanner(`Мимо — ${phone.value ? 'коснись самой машины' : 'щёлкни прямо по машине'}, и она станет родителем`, 1800);
  const was = pickedCars().includes(car);
  togglePick(car);
  showBanner(was ? 'Выбор снят — родителя возьмём по фитнесу' : 'Родитель выбран: от этой машины пойдёт следующее поколение', 2200);
});

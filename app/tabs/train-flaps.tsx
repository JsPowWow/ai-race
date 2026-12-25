// «Учится само», табло-флапы у трассы: не весь рой (сто машин), а лучшие роя в этом поколении,
// твой мозг (он едет рядом, в отбор не идёт) и соперники. Новое поколение — табло перещёлкивается заново.
import { mount, signal } from '@reely/dommy';
import { carReport, type Car } from '../../engine/world/car.ts';
import type { Evolution } from '../../engine/learn/evolution.ts';
import { lapOf, type Track } from '../../engine/world/track.ts';
import { pickRows, type FlapColumn, type FlapRow } from '../components/flap-board.tsx';
import { StageFlaps } from '../components/stage-flaps.tsx';
import { state } from '../state.ts';
import { element } from '../dom.ts';
import { num } from '../format.ts';
import { train } from './train-settings.ts';
import { rivalInfo } from './train-rivals.tsx';
import { isYours } from './train-swarm.ts';
import type { Replay } from './train-timeline.ts';

type Key = 'place' | 'name' | 'lap' | 'result';
const COLUMNS: readonly FlapColumn<Key>[] = [
  { key: 'place', title: '№', width: 2, align: 'end' },
  { key: 'name', title: 'Машина', width: 12 },
  { key: 'lap', title: 'Круг', width: 3 },
  { key: 'result', title: 'Итог', width: 6, align: 'end' },
];
/** Три раза в секунду: флапы успевают долистаться */
const EVERY_FRAMES = 20;
/** В «Турбо» поколения мелькают каждый кадр — раз в две секунды, чтобы табло успело встать и его можно было прочитать */
const TURBO_FRAMES = 120;
/** Сколько машин роя на табло: видно, что их много и они борются, а твой мозг не теряется внизу */
const TOP = 8;

const rows = signal<readonly FlapRow<Key>[]>([]);
const title = signal('Рой');

/** Машина на табло: кто это и что писать */
type Shown = { id: string; car: Car; name: string; color: string; you?: boolean };

function resultOf(car: Car, track: Track): string {
  if (car.status === 'finished') return num((car.finishTick ?? car.ticks) / 60);
  if (car.status === 'crashed') return car.crashedInto === 'car' ? 'АВАРИЯ' : 'БОРДЮР';
  if (car.status !== 'driving') return 'СОШЁЛ';
  return `${Math.floor(carReport(car, track).progressPct)}%`;
}

/** Как на живом табло: доехавшие (кто быстрее), потом кто ещё едет, потом сошедшие — внутри кто дальше уехал */
const stage = (car: Car) => (car.status === 'finished' ? 0 : car.status === 'driving' ? 1 : 2);
const ahead = (a: Car, b: Car) => {
  if (stage(a) !== stage(b)) return stage(a) - stage(b);
  return stage(a) === 0 ? (a.finishTick ?? 0) - (b.finishTick ?? 0) : b.bestS - a.bestS;
};

/** Перещёлкнуть табло: кто едет — по местам */
function show(heading: string, track: Track, shown: Shown[]): void {
  shown.sort((a, b) => ahead(a.car, b.car));
  title.value = heading;
  rows.value = shown.map(({ id, car, name, color, you }, i) => ({
    id, color, you, rank: i + 1,
    cells: {
      place: String(i + 1),
      name,
      lap: car.status === 'finished' ? 'ФИН' : `${lapOf(track, car.bestS)}/${track.laps}`,
      result: resultOf(car, track),
    },
  }));
}

let frames = 0;
let shownGen = -1;
/** Зовёт кадр вкладки: lead — лидер роя сейчас */
export function updateTrainFlaps(evo: Evolution | null, lead: Car | null, generation: number): void {
  // новое поколение — сразу, чтобы номер на табло не отставал от счётчика над трассой; в «Турбо» поколение
  // меняется каждый кадр — там тоже раз в EVERY_FRAMES, иначе флапы не долистываются и читается каша
  const turbo = train().speed === 'turbo';
  const fresh = generation !== shownGen && !turbo;
  if (frames++ % (turbo ? TURBO_FRAMES : EVERY_FRAMES) && !fresh) return;
  shownGen = generation;
  if (!evo) {
    // до старта табло не пустое: кто выйдет на трассу — рой и твой мозг рядом
    const me = state.profile, n = train().population; // на табло 12 букв на имя: «Рой × 100»
    rows.value = [
      { id: 'lead', color: me.color, rank: 1, cells: { place: '1', name: `Рой × ${n}`, lap: '—', result: 'СТАРТ' } },
      ...(state.champion ? [{ id: 'you', color: me.color, you: true, rank: 2, cells: { place: '2', name: me.name.trim() || 'Ты', lap: '—', result: 'ЖДЁТ' } }] : []),
    ];
    title.value = generation ? `Поколение ${generation + 1}` : 'Рой ждёт старта';
    return;
  }
  const me = state.profile;
  const shown: Shown[] = [];
  // лидер — впереди среди тех, кто ещё едет (за ним камера и «Мозг лидера»); доехавшие могут стоять выше него —
  // поэтому «в пути», а не «лучший»: иначе «лучший» на 4-м месте
  if (lead) shown.push({ id: 'lead', car: lead, name: 'Лидер в пути', color: me.color });
  // номер — место машины в поколении: строка не меняет имя, пока табло перещёлкивается
  const best = evo.cars.map((car, i) => ({ car, i })).filter(({ car }) => car !== lead).sort((a, b) => ahead(a.car, b.car)).slice(0, TOP - 1);
  for (const { car, i } of best) shown.push({ id: `car-${i}`, car, name: `Машина №${i + 1}`, color: me.color });
  evo.rivalCars.forEach((car, i) => {
    const rival = evo.rivals[i];
    if (rival && isYours(rival)) {
      shown.push({ id: 'you', car, name: me.name.trim() || 'Ты', color: me.color, you: true });
      return;
    }
    const info = rival && rivalInfo(rival);
    shown.push({ id: `rival-${info?.id ?? i}`, car, name: info?.name ?? 'Соперник', color: info?.color ?? me.color });
  });
  // в «Турбо» табло встаёт раз в две секунды, а счётчик над трассой бежит дальше — честно назвать это снимком
  show(`${turbo ? 'Снимок: поколение' : 'Поколение'} ${generation + 1}`, evo.track, shown);
}

/** «Машина времени»: на табло — поколения, кто как едет */
export function updateReplayFlaps(replay: Replay): void {
  // только включили — табло сразу про поколения, а не 20 кадров прежний рой под новым заголовком
  if (frames++ % EVERY_FRAMES && title.peek() === 'Машина времени') return;
  const { color } = state.profile;
  show('Машина времени', replay.track, replay.riders.map(({ gen, now, car }) => ({ id: `gen-${gen}`, car, name: `${now ? 'Сейчас' : 'Пок.'} ${gen}`, color })));
}

/** Где ты среди соперников — для читалки экрана */
function summary(): string {
  const list = rows.value;
  const you = list.findIndex((r) => r.you);
  if (you < 0 || list.length < 2) return '';
  return `${title.value}. Ты — ${you + 1}-й из ${list.length}.`;
}

const host = element('#trainFlaps');
mount(host, () => (
  <StageFlaps host={host} label="Табло роя" title={() => title.value} columns={COLUMNS}
    rows={(max) => pickRows(rows.value, max)} summary={summary} />
));

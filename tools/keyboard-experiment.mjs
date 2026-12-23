// Опыт (#29): почему с клавиатуры всё время врезаешься. Модель человека: видит дорогу с опозданием (реакция
// 8–16 тиков), смотрит вперёд на 60–150 px, жмёт стрелки только «да/нет» и не короче 5 тиков. Физика машины — та же,
// что на сайте. Запуск: node tools/keyboard-experiment.mjs
//
// Что вышло (4 учебные трассы, без трафика):
//  1. Плавный руль (растёт, пока держишь) не помогает — чем плавнее, тем меньше доезжают: руль не успевает в поворот.
//  2. Главная причина — газ. На полной скорости дуга не круче 250 px (maxCurve), а повороты трасс — 140–220 px:
//     с газом в пол поворот не пройти никаким рулём. «Газ в пол» доезжает 8%, «Змейку» и «Шпильку» — 0%.
//  3. Помощник газа (app/drive-assist.ts: руль до упора на скорости больше 3 — газ отпущен): «газ в пол» доезжает 89%.
import { Car, maxTicksFor } from '../engine/world/car.ts';
import { getTrainingTrack, pointAt, TRAINING_TRACKS } from '../engine/world/track.ts';
import { mulberry32 } from '../engine/core/utils.ts';
import { assistGas, ASSIST_SPEED } from '../app/drive-assist.ts';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Один заезд человека-модели. ramp — за сколько тиков руль доходит до упора (1 — как сейчас на сайте) */
function ride(track, { delay, look, dead, seed, ramp = 1, assist = false, minPress = 5 }) {
  const rand = mulberry32(seed);
  const car = new Car(track, {});
  const max = maxTicksFor(track);
  const seen = []; // что человек видел: насколько машина смотрит мимо дороги впереди, по тикам
  let key = 0, heldFor = 0, steer = 0; // key: −1 влево, 0, 1 вправо
  while (!car.done) {
    const p = pointAt(track, car.s + look);
    seen.push(wrap(Math.atan2(p.y - car.y, p.x - car.x) - car.angle) + (rand() - 0.5) * 0.04);
    const err = seen.length > delay ? seen[seen.length - 1 - delay] : 0;
    const want = err > dead ? 1 : err < -dead ? -1 : 0;
    if (++heldFor >= minPress && want !== key) { key = want; heldFor = 0; }
    steer = key === 0 || Math.sign(steer) !== key ? 0 : steer; // отпустил или сменил сторону — руль с нуля
    steer = Math.max(-1, Math.min(1, steer + key / ramp));
    const pressed = { gas: 1, brake: 0, left: Math.max(0, -steer), right: Math.max(0, steer) }; // газ — в пол
    Object.assign(car.controls, assist ? assistGas(pressed, car.speed) : pressed);
    car.step(track, max);
  }
  return { finished: car.status === 'finished', ticks: car.finishTick ?? car.ticks };
}

const tracks = TRAINING_TRACKS.map((t) => getTrainingTrack(t.id));
const humans = [];
for (const delay of [8, 12, 16]) for (const look of [60, 100, 150]) for (const dead of [0.05, 0.12]) humans.push({ delay, look, dead });

/** Доля доехавших и среднее время финиша у всех моделей на этих трассах */
function score(on, options) {
  let fin = 0, n = 0, ticks = 0;
  for (const h of humans) for (const track of on) for (let seed = 1; seed <= 3; seed++) {
    const r = ride(track, { ...h, ...options, seed });
    n++;
    if (r.finished) { fin++; ticks += r.ticks; }
  }
  return `${`${Math.round((100 * fin) / n)}%`.padStart(4)} ${fin ? `${(ticks / fin / 60).toFixed(0)} с` : '—'}`.padEnd(10);
}

console.log('1. Руль до упора за N тиков (газ в пол): доехали, время');
for (const ramp of [1, 8, 15, 25]) console.log(`   ${String(ramp).padStart(2)} тик. | ${score(tracks, { ramp })}`);

console.log(`\n2–3. По трассам: газ в пол | с помощником газа (руль до упора быстрее ${ASSIST_SPEED} — газ отпущен)`);
for (const track of tracks) console.log(`   ${track.name.padEnd(9)} | ${score([track], {})} | ${score([track], { assist: true })}`);

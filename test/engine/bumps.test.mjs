// Мягкое касание (#27): в мягком заезде удар о бордюр или машину стоит скорости и секунд, а не всего заезда.
// Шов — публичное поведение Car: new Car(track, { bumps }), step(), status, bumps, finishTick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Car, SOFT_BUMPS } from '../../engine/world/car.ts';
import { getTrainingTrack } from '../../engine/world/track.ts';
import { rectPoly } from '../../engine/world/traffic.ts';

const track = getTrainingTrack('warmup');

/** Газ и руль вправо до упора — машина скоро въедет в бордюр. Сколько тиков до первого касания у строгой */
function drive(car, ticks, controls = { gas: 1, right: 1 }) {
  for (let i = 0; i < ticks && !car.done; i++) {
    Object.assign(car.controls, controls);
    car.step(track);
  }
  return car;
}

test('мягкий заезд: удар о бордюр не обрывает заезд, а считается', () => {
  const strict = drive(new Car(track), 600);
  assert.equal(strict.status, 'crashed', 'строгая машина въезжает в бордюр');
  const soft = drive(new Car(track, { bumps: SOFT_BUMPS }), strict.ticks);
  assert.equal(soft.status, 'driving');
  assert.equal(soft.bumps, 1);
});

test('трёшься о бордюр — это один удар, а не удар каждый тик', () => {
  const strict = drive(new Car(track), 600);
  const soft = drive(new Car(track, { bumps: SOFT_BUMPS }), strict.ticks + 20);
  assert.equal(soft.bumps, 1);
  assert.equal(soft.status, 'driving');
});

/** Один отдельный удар: руль вправо до касания, потом отъехать влево дольше, чем тянется «то же касание» */
function bumpOnce(car) {
  const was = car.bumps;
  for (let i = 0; i < 600 && car.bumps === was && !car.done; i++) drive(car, 1);
  drive(car, 40, { gas: 0.5, left: 1 });
  return car;
}

test('мягкий заезд выдерживает два удара, третий — авария', () => {
  const car = new Car(track, { bumps: SOFT_BUMPS });
  bumpOnce(bumpOnce(car));
  assert.deepEqual([car.status, car.bumps], ['driving', 2]);
  bumpOnce(car);
  assert.deepEqual([car.status, car.crashedInto], ['crashed', 'wall']);
});

test('удар стоит две секунды к времени заезда', () => {
  const car = bumpOnce(new Car(track, { bumps: SOFT_BUMPS }));
  assert.equal(car.penaltyTicks, 120);
});

test('после аварии машину вернули на дорогу — она снова выдерживает удары, а штраф за прежние остаётся', () => {
  const car = bumpOnce(bumpOnce(bumpOnce(new Car(track, { bumps: SOFT_BUMPS }))));
  assert.ok(car.recover(track), 'машину вернули на дорогу');
  bumpOnce(car);
  assert.equal(car.status, 'driving');
  assert.equal(car.penaltyTicks, 3 * 120, 'два удара до аварии и один после');
});

test('встречная проехала сквозь нас — один удар, а не авария и не удар каждый тик', () => {
  const car = new Car(track, { bumps: SOFT_BUMPS });
  const { x, y, angle } = car;
  /** Встречная в нашей полосе: в 150 px впереди, едет на нас 6 px за тик и проезжает насквозь */
  const oncoming = (tick) => {
    const d = 150 - 6 * tick, ox = x + Math.cos(angle) * d, oy = y + Math.sin(angle) * d;
    return [{ id: 1, kind: 'car', x: ox, y: oy, angle: angle + Math.PI, speed: 6, oncoming: true, poly: rectPoly(ox, oy, angle, { length: 44, width: 22 }) }];
  };
  for (let t = 0; t < 60; t++) {
    car.controls.brake = 1;
    car.step(track, Infinity, oncoming(t));
  }
  assert.deepEqual([car.status, car.bumps, car.bumpedInto], ['driving', 1, 'car']);
});

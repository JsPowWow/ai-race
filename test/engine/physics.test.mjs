// Физика ручной езды: разгон заметный, тормоз сильнее газа, колёса показывают руль.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Car, CAR, wheelAngle } from '../../engine/world/car.ts';
import { getTrainingTrack } from '../../engine/world/track.ts';
import { trafficAt, withTraffic, rectPoly } from '../../engine/world/traffic.ts';

const track = getTrainingTrack('warmup');

/** Сколько тиков жать кнопки, пока speed не дойдёт до цели */
function ticksUntil(car, controls, done) {
  Object.assign(car.controls, controls);
  let ticks = 0;
  while (!done(car) && ticks < 1000) { car.move(); ticks++; }
  return ticks;
}

test('с места до максимума — не мгновенно: около полутора секунд', () => {
  const ticks = ticksUntil(new Car(track), { gas: 1 }, (c) => c.speed >= CAR.maxSpeed - 2 * CAR.friction); // трение не даёт упереться в максимум ровно
  assert.ok(ticks >= 75 && ticks <= 120, `разгон за ${ticks} тиков`);
});

test('тормоз сильнее газа: с максимума до нуля быстрее, чем разгон', () => {
  const car = new Car(track);
  car.speed = CAR.maxSpeed;
  const ticks = ticksUntil(car, { brake: 1 }, (c) => c.speed <= 0);
  assert.ok(ticks >= 20 && ticks <= 45, `торможение за ${ticks} тиков`);
});

test('колёса показывают руль: полный руль видно и на полной скорости', () => {
  const deg = (steer, speed) => (wheelAngle(steer, speed) * 180) / Math.PI;
  assert.equal(deg(0, CAR.maxSpeed), 0, 'руль прямо — колёса прямо');
  assert.ok(deg(1, 0) >= 20, `на месте полный руль — ${deg(1, 0).toFixed(1)}°`);
  assert.ok(deg(1, CAR.maxSpeed) >= 10, `на полной скорости полный руль всё равно заметен — ${deg(1, CAR.maxSpeed).toFixed(1)}°`);
  assert.ok(deg(1, CAR.maxSpeed) < deg(1, 0), 'но на скорости меньше: газ «съедает» поворот');
  assert.equal(deg(-1, 2), -deg(1, 2), 'влево — так же, только в другую сторону');
  assert.equal(deg(1, -2), deg(1, 2), 'задним ходом колёса крутятся так же');
});

test('колёса догоняют руль плавно, вместе с ним', () => {
  const car = new Car(track);
  car.speed = CAR.maxSpeed;
  let n = 0;
  ticksUntil(car, { right: 1, gas: 1 }, () => n++ >= 1); // руль крутили всего 1 тик
  const half = wheelAngle(car.steer, car.speed);
  ticksUntil(car, { right: 1, gas: 1 }, (c) => c.steer >= 1);
  assert.ok(half > 0 && half < wheelAngle(car.steer, car.speed), 'короткое нажатие — колёса повёрнуты меньше, чем до упора');
});

test('отпустил газ — машина сбавляет заметнее, чем просто катится по трению', () => {
  const coasting = new Car(track);
  coasting.speed = CAR.maxSpeed;
  const ticks = ticksUntil(coasting, {}, (c) => c.speed <= CAR.maxSpeed / 2);
  assert.ok(ticks < 60, `без газа до половины скорости — меньше чем за секунду (одно трение — почти полторы): ${ticks} тиков`);
});

test('отпустил стрелку — руль сам возвращается к середине', () => {
  const car = new Car(track);
  car.speed = 2;
  ticksUntil(car, { right: 1, gas: 1 }, (c) => c.steer >= 1);
  const back = ticksUntil(car, { right: 0 }, (c) => c.steer <= 0);
  assert.ok(back > 1 && back <= 5, `руль возвращается плавно, но быстро: ${back} тиков`);
});

test('поворачивает, как настоящая машина: задняя ось идёт по дуге, нос выносит наружу', () => {
  const car = new Car(track);
  car.speed = 2;
  const half = (CAR.length * 0.6) / 2; // от центра до задней оси
  const rear = () => ({ x: car.x - Math.cos(car.angle) * half, y: car.y - Math.sin(car.angle) * half });
  Object.assign(car.controls, { right: 1, gas: 0.4 });
  for (let i = 0; i < 20; i++) car.move();
  for (let i = 0; i < 30; i++) {
    const before = rear();
    car.move();
    const after = rear();
    // задняя ось не скользит вбок: смещается вдоль корпуса
    const sideways = -Math.sin(car.angle) * (after.x - before.x) + Math.cos(car.angle) * (after.y - before.y);
    assert.ok(Math.abs(sideways) < 0.05, `задняя ось сдвинулась вбок на ${sideways.toFixed(3)} px`);
  }
});

test('пробег для колёс: вперёд растёт ровно на пройденный путь, задним ходом убывает', () => {
  const car = new Car(track);
  ticksUntil(car, { gas: 1 }, (c) => c.speed >= 3);
  assert.ok(Math.abs(car.roll - car.distance) < 1e-9, 'вперёд колёса катятся ровно на пройденный путь — без проскальзывания');
  const forward = car.roll;
  car.speed = -1;
  Object.assign(car.controls, { gas: 0, brake: 0 });
  car.move();
  assert.ok(car.roll < forward, 'назад — колёса крутятся в другую сторону');
});

/** Разогнаться и врезаться в бордюр: руль вправо до упора */
function crash(track, traffic = null) {
  const car = new Car(track);
  Object.assign(car.controls, { gas: 1, right: 1 });
  for (let t = 0; t < 2000 && !car.done; t++) car.step(track, Infinity, traffic && trafficAt(track, traffic, car.ticks));
  return car;
}

test('разбилась — можно вернуть на дорогу: там же, на месте, время идёт дальше', () => {
  const car = crash(track);
  assert.equal(car.status, 'crashed');
  const { s, ticks } = car;
  assert.ok(car.recover(track));
  assert.equal(car.status, 'driving');
  assert.equal(car.speed, 0);
  assert.equal(car.ticks, ticks, 'время не обнулилось: авария стоит секунд');
  assert.ok(Math.abs(car.s - s) < 1, 'встала там же, где разбилась, а не на старте');
  assert.ok(!car.hitsWall(track), 'не в бордюре');
  Object.assign(car.controls, { gas: 1, right: 0 });
  for (let t = 0; t < 30; t++) car.step(track);
  assert.equal(car.status, 'driving', 'и сразу едет дальше');
  assert.ok(car.bestS > s, 'прогресс растёт с места аварии');
});

test('на дорогу встаёт не под колёса потоку; целую машину не трогаем', () => {
  const busy = withTraffic(track, 'all');
  const car = crash(busy, busy.traffic);
  const traffic = trafficAt(busy, busy.traffic, car.ticks);
  if (car.recover(busy, traffic)) {
    const near = Math.min(...traffic.map((o) => Math.hypot(o.x - car.x, o.y - car.y)));
    assert.ok(near >= 110, `до ближайшей машины ${near.toFixed(0)} px`);
  } else assert.equal(car.status, 'crashed', 'места нет — стоит, пока не освободится');
  assert.equal(new Car(track).recover(track), false, 'едущую машину не переставляют');
});

test('попутная обгоняет насквозь: пока не разъехались — не авария, даже если мы разогнались', () => {
  const car = new Car(track);
  car.speed = 2;
  const van = (dx, speed) => {
    const x = car.x + Math.cos(car.angle) * dx, y = car.y + Math.sin(car.angle) * dx;
    return [{ id: 7, kind: 'van', x, y, angle: car.angle, speed, oncoming: false, poly: rectPoly(x, y, car.angle, { length: 60, width: 26 }) }];
  };
  assert.equal(car.hitsTraffic(van(-40, 5)), false, 'фургон быстрее влез сзади — он объезжает сам');
  car.speed = 8;
  assert.equal(car.hitsTraffic(van(-10, 5)), false, 'мы разогнались, пока он внутри, — всё равно не авария');
  assert.equal(car.hitsTraffic(van(-200, 5)), false, 'разъехались');
  assert.equal(car.hitsTraffic(van(40, 5)), true, 'а теперь догнали его сами — авария');
});

test('целиком внутри чужой машины — тоже касание (не только когда пересеклись края)', () => {
  const car = new Car(track);
  car.speed = 8;
  const bus = [{ id: 3, kind: 'bus', x: car.x, y: car.y, angle: car.angle, speed: 1, oncoming: false, poly: rectPoly(car.x, car.y, car.angle, { length: 120, width: 40 }) }];
  assert.equal(car.hitsTraffic(bus), true);
});

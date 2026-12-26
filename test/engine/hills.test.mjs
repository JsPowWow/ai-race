// Горки: высота дороги вдоль кольца, насыпь по бокам, уклон тянет машину. Плоские трассы не меняются.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Car, CAR } from '../../engine/world/car.ts';
import { getTrainingTrack, generateTrack, pointAt, TRAINING_TRACKS, DRIVE_TRACKS } from '../../engine/world/track.ts';
import { heightAt, groundAt, slopeAt, footOf, BANK } from '../../engine/world/hills.ts';

const hills = getTrainingTrack('hills');
const flat = getTrainingTrack('warmup');

/** Где на «Горках» самая высокая точка и самый крутой подъём */
function survey(track) {
  let top = { s: 0, h: 0 }, climb = { s: 0, k: 0 }, fall = { s: 0, k: 0 };
  for (let s = 0; s < track.lap; s += 4) {
    const h = heightAt(track, s), k = slopeAt(track, s);
    if (h > top.h) top = { s, h };
    if (k > climb.k) climb = { s, k };
    if (k < fall.k) fall = { s, k };
  }
  return { top, climb, fall };
}

test('у плоской трассы горок нет: высота и уклон — ноль везде', () => {
  assert.equal(flat.hills, undefined);
  for (let s = 0; s < flat.lap; s += 50) {
    assert.equal(heightAt(flat, s), 0);
    assert.equal(slopeAt(flat, s), 0);
  }
  const p = pointAt(flat, 300);
  assert.equal(groundAt(flat, p.x, p.y), 0);
});

test('на «Горках» дорога поднимается до 60 px, а уклон — не круче 1 к 3', () => {
  const { top, climb, fall } = survey(hills);
  assert.ok(Math.abs(top.h - 60) < 1, `вершина ${top.h.toFixed(1)}`);
  assert.ok(climb.k > 0.1 && climb.k < 0.34, `подъём ${climb.k.toFixed(3)}`);
  assert.ok(fall.k < -0.1 && fall.k > -0.34, `спуск ${fall.k.toFixed(3)}`);
  assert.ok(Math.abs(heightAt(hills, top.s + hills.lap) - top.h) < 1e-6, 'второй круг — те же горки');
});

test('насыпь: на дороге — высота дороги, на откосе ниже, за подножием — стол', () => {
  const { top } = survey(hills);
  const p = pointAt(hills, top.s);
  const nx = -Math.sin(p.angle), ny = Math.cos(p.angle); // поперёк дороги
  const at = (d) => groundAt(hills, p.x + nx * d, p.y + ny * d);
  const edge = hills.width / 2 + BANK.kerb;
  assert.ok(Math.abs(at(0) - top.h) < 1, 'посередине дороги');
  assert.ok(Math.abs(at(edge - 1) - top.h) < 1, 'бордюр — ещё наверху');
  const half = at(edge + footOf(top.h) / 2);
  assert.ok(half > 5 && half < top.h - 5, `середина откоса ${half.toFixed(1)}`);
  assert.ok(at(edge + footOf(top.h) + 10) < 0.1, 'за подножием — стол');
});

/** Пускает машину накатом (без газа) с полной скорости из точки s по ходу трассы, сколько скорости осталось через n тиков */
function coast(track, s, n, speed = CAR.maxSpeed * 0.6) {
  const car = new Car(track);
  const p = pointAt(track, s);
  Object.assign(car, { x: p.x, y: p.y, angle: p.angle, s, bestS: s, bestAlong: s, segIdx: p.idx, speed });
  for (let i = 0; i < n && !car.done; i++) car.step(track);
  return car.speed;
}

test('в горку машина тормозит сама, с горки — разгоняется', () => {
  const { climb, fall } = survey(hills);
  const level = coast(flat, 300, 20);
  assert.ok(coast(hills, climb.s - 30, 20) < level - 0.5, 'в горку накатом теряет больше, чем на ровном');
  assert.ok(coast(hills, fall.s - 30, 20) > level + 0.5, 'с горки накатом едет быстрее');
});

test('с горки на газу можно чуть превысить максимум, но не бесконечно', () => {
  const { fall } = survey(hills);
  const car = new Car(hills);
  const p = pointAt(hills, fall.s - 200);
  Object.assign(car, { x: p.x, y: p.y, angle: p.angle, s: fall.s - 200, bestS: fall.s - 200, bestAlong: fall.s - 200, segIdx: p.idx, speed: CAR.maxSpeed });
  car.controls.gas = 1;
  let top = 0;
  for (let i = 0; i < 80 && !car.done; i++) {
    car.angle = pointAt(hills, car.s).angle; // держим ровно по дороге
    car.step(hills);
    top = Math.max(top, car.speed);
  }
  assert.ok(top > CAR.maxSpeed + 0.2, `с горки ${top.toFixed(2)}`);
  assert.ok(top <= CAR.maxSpeed * 1.25 + 1e-9, 'не быстрее предела');
});

test('с места на газу машина въезжает на самую крутую горку — ползком, но не глохнет', () => {
  for (const track of [hills, getTrainingTrack('serpentine'), generateTrack('митап декабрь · этап 1')]) {
    const { climb } = survey(track);
    const start = climb.s - 60;
    const car = new Car(track);
    const p = pointAt(track, start);
    Object.assign(car, { x: p.x, y: p.y, angle: p.angle, s: start, bestS: start, bestAlong: start, segIdx: p.idx, speed: 0 });
    car.controls.gas = 1;
    let slowest = Infinity;
    for (let i = 0; i < 400 && !car.done && car.s < climb.s + 60; i++) {
      car.angle = pointAt(track, car.s).angle; // держим ровно по дороге
      car.step(track);
      if (i > 30) slowest = Math.min(slowest, car.speed);
    }
    assert.ok(car.s >= climb.s + 60, `${track.id}: застрял на уклоне ${climb.k.toFixed(2)}`);
    assert.ok(slowest > 0.5, `${track.id}: в горку ${slowest.toFixed(2)} — почти стоит`);
  }
});

test('на ровном газ упирается в максимум, как и раньше', () => {
  const car = new Car(flat);
  car.controls.gas = 1;
  for (let i = 0; i < 300; i++) car.move();
  assert.ok(car.speed <= CAR.maxSpeed && car.speed > CAR.maxSpeed - 0.1);
  assert.equal(car.hill, 0);
});

test('на вершине на скорости машина легчает: руль слушается хуже; медленно — держит дорогу', async () => {
  const { airAt } = await import('../../engine/world/hills.ts');
  const { top } = survey(hills);
  assert.equal(airAt(flat, 300, CAR.maxSpeed * 1.25), 0, 'на ровном не взлетают');
  assert.equal(airAt(hills, top.s, 1), 0, 'медленно — колёса держат');
  assert.ok(airAt(hills, top.s, CAR.maxSpeed * 1.25) > 0.5, 'на полном ходу — почти в воздухе');
  // один и тот же руль: на вершине машина поворачивает меньше, чем на ровном
  const turn = (track, s) => {
    const car = new Car(track);
    const p = pointAt(track, s);
    Object.assign(car, { x: p.x, y: p.y, angle: p.angle, s, bestS: s, bestAlong: s, segIdx: p.idx, speed: CAR.maxSpeed * 1.2, steer: 1 });
    car.controls.right = 1; car.controls.gas = 1;
    car.step(track);
    return car.angle - p.angle;
  };
  assert.ok(turn(hills, top.s) < turn(flat, 300) * 0.8, 'на вершине руль слабее');
});

test('на трассах по seed тоже горки: не у старта, не у развилки, и одинаковые у всех', () => {
  let total = 0;
  for (let i = 0; i < 30; i++) {
    const t = generateTrack(`горки-${i}`);
    assert.ok(t.hills, `горки-${i}: есть горка`);
    for (let s = -250; s <= 250; s += 10) assert.equal(heightAt(t, s), 0, `горки-${i}: у старта ровно (${s})`);
    for (const isl of t.islands) {
      for (let s = isl.sign.s - 150; s <= Math.max(isl.forkS, isl.mergeS) + 200; s += 10) {
        assert.equal(heightAt(t, s), 0, `горки-${i}: у развилки ровно (${Math.round(s)})`);
      }
    }
    for (let s = 0; s < t.lap; s += 20) assert.ok(Math.abs(slopeAt(t, s)) < 0.34, `горки-${i}: уклон не круче 1 к 3`);
    total += t.hills.filter((h, k) => h > 0.01 && !(t.hills[k - 1] > 0.01)).length;
  }
  assert.ok(total >= 40, `горок на 30 трассах — ${total}`);
  assert.deepEqual(generateTrack('финал-2026').hills, generateTrack('финал-2026').hills);
});

test('трассы для езды руками — все с горками, учебные — плоские; откос не ложится на соседний кусок дороги', () => {
  for (const { id } of TRAINING_TRACKS) assert.equal(getTrainingTrack(id).hills, undefined, `${id}: учебная — плоская`);
  for (const { id } of DRIVE_TRACKS) {
    const t = getTrainingTrack(id);
    assert.ok(t.hills, `${id}: есть горки`);
    for (let s = -250; s <= 250; s += 10) assert.equal(heightAt(t, s), 0, `${id}: у старта ровно (${s})`);
    for (let s = 0; s < t.lap; s += 20) assert.ok(Math.abs(slopeAt(t, s)) < 0.34, `${id}: уклон не круче 1 к 3`);
    // откос горки не дотягивается до другого куска кольца (рядом по прямой, но далеко по дороге — например, за шпилькой)
    const { center, cum, lap, width } = t;
    const ring = (a, b) => { const d = Math.abs(a - b) % lap; return Math.min(d, lap - d); };
    for (let i = 0; i < center.length; i += 2) {
      const h = heightAt(t, cum[i]);
      if (h < 0.5) continue;
      const reach = width / 2 + BANK.kerb + footOf(h);
      for (let j = 0; j < center.length; j += 2) {
        if (ring(cum[i], cum[j]) < 2 * reach) continue;
        const d = Math.hypot(center[j].x - center[i].x, center[j].y - center[i].y);
        assert.ok(d > reach + width / 2, `${id}: откос у s=${Math.round(cum[i])} ложится на дорогу у s=${Math.round(cum[j])}`);
      }
    }
  }
});

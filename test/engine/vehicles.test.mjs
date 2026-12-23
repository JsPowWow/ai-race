// Поток машин разный: легковые, минивэны, фургоны, грузовички, автобусы. Длина — настоящая: её видят сенсоры и чувствуют бока.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTrainingTrack, generateTrack } from '../../engine/world/track.ts';
import { withTraffic, trafficAt, VEHICLES, rectPoly } from '../../engine/world/traffic.ts';
import { Car, CAR } from '../../engine/world/car.ts';

const spots = (track) => trafficAt(track, track.traffic, 0);

test('в потоке есть все виды машин, легковых — больше всех', () => {
  const count = {};
  for (let i = 0; i < 12; i++) {
    for (const o of spots(withTraffic(generateTrack(`поток-${i}`), 'all'))) count[o.kind] = (count[o.kind] ?? 0) + 1;
  }
  for (const kind of Object.keys(VEHICLES)) assert.ok(count[kind] > 0, `нет ни одного: ${kind}`);
  assert.ok(Object.values(count).every((n) => n <= count.car), 'легковых больше, чем любых других');
});

test('вид машины — из seed трассы: везде один и тот же', () => {
  const a = spots(withTraffic(getTrainingTrack('snake'), 'all')).map((o) => o.kind).join();
  const b = spots(withTraffic({ ...getTrainingTrack('snake') }, 'all')).map((o) => o.kind).join();
  assert.equal(a, b);
});

test('корпус машины потока — её настоящего размера: автобус длиннее легковой', () => {
  const bus = rectPoly(0, 0, 0, VEHICLES.bus), car = rectPoly(0, 0, 0, VEHICLES.car);
  const length = (p) => Math.hypot(p[0] - p[6], p[1] - p[7]);
  assert.equal(Math.round(length(car)), VEHICLES.car.length);
  assert.equal(Math.round(length(bus)), VEHICLES.bus.length);
  assert.ok(VEHICLES.bus.length > 2 * VEHICLES.car.length - 1);
  assert.deepEqual({ ...VEHICLES.car }, { length: CAR.length, width: CAR.width }, 'легковая потока — как своя');
});

test('в борт автобуса врезаешься и у его хвоста, а не только у середины', () => {
  const track = getTrainingTrack('warmup');
  const car = new Car(track);
  const hl = VEHICLES.bus.length / 2;
  // автобус стоит поперёк, его хвост — прямо у нашего носа
  const x = car.x + 30, y = car.y + hl - 6;
  const bus = { id: 0, kind: 'bus', x, y, angle: Math.PI / 2, speed: 0, oncoming: true, poly: rectPoly(x, y, Math.PI / 2, VEHICLES.bus) };
  assert.ok(car.hitsTraffic([bus]));
});

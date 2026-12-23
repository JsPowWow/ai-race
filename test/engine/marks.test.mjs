// Следы шин и искры: только картинка, но правила простые — визг шин оставляет след, новый заезд его стирает,
// удар сыплет искрами, и один и тот же удар выглядит одинаково
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marksOf, sparkAt, TREAD_LIFE } from '../../engine/draw/marks.ts';

const drive = (car, ticks, change = {}) => {
  for (let i = 0; i < ticks; i++) {
    Object.assign(car, change, { ticks: car.ticks + 1, x: car.x + (car.speed ?? 0) });
    marksOf(car);
  }
};

test('прямо и спокойно — следов нет; руль до упора на скорости — тянется след', () => {
  const car = { x: 0, y: 0, angle: 0, speed: 4, steer: 0, ticks: 0, status: 'running' };
  drive(car, 30);
  assert.equal(marksOf(car).treads.filter(Boolean).length, 0);
  drive(car, 30, { steer: 1 });
  assert.ok(marksOf(car).treads.filter(Boolean).length >= 29);
});

test('след тает со временем, а новый заезд (тик назад) стирает его сразу', () => {
  const car = { x: 0, y: 0, angle: 0, speed: 4, steer: 1, ticks: 0, status: 'running' };
  drive(car, 20);
  drive(car, TREAD_LIFE + 5, { steer: 0 });
  assert.equal(marksOf(car).treads.filter(Boolean).length, 0);
  drive(car, 10, { steer: 1 });
  Object.assign(car, { ticks: 0, steer: 0 });
  assert.equal(marksOf(car).treads.filter(Boolean).length, 0);
});

test('авария сыплет искрами, они падают на стол и гаснут; один удар — одни искры', () => {
  const hit = () => {
    const car = { x: 100, y: 50, angle: 0.3, speed: 4, ticks: 10, status: 'crashed' };
    return marksOf(car).sparks;
  };
  const sparks = hit();
  assert.ok(sparks.length > 10);
  assert.deepEqual(hit(), sparks);
  const s = sparks[0];
  assert.ok(sparkAt(s, 3).z > 0);
  assert.equal(sparkAt(s, s.life + 1), null);
});

// Свет машин на асфальте: фары светят вперёд, отсвет стоп-сигналов — назад и только когда есть чему гореть
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beamOf, tailOf, tailGlow, lightsOn } from '../../engine/draw/headlights.ts';

const car = { x: 100, y: 50, angle: 0 }; // смотрит вправо, по +x

test('фары светят перед носом, стоп-сигналы — позади кормы', () => {
  const head = beamOf(car, 44, 20), tail = tailOf(car, 44, 20);
  assert.equal(head.from.x, 122); // нос: середина + полдлины
  assert.ok(head.to.x > head.from.x);
  assert.ok(Math.abs(tail.from.x - 78) < 1e-9); // корма: середина − полдлины
  assert.ok(tail.to.x < tail.from.x);
  assert.ok(tail.from.x - tail.to.x < head.to.x - head.from.x, 'отсвет тормоза короче света фар');
});

test('тормоз горит и днём, ночью задние фонари тлеют, днём без тормоза — ничего', () => {
  assert.equal(tailGlow(1, false), 1);
  assert.equal(tailGlow(0, false), 0);
  const idle = tailGlow(0, true);
  assert.ok(idle > 0 && idle < 1);
});

test('фары включены, только если цвет света виден', () => {
  assert.equal(lightsOn('rgb(255 244 214 / 0)'), false);
  assert.equal(lightsOn('rgb(255 236 190 / 0.2)'), true);
});

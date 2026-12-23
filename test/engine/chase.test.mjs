// Камера вида из машины: на скорости обзор шире, на аварии — встряска, а с «меньше движения» — ни того ни другого
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chase, CHASE } from '../../engine/draw/cockpit/camera.ts';
import { KMH_PER_SPEED } from '../../engine/draw/cockpit/dash.ts';
import { CAR } from '../../engine/world/car.ts';

/** Проехать n кадров прямо на скорости speed; crashAt — на каком кадре авария */
function ride(n, { speed = CAR.maxSpeed, crashAt = -1, calm = false } = {}) {
  const chase = new Chase();
  const bobs = [];
  for (let i = 0; i < n; i++) {
    chase.follow({ x: i * speed, y: 0, angle: 0, speed, status: crashAt >= 0 && i >= crashAt ? 'crashed' : 'running' }, CHASE.smooth, calm);
    bobs.push(Math.abs(chase.bob));
  }
  return { chase, bobs };
}

test('на полном газу обзор шире, стоя — обычный', () => {
  assert.ok(ride(120).chase.fov > CHASE.fov + CHASE.rush * 0.9);
  assert.equal(ride(120, { speed: 0 }).chase.fov, CHASE.fov);
});

test('авария трясёт камеру, и тряска за секунду утихает', () => {
  const { bobs } = ride(100, { crashAt: 20 });
  assert.equal(Math.max(...bobs.slice(0, 20)), 0);
  assert.ok(Math.max(...bobs.slice(20, 30)) > 2);
  assert.equal(bobs.at(-1), 0);
});

test('«меньше движения» — без тряски и без «дыхания» обзора', () => {
  const { chase, bobs } = ride(100, { crashAt: 20, calm: true });
  assert.equal(Math.max(...bobs), 0);
  assert.equal(chase.fov, CHASE.fov);
});

test('спидометр: полный газ — 108 км/ч (машина 44 px ≈ 4,4 м, 60 тиков в секунду)', () => {
  assert.equal(Math.round(CAR.maxSpeed * KMH_PER_SPEED), 108);
});

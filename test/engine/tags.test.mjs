// Подписи над машинами: две машины рядом — таблички не ложатся друг на друга.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeTag } from '../../engine/draw/car-draw.ts';
import { Camera } from '../../engine/draw/render.ts';

const box = { w: 120, h: 22 };
const canvas = { width: 800, height: 600 };
const free = { top: 0, bottom: 0 };
const overlap = (a, b) => a.left < b.left + box.w && b.left < a.left + box.w && a.top < b.top + box.h && b.top < a.top + box.h;

test('две машины рядом — подписи одна над другой, а не друг на друге', () => {
  const placed = [];
  const a = placeTag(box, { x: 400, y: 300 }, canvas, free, placed);
  const b = placeTag(box, { x: 404, y: 302 }, canvas, free, placed);
  const c = placeTag(box, { x: 398, y: 299 }, canvas, free, placed);
  assert.deepEqual(a, { left: 340, top: 278 }, 'первая — прямо над машиной');
  assert.ok(!overlap(a, b) && !overlap(a, c) && !overlap(b, c), 'все три таблички врозь');
  assert.ok(b.top < a.top, 'вторая встала над первой');
});

test('у верхнего края, под табло, новая подпись встаёт под прежнюю', () => {
  const placed = [];
  const cover = { top: 60, bottom: 0 };
  const a = placeTag(box, { x: 400, y: 40 }, canvas, cover, placed);
  const b = placeTag(box, { x: 400, y: 40 }, canvas, cover, placed);
  assert.equal(a.top, 62, 'подпись не заходит под табло');
  assert.ok(b.top >= a.top + box.h, 'вторая — ниже первой');
});

test('далёкие машины подписи не двигают', () => {
  const placed = [];
  placeTag(box, { x: 100, y: 300 }, canvas, free, placed);
  assert.deepEqual(placeTag(box, { x: 600, y: 300 }, canvas, free, placed), { left: 540, top: 278 });
});

test('новый кадр камеры — место под подписи снова свободно', () => {
  const cam = new Camera();
  const track = { bbox: { minX: 0, minY: 0, maxX: 800, maxY: 600 } };
  cam.update(canvas, track, null, 1);
  placeTag(box, { x: 400, y: 300 }, canvas, free, cam.tags);
  cam.update(canvas, track, null, 1);
  assert.deepEqual(placeTag(box, { x: 400, y: 300 }, canvas, free, cam.tags), { left: 340, top: 278 });
});

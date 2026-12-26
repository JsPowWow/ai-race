// Значки за открытия (#14): шаг игры приносит значок один раз, остальные шаги — ничего.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earn } from '../../app/badges.ts';

test('первый свой код — значок «Свой код», второй раз — уже не новый', () => {
  const first = earn([], 'code:fitness');
  assert.equal(first.fresh?.title, 'Свой код');
  assert.deepEqual(first.earned, ['code']);
  const again = earn(first.earned, 'code:mutate');
  assert.equal(again.fresh, null);
  assert.deepEqual(again.earned, ['code']);
});

test('шаг без значка ничего не меняет', () => {
  const r = earn(['code'], 'race:start');
  assert.equal(r.fresh, null);
  assert.deepEqual(r.earned, ['code']);
});

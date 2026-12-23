// Помощник газа (#29): руль до упора на скорости — газ отпущен, иначе машина не впишется в поворот.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistGas, ASSIST_SPEED } from '../../app/drive-assist.ts';

const keys = (over) => ({ gas: 1, brake: 0, left: 0, right: 0, ...over });

test('руль до упора и быстро — газ отпущен, остальное как нажато', () => {
  assert.deepEqual(assistGas(keys({ left: 1 }), ASSIST_SPEED + 1), { gas: 0, brake: 0, left: 1, right: 0, eased: true });
  assert.deepEqual(assistGas(keys({ right: 1, brake: 1 }), 5), { gas: 0, brake: 1, left: 0, right: 1, eased: true });
});

test('медленно, прямо или руль не до упора — газ как нажат', () => {
  assert.equal(assistGas(keys({ left: 1 }), ASSIST_SPEED).gas, 1);
  assert.equal(assistGas(keys({}), 5).gas, 1);
  assert.equal(assistGas(keys({ right: 0.5 }), 5).gas, 1);
  assert.equal(assistGas(keys({ left: 1, right: 1 }), 5).gas, 1); // обе стрелки — руль прямо
  assert.equal(assistGas(keys({ left: 1 }), 5).eased, true);
  assert.equal(assistGas(keys({}), 5).eased, false);
});

test('газ не нажат — помогать нечему', () => {
  assert.equal(assistGas(keys({ gas: 0, left: 1 }), 5).eased, false);
});

test('нажатое не меняется: отпустишь руль — газ вернётся сам', () => {
  const pressed = keys({ left: 1 });
  assistGas(pressed, 5);
  assert.equal(pressed.gas, 1);
});

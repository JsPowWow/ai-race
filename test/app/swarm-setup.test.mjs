// Что поменяли в рое между поколениями (#30): отметки на графике роста — «что помогло, а что нет».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupChanges } from '../../app/tabs/train-setup.ts';

const base = { track: 'Змейка', traffic: 'all', parts: ['careful', 'finish'], own: false, mutation: 'spot', rate: 0.1, population: 100, parents: 2, think: 'smooth', code: {} };

test('ничего не меняли — пусто; первое поколение — тоже пусто: сравнивать не с чем', () => {
  assert.deepEqual(setupChanges(base, { ...base }), []);
  assert.deepEqual(setupChanges(null, base), []);
});

test('каждая перемена — короткой строкой', () => {
  assert.deepEqual(setupChanges(base, { ...base, parts: ['finish', 'smooth'] }), ['+ «Штраф за виляние»', '− «Разбился — теряет половину очков»']);
  assert.deepEqual(setupChanges(base, { ...base, rate: 0.2, population: 200 }), ['мутация 0,10 → 0,20', 'машин 100 → 200']);
  assert.deepEqual(setupChanges(base, { ...base, track: 'Разминка', traffic: 'none' }), ['трасса: Разминка', 'машины: без машин']);
  assert.deepEqual(setupChanges(base, { ...base, own: true }), ['свой fitness из fitness.js']);
  assert.deepEqual(setupChanges(base, { ...base, parents: 1 }), ['родителей 1']);
  assert.deepEqual(setupChanges(base, { ...base, mutation: 'own' }), ['дети: мой mutate.js и crossover.js']);
});

test('поправил свой код — тоже перемена: «Сравни до и после» работает и для mutate.js', () => {
  assert.deepEqual(setupChanges(base, { ...base, code: { mutate: 1 } }), ['поправил mutate.js']);
  assert.deepEqual(setupChanges({ ...base, code: { mutate: 1 } }, { ...base, code: { mutate: 2, fitness: 1 } }), ['поправил mutate.js', 'поправил fitness.js']);
});

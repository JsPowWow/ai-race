// Вердикт «Экзамена»: что он говорит игроку и какой это случай — по нему же приходят значки (#14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdict } from '../../app/tabs/exam-run.ts';

const row = (known, status, into = null) => ({ title: 't', track: null, known, status, into, pct: status === 'finished' ? 1 : 0.4, ticks: 600, bumps: 0 });

test('знакомые доехал, незнакомые — нет: это переобучение', () => {
  const v = verdict([row(true, 'finished'), row(true, 'finished'), row(false, 'crashed', 'wall'), row(false, 'crashed', 'wall')]);
  assert.equal(v.kind, 'overfit');
  assert.match(v.text, /переобучение/);
});

test('доехал везде — экзамен без сходов', () => {
  assert.equal(verdict([row(true, 'finished'), row(false, 'finished')]).kind, 'all');
});

test('доехал и знакомые, и часть незнакомых — не переобучение', () => {
  const v = verdict([row(true, 'finished'), row(false, 'finished'), row(false, 'crashed', 'wall')]);
  assert.notEqual(v.kind, 'overfit');
});

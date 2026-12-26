// Правила финала: время этапа, штраф за сход, места с ничьими.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageTime, standings, finalStandings, nominations, STAGES, stageTrack, hardStages, driveRecorded } from '../../engine/world/rally.ts';

const finished = (seconds) => ({ status: 'finished', finishTick: seconds * 60, limit: 60 * 60, progress: 1 });
const crashed = (progress) => ({ status: 'crashed', finishTick: null, limit: 60 * 60, progress });

test('финиш — это время финиша в секундах', () => {
  assert.equal(stageTime(finished(42)), 42);
});

test('любой финиш лучше любого схода, а из сошедших выше тот, кто проехал дальше', () => {
  const slowFinish = stageTime(finished(59));
  const almostFinished = stageTime(crashed(0.99));
  const earlyCrash = stageTime(crashed(0.1));
  assert.ok(slowFinish < almostFinished);
  assert.ok(almostFinished < earlyCrash);
});

test('не посчитали (завис код) — в самый конец', () => {
  assert.equal(stageTime({ status: 'hung', limit: 0 }), Infinity);
});

test('одинаковая сумма — одно место: 1, 2, 2, 4', () => {
  const entries = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id }));
  const times = { a: 30, b: 40, c: 40, d: 50 };
  const results = Array.from({ length: STAGES }, () => new Map(entries.map((e) => [e.id, finished(times[e.id])])));
  const rows = standings(entries, results, STAGES);
  assert.deepEqual(rows.map((r) => [r.entry.id, r.place]), [['a', 1], ['b', 2], ['c', 2], ['d', 4]]);
});

test('суперфинал: одинаковое время — решает сумма этапов, а одинаково всё — одно место', () => {
  const entries = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id }));
  const stage = { a: 40, b: 30, c: 40, d: 35 }; // сумма этапов: b меньше всех, a и c поровну
  const results = Array.from({ length: STAGES }, () => new Map(entries.map((e) => [e.id, finished(stage[e.id])])));
  const rows = standings(entries, results, STAGES);
  const superfinal = new Map([['a', finished(20)], ['b', finished(20)], ['c', finished(20)], ['d', finished(25)]]);
  assert.deepEqual(finalStandings(rows, superfinal).map((r) => [r.entry.id, r.place]), [['b', 1], ['a', 2], ['c', 2], ['d', 4]]);
});

test('в суперфинале не доехал никто — победителю не пишут штраф как время', () => {
  const entries = ['a', 'b'].map((id) => ({ id, name: id }));
  const results = Array.from({ length: STAGES }, () => new Map(entries.map((e) => [e.id, finished(40)])));
  results.push(new Map([['a', crashed(0.6)], ['b', crashed(0.5)]]));
  const rows = finalStandings(standings(entries, results, STAGES), results[STAGES]);
  const winner = nominations(entries, results, rows).find((a) => a.title === 'Победитель');
  assert.equal(winner.entry.id, 'a');
  assert.equal(winner.text, 'в суперфинале не доехал никто, дальше всех — 60% трассы');
});

test('снятые участники в зачёт не идут', () => {
  const entries = [{ id: 'a', name: 'a' }, { id: 'b', name: 'b', dq: true }];
  const results = Array.from({ length: STAGES }, () => new Map(entries.map((e) => [e.id, finished(30)])));
  assert.deepEqual(standings(entries, results, STAGES).map((r) => r.entry.id), ['a']);
});

test('страховка ведущего: этап, где не доехал никто, помечен трудным', () => {
  const tracks = [stageTrack('страховка · этап 1'), stageTrack('страховка · этап 2')];
  const standing = { brain: {}, think: () => [0, 1, 0, 0, 0, 0, 0], sensors: { count: 5, spread: 90, length: 160 } };
  assert.deepEqual(hardStages(tracks, [standing]), [0, 1], 'кто стоит на месте, не доедет никуда');
  assert.deepEqual(hardStages(tracks, []), [0, 1]);
});

test('в финале удар — не конец этапа: результат знает удары, авария — только третий', () => {
  const track = stageTrack('удары · этап 1');
  /** Руль вправо 20 тиков из каждых 60, остальное — влево: машина раз за разом бьётся о бордюр и отъезжает */
  let tick = 0;
  const think = () => (tick++ % 60 < 20 ? [1, 0, 0, 1] : [0.5, 0, 1, 0]);
  const r = driveRecorded(track, { brain: { layers: [] }, think });
  assert.deepEqual([r.status, r.bumps], ['crashed', 2]);
});

test('«Ни царапины» — лучшему из тех, кто проехал все этапы без единого удара (кроме победителя)', () => {
  const entries = ['a', 'b', 'c'].map((id) => ({ id, name: id }));
  const run = (seconds, bumps) => ({ ...finished(seconds), bumps });
  const stage = { a: run(30, 1), b: run(35, 0), c: run(40, 0) };
  const results = Array.from({ length: STAGES }, () => new Map(entries.map((e) => [e.id, stage[e.id]])));
  const rows = standings(entries, results, STAGES);
  const clean = nominations(entries, results, rows).find((a) => a.title === 'Ни царапины');
  assert.equal(clean?.entry.id, 'b');
});

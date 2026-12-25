// Контрольный заезд (#24): честная мерка «новый вариант мозга лучше прежнего или хуже».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTrainingTrack } from '../../engine/world/track.ts';
import { withTraffic } from '../../engine/world/traffic.ts';
import { controlRun, verdict, controlText, controlPower, powerPoints } from '../../engine/course/control.ts';
import { BOTS, driverOf } from '../helpers.mjs';

const TRACKS = [withTraffic(getTrainingTrack('warmup'), 'all'), withTraffic(getTrainingTrack('snake'), 'all')];

test('контрольный заезд детерминирован: два прогона — один результат', () => {
  for (const file of BOTS) {
    assert.deepEqual(controlRun(TRACKS, driverOf(file)), controlRun(TRACKS, driverOf(file)), file.name);
  }
});

test('вердикт: сам с собой — «так же», с тем, кто хуже, — «лучше», и наоборот', () => {
  const results = BOTS.map((file) => controlRun(TRACKS, driverOf(file))).sort((a, b) => a.score - b.score);
  const [best, worst] = [results[0], results.at(-1)];
  assert.ok(best.score < worst.score, 'боты едут по-разному');
  assert.equal(verdict(best, best, TRACKS).mark, 'same');
  assert.equal(verdict(best, worst, TRACKS).mark, 'better');
  assert.equal(verdict(worst, best, TRACKS).mark, 'worse');
  assert.ok(verdict(best, worst, TRACKS).text.length > 0);
});

test('кто не доехал, объясняем словами: круг, на котором разбился', () => {
  const stands = { brain: null, think: () => [0, 0, 0, 0], sensors: undefined };
  const still = controlRun(TRACKS, stands);
  assert.ok(still.legs.every((leg) => leg.seconds === null && leg.lap === 1), 'стоя на месте, никуда не доедешь');
  assert.match(controlText(still), /^проехал \d+%$/);
  const good = BOTS.map((file) => controlRun(TRACKS, driverOf(file))).find((r) => r.legs.every((leg) => leg.seconds !== null));
  assert.ok(good, 'хотя бы один бот доезжает обе трассы');
  assert.match(controlText(good), /^\d+,\d с$/);
  const v = verdict(still, good, TRACKS);
  assert.equal(v.mark, 'worse');
  assert.match(v.text, /не успел доехать|разбился/);
});

test('сила на контрольном — от 0 до 1: стоял — 0, кто лучше по вердикту, тот и сильнее, финиш сильнее любого схода', () => {
  const stands = { brain: null, think: () => [0, 0, 0, 0], sensors: undefined };
  assert.equal(controlPower(controlRun(TRACKS, stands), TRACKS), 0, 'не тронулся — сила ноль');
  const results = BOTS.map((file) => controlRun(TRACKS, driverOf(file))).sort((a, b) => a.score - b.score);
  const powers = results.map((r) => controlPower(r, TRACKS));
  assert.ok(powers.every((p) => p > 0 && p < 1), `в пределах: ${powers}`);
  for (let i = 1; i < powers.length; i++) assert.ok(powers[i - 1] >= powers[i], 'меньше итог в секундах — больше сила');
  // доехал обе трассы хоть как медленно — сильнее, чем разбился на последних метрах
  const slowest = { legs: TRACKS.map(() => ({ seconds: 1e9, progress: 1 })), score: 0 };
  const crashLate = { legs: TRACKS.map(() => ({ seconds: null, progress: 0.99 })), score: 0 };
  assert.ok(controlPower(slowest, TRACKS) > controlPower(crashLate, TRACKS));
});

test('вердикт не спорит с табло: одинаковые очки силы — «так же», разные — «лучше» или «хуже»', () => {
  const finish = (a, b) => ({ legs: [{ track: 'А', status: 'finished', seconds: a, progress: 1, lap: null },
    { track: 'Б', status: 'finished', seconds: b, progress: 1, lap: null }], score: a + b });
  const base = finish(20, 20);
  // сотые секунды на табло не видны — и вердикт их не замечает
  const tiny = finish(20.01, 20);
  assert.equal(powerPoints(controlPower(tiny, TRACKS)), powerPoints(controlPower(base, TRACKS)));
  assert.equal(verdict(tiny, base, TRACKS).mark, 'same');
  // секунда — уже видно на табло, и вердикт с ним согласен
  const slower = finish(21, 20);
  assert.ok(powerPoints(controlPower(slower, TRACKS)) < powerPoints(controlPower(base, TRACKS)));
  assert.equal(verdict(slower, base, TRACKS).mark, 'worse');
  assert.equal(verdict(base, slower, TRACKS).mark, 'better');
  assert.equal(verdict(base, slower, TRACKS).text, 'быстрее на 1,0 с');
});

test('текст вердикта — про трассу из таблицы и в ту же сторону, что вердикт', () => {
  const leg = (track, seconds, progress, status = seconds === null ? 'crashed' : 'finished') => ({ track, status, seconds, progress, lap: seconds === null ? 1 : null });
  const score = (legs) => legs.reduce((sum, l) => sum + (l.seconds ?? 1000 * (2 - l.progress)), 0);
  const result = (...legs) => ({ legs, score: score(legs) });
  // оба сходят на обеих трассах: называем трассу и проценты, как в ячейках «сход 44%»
  const before = result(leg('А', null, 0.44), leg('Б', null, 0.30));
  const now = result(leg('А', null, 0.24), leg('Б', null, 0.31));
  const v = verdict(now, before, TRACKS);
  assert.equal(v.mark, 'worse');
  assert.equal(v.text, 'трасса «А»: сход на 24% трассы, а прежний — на 44%');
  // доехал там, где прежний разбивался, но в целом хуже — про это не говорим, называем, где хуже
  const was = result(leg('А', 20, 1), leg('Б', null, 0.9));
  const is = result(leg('А', null, 0.1), leg('Б', 30, 1));
  const w = verdict(is, was, TRACKS);
  assert.equal(w.mark, 'worse');
  assert.match(w.text, /^трасса «А»: разбился/);
});

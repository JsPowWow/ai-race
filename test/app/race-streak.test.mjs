// Цель урока 5 (#30): обогнать всех ботов на трёх трассах подряд — не перебирая их.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { winStreak, beatBots } from '../../app/tabs/race-results.ts';

test('победа на новой трассе — в серию, на той же — не считается, проигрыш — серия с нуля', () => {
  let s = winStreak([], 'аня', true);
  assert.deepEqual(s, ['аня']);
  s = winStreak(s, 'аня', true);
  assert.deepEqual(s, ['аня'], 'та же трасса ещё раз — не перебирать');
  s = winStreak(s, 'боря', true);
  s = winStreak(s, 'вера', true);
  assert.deepEqual(s, ['аня', 'боря', 'вера']);
  assert.deepEqual(winStreak(s, 'гоша', false), [], 'проиграл боту — серия заново');
});

test('гонка без твоего мозга серию не трогает', () => {
  assert.deepEqual(winStreak(['аня'], 'боря', null), ['аня']);
});

const racer = (source, status, finishTick = 0, bestS = 0) => ({ entrant: { name: source, source }, car: { status, finishTick, bestS } });

test('обогнал ботов — доехал, и ни одного бота впереди; чужие файлы не мешают', () => {
  assert.equal(beatBots([racer('bot', 'finished', 900), racer('mine', 'finished', 800)]), true);
  assert.equal(beatBots([racer('bot', 'finished', 700), racer('mine', 'finished', 800)]), false);
  assert.equal(beatBots([racer('file', 'finished', 600), racer('mine', 'finished', 800), racer('bot', 'crashed', 0, 50)]), true);
  assert.equal(beatBots([racer('mine', 'crashed', 0, 90), racer('bot', 'crashed', 0, 50)]), false, 'не доехал — не победа');
  assert.equal(beatBots([racer('bot', 'finished', 700)]), null, 'твоего мозга нет в гонке');
});

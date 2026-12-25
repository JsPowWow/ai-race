// Цель урока 5 (#30): обогнать всех ботов на трёх трассах подряд — не перебирая их.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { winStreak, beatBots, yourRace, driverRace, standings, botLesson } from '../../app/tabs/race-results.ts';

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

// После гонки игрок видит себя первой карточкой итогов: место и что делать дальше (#30, проход новичка)
const TRACK = { startS: 0, finishS: 1000 };
const ride = (name, source, status, { finishTick = 0, bestS = 0, crashedInto = null } = {}) =>
  ({ entrant: { name, source }, car: { status, finishTick, ticks: finishTick, bestS, crashedInto } });

test('итог для тебя: место из скольких и совет по тому, как кончилась гонка', () => {
  const bots = [ride('Торетто', 'bot', 'finished', { finishTick: 3486, bestS: 1000 }), ride('Бабушка', 'bot', 'finished', { finishTick: 4344, bestS: 1000 })];
  const won = yourRace([ride('Ты', 'mine', 'finished', { finishTick: 3300, bestS: 1000 }), ...bots], TRACK);
  assert.match(won.title, /^Ты — 1-й из 3$/);
  assert.match(won.text, /55,0 с.*новую трассу/);

  const late = yourRace([...bots, ride('Ты', 'mine', 'finished', { finishTick: 3606, bestS: 1000 })], TRACK);
  assert.match(late.title, /^Ты — 2-й из 3$/);
  assert.match(late.text, /отстал от Торетто на 2,0 с/);

  const hit = yourRace([...bots, ride('Ты', 'mine', 'crashed', { bestS: 170, crashedInto: 'car' })], TRACK);
  assert.match(hit.title, /^Ты — 3-й из 3$/);
  assert.match(hit.text, /авария на 17%.*машин/);

  const kerb = yourRace([...bots, ride('Ты', 'mine', 'crashed', { bestS: 420, crashedInto: 'wall' })], TRACK);
  assert.match(kerb.text, /бордюр на 42%.*Сборка/, "совет ведёт к сборке: глаза дальше");

  assert.equal(yourRace(bots, TRACK), null, 'твоего мозга в гонке нет — карточки нет');
});

test('посреди гонки разбившийся стоит ниже тех, кто ещё едет, даже если уехал дальше', () => {
  const racer = (name, status, bestS, finishTick = null) => ({ entrant: { name }, car: { status, bestS, finishTick } });
  const order = standings([
    racer('Молния', 'crashed', 900),
    racer('Дедушка', 'driving', 400),
    racer('Торетто', 'finished', 3000, 2400),
    racer('Бабушка', 'driving', 600),
  ]).map((r) => r.entrant.name);
  assert.deepEqual(order, ['Торетто', 'Бабушка', 'Дедушка', 'Молния']);
});

test('ты сам за рулём: место, отставание от лидера и что дальше; без тебя — итога нет', () => {
  const bots = [ride('Торетто', 'bot', 'finished', { finishTick: 3486, bestS: 1000 }), ride('Бабушка', 'bot', 'crashed', { bestS: 400 })];
  const won = driverRace([ride('Ты', 'driver', 'finished', { finishTick: 3300, bestS: 1000 }), ...bots], TRACK);
  assert.match(won.title, /^За рулём — 1-й из 3$/);
  assert.match(won.text, /55,0 с.*Я учу/);
  const late = driverRace([...bots, ride('Ты', 'driver', 'finished', { finishTick: 3606, bestS: 1000 })], TRACK);
  assert.match(late.text, /Торетто быстрее на 2,0 с/);
  const hit = driverRace([...bots, ride('Ты', 'driver', 'crashed', { bestS: 170, crashedInto: 'kerb' })], TRACK);
  assert.match(hit.text, /^бордюр на/);
  assert.equal(driverRace(bots, TRACK), null);
});

test('«Дедушка» сошёл — в итогах объяснение: переобучение, урок 4', () => {
  const crashed = botLesson([ride('Дедушка', 'bot', 'crashed', { bestS: 30 }), ride('Ты', 'mine', 'finished', { finishTick: 3300, bestS: 1000 })]);
  assert.match(crashed.title, /Дедушка/);
  assert.match(crashed.text, /Разминк/);
  assert.match(crashed.text, /Экзамен/);
  assert.equal(botLesson([ride('Дедушка', 'bot', 'finished', { finishTick: 5000, bestS: 1000 })]), null, 'доехал — объяснять нечего');
  assert.equal(botLesson([ride('Дедушка', 'file', 'crashed', { bestS: 30 })]), null, 'чужой файл с тем же именем — не бот');
});

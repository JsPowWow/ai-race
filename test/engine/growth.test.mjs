// График роста роя: в «Миксе» (трасса меняется почти каждое поколение) линия сглаживается, а время финиша не рисуется
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixedTracks } from '../../engine/draw/netviz.ts';

const point = (gen, trackName) => ({ gen, trackName, progressPct: 50, finished: false, finishers: 0 });

test('«Микс» узнаём по частой смене трассы, одну-две смены — нет', () => {
  const mix = ['Разминка', 'Змейка', 'Шпилька', 'урок-7', 'Разминка', 'Змейка'].map((t, i) => point(i + 1, t));
  assert.equal(mixedTracks(mix), true);
  const once = ['Разминка', 'Разминка', 'Змейка', 'Змейка', 'Змейка'].map((t, i) => point(i + 1, t));
  assert.equal(mixedTracks(once), false, 'сменил трассу раз — это не «Микс»');
  assert.equal(mixedTracks([]), false);
  assert.equal(mixedTracks([point(1, undefined), point(2, undefined)]), false, 'старый график без имён трасс — как раньше');
});

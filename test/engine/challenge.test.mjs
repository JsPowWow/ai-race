// Вызов другу ссылкой (#12): машина, трасса и машины на дороге — в адресе страницы, без сервера.
// Шов — packChallenge / unpackChallenge: что ушло в ссылку, то и приехало; чужой код в ссылку не попадает.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { packChallenge, unpackChallenge } from '../../engine/course/challenge.ts';

const bots = JSON.parse(readFileSync(new URL('../../tools/bots.json', import.meta.url), 'utf8'));
const granny = bots.find((b) => b.name === 'Бабушка');

test('ссылка привозит ту же машину, трассу и машины на дороге', async () => {
  const link = await packChallenge({ car: granny, seed: 'обгони меня', traffic: 'all' });
  const got = await unpackChallenge(link);
  assert.equal(got.seed, 'обгони меня');
  assert.equal(got.traffic, 'all');
  assert.equal(got.car.name, 'Бабушка');
  // веса — с 5 знаками после запятой, как их хранит сайт
  const flat = (brain) => brain.layers.flatMap((l) => [...l.weights.flat(), ...l.biases]);
  const sent = flat(granny.brain), came = flat(got.car.brain);
  assert.equal(came.length, sent.length);
  assert.ok(came.every((w, i) => Math.abs(w - sent[i]) <= 5e-6), 'веса те же до 5 знаков');
});

test('свой вариант мозга в ссылку не кладём', async () => {
  const mine = { ...granny, think: 'mine', thinkSource: 'export const thinkVariants = {}' };
  await assert.rejects(packChallenge({ car: mine, seed: 'х', traffic: 'all' }), /в ссылку не кладём/);
});

test('ссылку со своим кодом, собранную руками, не открываем — чужой код только файлом и после «Разрешить»', async () => {
  const json = JSON.stringify({ v: 1, car: { ...granny, think: 'mine', thinkSource: 'fetch("x")' }, seed: 'х', traffic: 'all' });
  const bytes = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  const link = Buffer.from(bytes).toString('base64url');
  await assert.rejects(unpackChallenge(link), /свой код/);
});

test('обрезанная или выдуманная ссылка — понятная ошибка, а не падение', async () => {
  const link = await packChallenge({ car: granny, seed: 'х', traffic: 'all' });
  await assert.rejects(unpackChallenge(link.slice(0, 200)), /скопируй её целиком/);
  await assert.rejects(unpackChallenge('<script>'), /скопируй её целиком/);
});

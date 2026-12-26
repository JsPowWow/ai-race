// Каждый класс из TSX и разметки — с правилом в app/styles: опечатка или выдуманный класс (`visually-hidden` вместо `sr-only`)
// иначе молча ничего не делает. Готовые классы — docs/agents/ui-reference.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Классы-крючки: стиля у них нет, их ищут код или тесты по селектору */
const HOOKS = {
  'intro-brain': 'app/tabs/intro.tsx ищет кнопки табло',
  'leader-brain': 'app/tabs/train-leader.ts — живое табло «Мозг лидера»',
  'profile-brain': 'app/tabs/profile.tsx — живое табло в «Профиле»',
  build: 'test/site.test.mjs ищет легенду бюджета сборки',
};

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'generated' ? [] : files(path);
  return [path];
});

test('у каждого класса из TSX и разметки есть правило в CSS (или он крючок из списка)', () => {
  const all = files('app');
  const css = all.filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n');
  const missing = [];
  for (const file of all.filter((f) => /\.(tsx|html)$/.test(f))) {
    for (const [, list] of readFileSync(file, 'utf8').matchAll(/class(?:Name)?="([^"]+)"/g)) {
      for (const name of list.split(/\s+/).filter(Boolean)) {
        const styled = new RegExp(`\\.${name.replaceAll('-', '\\-')}(?![\\w-])`).test(css);
        if (!styled && !(name in HOOKS)) missing.push(`${name} (${file})`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

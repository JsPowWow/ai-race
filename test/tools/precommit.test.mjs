// Страховка перед коммитом: сайт раздаётся из репозитория как есть, поэтому сборка должна ехать в том же коммите.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProblems } from '../../tools/precommit.mjs';

test('правка интерфейса без сборки в коммите — проблема', () => {
  const problems = buildProblems({ staged: ['app/components/badges.tsx'], unstaged: [] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /npm run build/);
});

test('сборка собрана, но не вся добавлена — проблема с именем файла', () => {
  const problems = buildProblems({
    staged: ['app/styles/profile.css', 'app/generated/app.js', 'app/generated/app.css', 'index.html'],
    unstaged: ['dist/ai-race.html'],
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /dist\/ai-race\.html/);
});

test('исходники и сборка вместе — всё хорошо', () => {
  const staged = ['engine/world/car.ts', 'app/generated/app.js', 'app/generated/app.js.map', 'index.html', 'dist/ai-race.html'];
  assert.deepEqual(buildProblems({ staged, unstaged: ['README.md'] }), []);
});

test('тесты, документы и инструменты сборку не трогают', () => {
  const staged = ['test/app/badges.test.mjs', 'docs/adr/0003.md', 'tools/price-check.mjs', 'README.md'];
  assert.deepEqual(buildProblems({ staged, unstaged: [] }), []);
});

test('ботов и открытый ключ финала сборка тоже везёт', () => {
  assert.equal(buildProblems({ staged: ['tools/bots.json'], unstaged: [] }).length, 1);
  assert.equal(buildProblems({ staged: ['course-key.json'], unstaged: [] }).length, 1);
});

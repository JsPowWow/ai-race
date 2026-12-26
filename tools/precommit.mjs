// Страховка перед коммитом (git-хук .githooks/pre-commit, ставится сам при npm install).
// GitHub Pages раздаёт репозиторий как есть: правка исходников без свежей сборки в том же коммите — сломанный сайт.
// Проверка мгновенная и сборку не запускает; полная проверка перед push — npm run check.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** Что собирает npm run build: сайт грузит только это */
const BUILT = ['index.html', 'app/generated/', 'dist/'];
/** Откуда сборка берётся (tools/build.mjs): правка здесь меняет собранное */
const SOURCES = ['app/', 'engine/', 'student/', 'course-key.json', 'tools/bots.json'];

const under = (path, roots) => roots.some((root) => (root.endsWith('/') ? path.startsWith(root) : path === root));
const isBuilt = (path) => under(path, BUILT);
const isSource = (path) => under(path, SOURCES) && !isBuilt(path);

/**
 * Что не так с коммитом.
 * @param {{ staged: string[], unstaged: string[] }} files пути в коммите и изменённые, но не добавленные (вместе с новыми)
 * @returns {string[]} понятные человеку замечания, пусто — можно коммитить
 */
export function buildProblems({ staged, unstaged }) {
  const problems = [];
  const left = unstaged.filter(isBuilt);
  if (left.length) problems.push(`сборка изменилась, но не добавлена в коммит: ${left.join(', ')} — git add их`);
  else if (staged.some(isSource) && !staged.some(isBuilt)) problems.push('в коммите исходники сайта, а сборки нет — npm run build и git add собранное');
  return problems;
}

/** Пути из git: в коммите и всё остальное изменённое */
function gitFiles() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
  return {
    staged: git('diff', '--cached', '--name-only'),
    unstaged: [...git('diff', '--name-only'), ...git('ls-files', '--others', '--exclude-standard')],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = buildProblems(gitFiles());
  for (const p of problems) console.error(`✖ ${p}`);
  if (problems.length) {
    console.error('Коммит остановлен. Обойти (если точно знаешь, что делаешь): git commit --no-verify');
    process.exit(1);
  }
}

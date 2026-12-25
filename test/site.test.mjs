// Сайт в настоящем браузере: каждая вкладка открывается без ошибок и без горизонтальной прокрутки —
// на десктопе и на телефоне. Нужен собранный сайт (npm run build) и Chromium для Playwright
// (локально — один раз: npx playwright install chromium).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { extname, join, normalize } from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.map': 'application/json' };
const TABS = ['intro', 'profile', 'teach', 'train', 'code', 'exam', 'race', 'final'];
const SCREENS = [
  { name: 'десктоп 1440', viewport: { width: 1440, height: 900 } },
  { name: 'телефон 390', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];

/** Простой статический сервер — как GitHub Pages, только локально */
const server = createServer(async (req, res) => {
  const url = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = url.endsWith('/') ? `${url}index.html` : url;
  try {
    const body = await readFile(join(ROOT, file));
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

let browser;
let base;
before(async () => {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server.close();
});

/** Открыть страницу и собрать всё плохое: ошибки скрипта, ошибки в консоли, 404 */
async function openPage(screen) {
  const context = await browser.newContext(screen);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`ошибка: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`консоль: ${m.text()}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()}: ${r.url()}`));
  return { page, problems, close: () => context.close() };
}

for (const screen of SCREENS) {
  test(`${screen.name}: все вкладки открываются чисто`, async () => {
    const { page, problems, close } = await openPage(screen);
    for (const tab of TABS) {
      await page.goto(`${base}#${tab}`);
      await page.waitForFunction((id) => document.body.dataset.tab === id, tab);
      await page.waitForTimeout(300); // пара кадров отрисовки
      const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
      assert.ok(scroll <= width, `${tab}: горизонтальная прокрутка (${scroll} > ${width})`);
      // карточка урока целиком на экране: у «Финала» пять кружков шагов — «Свернуть» уезжала за край
      const out = await page.evaluate(() => [...document.querySelectorAll('.lesson-card *')]
        .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1; })
        .map((e) => e.className || e.tagName));
      assert.deepEqual(out, [], `${tab}: карточка урока вылезает за край экрана`);
    }
    await close();
    assert.deepEqual(problems, []);
  });
}

for (const screen of SCREENS) {
  test(`${screen.name}: «Я учу» в виде из машины — без ошибок и горизонтальной прокрутки`, async () => {
    const { page, problems, close } = await openPage(screen);
    await page.goto(`${base}#teach`);
    await page.waitForFunction(() => document.body.dataset.tab === 'teach');
    if (!screen.hasTouch) assert.ok(await page.isHidden('#stick') && await page.isHidden('.pad .gas') && await page.isVisible('.keys-hint'), 'с мышью — подсказка клавиш: кнопки пульта не закрывают трассу');
    await page.click('#dView');
    assert.equal(await page.getAttribute('#dView', 'aria-pressed'), 'true');
    await page.waitForFunction(() => document.querySelector('#stage').getAttribute('aria-label') === 'Трасса, вид из машины');
    assert.ok(await page.isVisible('#dSound'), 'в виде из машины рядом — выключатель звука');
    await page.click('#dSound'); // звук мотора: Web Audio без ошибок
    assert.equal(await page.getAttribute('#dSound', 'aria-pressed'), 'true');
    await page.keyboard.down('ArrowUp'); // поехали: камера едет за машиной
    await page.waitForTimeout(800);
    await page.keyboard.up('ArrowUp');
    const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
    assert.ok(scroll <= width, `горизонтальная прокрутка (${scroll} > ${width})`);
    await page.keyboard.press('KeyV'); // V — снова вид сверху
    await page.waitForFunction(() => document.querySelector('#stage').getAttribute('aria-label') === 'Трасса');
    assert.equal(await page.getAttribute('#dView', 'aria-pressed'), 'false');
    assert.ok(await page.isVisible('#dSound'), 'сверху звук тоже есть — выключатель остаётся');
    assert.equal(await page.getAttribute('#dSound', 'aria-pressed'), 'true', 'и звук не выключился сам');
    await close();
    assert.deepEqual(problems, []);
  });
}

for (const screen of SCREENS) {
  test(`${screen.name}: «Гонка» из машины — камера за участником, соперники рядом, без ошибок`, async () => {
    const { page, problems, close } = await openPage(screen);
    await page.goto(`${base}#race`);
    await page.waitForFunction(() => document.body.dataset.tab === 'race');
    assert.ok(await page.isHidden('#dView'), 'кнопка «Я учу» на гонке не видна — у гонки своя');
    await page.click('#rView');
    assert.equal(await page.getAttribute('#rView', 'aria-pressed'), 'true');
    await page.waitForFunction(() => document.querySelector('#stage').getAttribute('aria-label') === 'Трасса, вид из машины');
    await page.click('#rSound'); // звук мотора и на гонке: Web Audio без ошибок
    assert.equal(await page.getAttribute('#rSound', 'aria-pressed'), 'true');
    await page.click('#rStart');
    await page.waitForFunction(() => /место/.test(document.querySelector('#hud').textContent), null, { timeout: 5000 });
    const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
    assert.ok(scroll <= width, `горизонтальная прокрутка (${scroll} > ${width})`);
    await page.keyboard.press('KeyV'); // V и на гонке — снова вся трасса сверху
    await page.waitForFunction(() => document.querySelector('#stage').getAttribute('aria-label') === 'Трасса');
    await close();
    assert.deepEqual(problems, []);
  });
}

test('«Гонка»: сам за рулём — подсказка клавиш, время настоящее даже на ×8, R — новый старт', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#race`);
  await page.waitForFunction(() => document.body.dataset.tab === 'race');
  assert.ok(await page.isHidden('.keys-hint'), 'без тебя в гонке подсказки клавиш нет');
  await page.click('#rDriveNow');
  assert.ok(await page.isVisible('.keys-hint'), 'ты за рулём — подсказка клавиш на трассе');
  await page.click('#raceToolbar .seg button:last-child'); // ×8
  await page.click('#rStart');
  const hudTime = () => page.evaluate(() => Number((/время\s*([\d,]+)/.exec(document.querySelector('#hud').textContent)?.[1] ?? '0').replace(',', '.')));
  await page.waitForFunction(() => /ты за рулём/.test(document.querySelector('#hud').textContent) && /время\s*0,[1-9]|время\s*[1-9]/.test(document.querySelector('#hud').textContent), null, { timeout: 8000 });
  await page.keyboard.down('ArrowUp');
  const t1 = await hudTime();
  await page.waitForTimeout(1000);
  const t2 = await hudTime();
  await page.keyboard.up('ArrowUp');
  assert.ok(t2 - t1 > 0.3 && t2 - t1 < 2.5, `пока ты едешь, гонка идёт в настоящем времени, а не ×8 (${t1} → ${t2})`);
  await page.keyboard.press('KeyR');
  await page.waitForFunction((was) => Number((/время\s*([\d,]+)/.exec(document.querySelector('#hud').textContent)?.[1] ?? '0').replace(',', '.')) < was, t2);
  await close();
  assert.deepEqual(problems, []);
});

test('телефон: вместо кнопок — джойстик; сверху палец по ходу машины — газ, машина едет, отпустил — всё отжато', async () => {
  const { page, problems, close } = await openPage(SCREENS[1]);
  await page.goto(`${base}#teach`);
  await page.waitForFunction(() => document.body.dataset.tab === 'teach');
  assert.ok(await page.isVisible('#stick') && await page.isHidden('.pad .gas'), 'под пальцем — джойстик, кнопок нет');
  await page.locator('#stick').scrollIntoViewIfNeeded(); // карточка урока сверху бывает высокой — джойстик ниже первого экрана
  const box = await page.locator('#stick').boundingBox();
  const x = box.x + box.width * 0.3, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // сверху стик ведёт машину туда, куда показывает палец; засечка газа повёрнута по ходу машины
  const ahead = await page.evaluate(() => (parseFloat(getComputedStyle(document.querySelector('#stickBase svg')).rotate) || 0) * Math.PI / 180 - Math.PI / 2);
  await page.mouse.move(x + Math.cos(ahead) * 40, y + Math.sin(ahead) * 40, { steps: 4 });
  assert.equal(await page.getAttribute('#stickBase', 'class'), 'stick-base is-gas', 'по ходу — только газ, руль прямо');
  // на телефоне табло в одну строку, без скорости: машина поехала — пошло время (до газа оно стоит на нуле)
  await page.waitForFunction(() => /время [1-9]|время 0,[1-9]/.test(document.querySelector('#hud').textContent), null, { timeout: 3000 });
  await page.mouse.up();
  assert.equal(await page.getAttribute('#stickBase', 'class'), 'stick-base');
  await close();
  assert.deepEqual(problems, []);
});

test('«Я учу»: машина ждёт на старте, пока не нажмёшь газ, — не глохнет', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#teach`);
  await page.waitForFunction(() => document.body.dataset.tab === 'teach');
  await page.waitForTimeout(3600); // дольше, чем машина стоит до «заглох» (CAR.stallTicks = 3 с)
  const banner = await page.evaluate(() => { const b = document.querySelector('#banner'); return b && !b.hidden ? b.textContent : ''; });
  assert.doesNotMatch(banner, /Заглох/);
  await close();
  assert.deepEqual(problems, []);
});

test('«Я учу»: руль до упора на скорости — газ отпускается сам, табло это говорит (#29)', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#teach`);
  await page.waitForFunction(() => document.body.dataset.tab === 'teach');
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction(() => /скорость ([89]\d|1\d\d) км\/ч/.test(document.querySelector('#hud').textContent), null, { timeout: 3000 });
  await page.keyboard.down('ArrowLeft');
  await page.waitForFunction(() => /газ отпущен/.test(document.querySelector('#hud').textContent), null, { timeout: 2000 });
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('ArrowUp');
  await close();
  assert.deepEqual(problems, []);
});

test('«Я учу»: заезд с другими глазами виден, обучение честно говорит про «Плавный» и сажает мозг за руль', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}app/icon.svg`); // тот же сайт без приложения: кладём машину «как до гаража» — гараж её заберёт
  await page.evaluate(() => {
    const sample = (inputs) => String.fromCharCode(0x101) + String.fromCharCode(0x100 + 100).repeat(inputs); // газ, все входы 0
    const run = (id, inputs, count) => ({ id, at: '2026-09-01T10:00:00Z', trackName: 'Разминка', traffic: 'none', status: 'finished', progressPct: 100, ticks: count, inputs, packed: Array(count).fill(sample(inputs)), on: true });
    localStorage.setItem('ai-race:config', JSON.stringify({ sensors: { count: 5, spread: 90, length: 160 }, hidden: [6], think: 'step' }));
    // 5 сенсоров → 15 входов; второй заезд записан с 7 сенсорами (19 входов) — на нём учить нельзя
    localStorage.setItem('ai-race:runs', JSON.stringify([run('fits', 15, 250), run('other', 19, 40)]));
  });
  await page.goto(`${base}#teach`);
  await page.waitForFunction(() => document.body.dataset.tab === 'teach' && document.querySelectorAll('#runsList li').length === 2);
  const other = page.locator('#runsList li', { hasText: '40 прим.' });
  assert.match(await other.textContent(), /7 сенсорами.*сейчас их 5.*не учим/);
  assert.ok(await other.locator('input').isDisabled(), 'галочку у чужого заезда не поставить');
  assert.ok(!(await other.locator('input').isChecked()), 'и она не стоит: на нём не учим');
  assert.match(await page.textContent('#runsOthers'), /1 заезд записан с другими глазами/);
  assert.match(await page.textContent('#teachStatus'), /^1 заезд, 250 примеров/);
  assert.match(await page.textContent('#teachThink'), /с «Ступенька» на «Плавный»/, 'заранее говорим, что вариант мозга сменится');
  assert.match(await page.textContent('#lesson .goal-meter'), /Мозга пока нет/, 'цель урока: видно, далеко ли до неё');
  assert.equal(await page.locator('#dTeach').count(), 0, 'на широком экране «Учить» и так рядом с трассой — короткой под трассой нет');

  await page.click('#teachGo');
  await page.waitForFunction(() => document.querySelector('[aria-label="Кто рулит"] [data-value="brain"]').getAttribute('aria-pressed') === 'true', null, { timeout: 10000 });
  assert.match(await page.textContent('#banner'), /думает теперь «Плавный»/);
  assert.ok(await page.isHidden('#teachThink'), 'мозг уже плавный — предупреждать не о чем');
  assert.match(await page.textContent('#lrSummary'), /^Эпоха 20 · ошибка/);
  assert.match(await page.textContent('#champChip'), /выучен на твоих заездах \(1\)/);
  // мозг появился — индикатор цели меряет его на «Разминке» той же меркой, что табло «Рост мозга»
  assert.match(await page.textContent('#lesson .goal-meter'), /Цель достигнута|проезжает \d+% этой трассы/);
  assert.match(await page.textContent('#teachDuel'), /^«Разминка» — ты: 0,7 с · мозг: /, 'твоё лучшее время рядом с временем мозга');
  // едет мозг — рядом призраком твой лучший заезд (#10); на табло — на сколько он впереди или сзади
  await page.waitForFunction(() => /ты (впереди на|сзади на|рядом)/.test(document.querySelector('#hud').textContent), null, { timeout: 5000 });

  // «Мозг под микроскопом» — то же табло, что у «Мозга лидера»: щёлкаем, пока не попадём в нейрон, и правим его порог руками
  await page.click('summary:has-text("Мозг под микроскопом")'); // свёрнут, пока не раскроют
  await page.locator('#netCanvas').scrollIntoViewIfNeeded();
  const box = await page.locator('#netCanvas').boundingBox();
  for (let x = box.width - 30; x > 0 && await page.isHidden('#wRow'); x -= 10) {
    for (let y = 20; y < box.height && await page.isHidden('#wRow'); y += 12) await page.mouse.click(box.x + x, box.y + y);
  }
  assert.match(await page.textContent('#wName'), /от чего зависит/);
  assert.match(await page.textContent('#wExplain'), /срабатывает, когда сумма больше порога/, 'нейрон объяснён словами');
  assert.ok(await page.locator('#wRow input[type=range]').count() >= 2, 'самые сильные входы и порог — ползунками');
  await page.fill('#wBias', '-0.5');
  assert.equal(await page.textContent('#wBiasOut'), '-0.50');
  assert.match(await page.textContent('#wExplain'), /ниже нуля/);
  assert.match(await page.textContent('#netNote'), /поправлен руками/);
  assert.match(await page.textContent('.library .history summary'), /История · 1/, 'обученный мозг до правки — в «Истории»');

  // #24: первый мозг сразу твой — на табло «Рост мозга» он первой строкой и взят; строка «Твой мозг» — с силой
  const rows = page.locator('#teachTries .timing-row[data-mark]');
  assert.equal(await rows.count(), 1);
  assert.deepEqual(await rows.first().evaluate((el) => [el.dataset.mark, el.dataset.taken]), ['first', 'true']);
  assert.match(await page.textContent('#teachTries .timing-yours'), /Твой мозг.*\d/);
  // учим ещё раз: мозг уже есть — выученное только вариант, мозг меняется по «Взять»
  assert.ok(await page.isChecked('#teachAutoTake'), '«Брать лучшее само» включено по умолчанию');
  await page.click('#teachAutoTake'); // снимаем — проверяем, как решаешь сам
  await page.click('#teachGo');
  await page.waitForFunction(() => document.querySelectorAll('#teachTries .timing-row[data-mark]').length === 2, null, { timeout: 10000 });
  assert.match(await page.textContent('#champChip'), /поправлен руками/, 'сам вариант мозг не меняет');
  if (!(await page.isVisible('#teachTries .offer'))) {
    const newest = rows.first(); // новые сверху
    assert.match(await newest.textContent(), /учёба на 1 заезде/);
    assert.match(await newest.getAttribute('data-mark'), /worse|same/);
  }
  else {
    await page.click('#teachTries .offer button:has-text("Взять")');
    assert.match(await page.textContent('#champChip'), /доучен на твоих заездах/, '«Взять» — и вариант стал твоим мозгом');
    assert.ok(await page.isHidden('#teachTries .offer'));
  }
  await close();
  assert.deepEqual(problems, []);
});


test('«Я учу» на телефоне: «Мои заезды» далеко внизу — «Учить на заездах» прямо под трассой', async () => {
  const { page, problems, close } = await openPage(SCREENS[1]);
  await page.goto(`${base}app/icon.svg`);
  await page.evaluate(() => {
    const sample = (inputs) => String.fromCharCode(0x101) + String.fromCharCode(0x100 + 100).repeat(inputs);
    const run = { id: 'r1', at: '2026-09-01T10:00:00Z', trackName: 'Разминка', traffic: 'none', status: 'finished', progressPct: 100, ticks: 250, inputs: 15, packed: Array(250).fill(sample(15)), on: true };
    localStorage.setItem('ai-race:config', JSON.stringify({ sensors: { count: 5, spread: 90, length: 160 }, hidden: [6], think: 'smooth' }));
    localStorage.setItem('ai-race:runs', JSON.stringify([run]));
  });
  await page.goto(`${base}#teach`);
  await page.waitForSelector('#teachToolbar #dTeach');
  assert.equal(await page.textContent('#dTeach'), 'Учить на заездах');
  await page.tap('#dTeach');
  await page.waitForFunction(() => document.querySelector('[aria-label="Кто рулит"] [data-value="brain"]').getAttribute('aria-pressed') === 'true', null, { timeout: 10000 });
  await close();
  assert.deepEqual(problems, []);
});
test('«Учится само»: рой приносит варианты, твой мозг едет рядом и меняется только по «Взять»', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#train`);
  await page.waitForFunction(() => document.body.dataset.tab === 'train');
  assert.match(await page.textContent('#trainTries .timing-empty'), /Нажми «Старт»/);
  await page.click('#trainAutoTake'); // по умолчанию лучшее берётся само — снимаем, проверяем «Взять»
  await page.click('.toolbar[data-for="train"] button:has-text("Турбо")');
  await page.click('#tToggle');
  await page.waitForFunction(() => document.querySelectorAll('#trainTries .timing-row[data-mark]').length >= 2, null, { timeout: 30000 });
  await page.click('#tToggle');
  const rows = page.locator('#trainTries .timing-row[data-mark]');
  // мозга не было — первый вариант роя сразу твой (самая нижняя строка: новые сверху), дальше — только сравнение
  assert.deepEqual(await rows.last().evaluate((el) => [el.dataset.mark, el.dataset.taken]), ['first', 'true']);
  assert.equal(await page.locator('#trainTries .timing-row[data-taken="true"]').count(), 1, 'без «Взять» больше ничего не взято');
  assert.match(await page.textContent('#champChip'), /рой, поколение 1(?!\d)/);
  await page.waitForFunction(() => document.querySelectorAll('#trainFlaps .flap-row.you').length === 1, null, { timeout: 5000 }); // твой мозг едет рядом с роем
  // закрыл вкладку и открыл снова — ни лента попыток, ни карточка «Взять» не пропали: рой их долго искал
  const before = { rows: await rows.count(), offer: await page.isVisible('#trainTries .offer') };
  await page.waitForTimeout(1500); // гараж пишет мозг на диск чуть позже, табло — когда рой утихнет
  const again = await page.context().newPage();
  again.on('pageerror', (e) => problems.push(`ошибка: ${e.message}`));
  await page.close(); // уходя, страница дописывает табло
  await again.goto(`${base}#train`);
  await again.waitForFunction(() => document.body.dataset.tab === 'train');
  await again.waitForFunction((n) => document.querySelectorAll('#trainTries .timing-row[data-mark]').length === n, before.rows, { timeout: 5000 });
  assert.equal(await again.isVisible('#trainTries .offer'), before.offer, 'карточка «Взять» в новой вкладке — как была');
  if (await again.isVisible('#trainTries .offer')) {
    await again.click('#trainTries .offer button:has-text("Взять")');
    assert.doesNotMatch(await again.textContent('#champChip'), /рой, поколение 1(?!\d)/, 'взяли — мозг сменился');
  }
  await close();
  assert.deepEqual(problems, []);
});

test('«Учится само»: рой идёт, панель и кнопки следят за ним', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#train`);
  await page.waitForFunction(() => document.body.dataset.tab === 'train');
  assert.equal(await page.textContent('#tToggle'), 'Старт');
  assert.ok(await page.isHidden('#tEndGen'), 'пока роя нет, заканчивать нечего — кнопки и не видно');
  // урок 3: дети — из mutate.js и crossover.js игрока; рой с ними идёт без ошибок. Это — в свёрнутой «Тонкой настройке»
  assert.ok(await page.isHidden('#tMutation'), '«Как меняем детей» спрятано в «Тонкую настройку»');
  await page.click('#tFine summary');
  await page.selectOption('#tMutation', 'own');
  assert.match(await page.textContent('#tMutationHint'), /mutate\(\) и crossover\(\)/);
  await page.click('.toolbar[data-for="train"] button:has-text("Турбо")');
  assert.equal(await page.getAttribute('.toolbar[data-for="train"] button:has-text("Турбо")', 'aria-pressed'), 'true');
  await page.click('#tToggle');
  assert.equal(await page.textContent('#tToggle'), 'Пауза');
  await page.waitForFunction(() => document.querySelector('#stFin').textContent !== '—', null, { timeout: 20000 });
  await page.click('#tToggle');
  assert.equal(await page.textContent('#tToggle'), 'Продолжить');
  assert.match(await page.textContent('#swarmSay'), /Пауза/);
  assert.match(await page.textContent('#stFin'), /^\d+ из 100$/);

  // рекорд роя можно взять: он идёт на контрольный заезд (рекорды — в свёрнутом «Соперники и рекорды»)
  await page.click('#tMore summary');
  await page.click('#hall button:has-text("Взять")');
  assert.match(await page.textContent('#banner'), /Рекорд поколения \d+/);

  // трасса по seed: появляется поле для seed
  assert.ok(await page.isHidden('#tSeedRow'));
  await page.selectOption('#tTrack', 'seed');
  assert.ok(await page.isVisible('#tSeedRow'));

  // «Сбросить мозг» — рой начинается заново
  await page.click('#trainPanel .library button:has-text("Сбросить мозг")');
  await page.click('#trainPanel .library button:has-text("Сбросить")');
  assert.equal(await page.textContent('#tToggle'), 'Старт');
  assert.equal(await page.textContent('#stFin'), '—');
  assert.match(await page.textContent('#hall'), /Здесь появятся рекорды/);
  await close();
  assert.deepEqual(problems, []);
});

test('«Учится само»: машина времени — лучшие разных поколений едут вместе и помнятся после перезагрузки', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#train`);
  await page.waitForFunction(() => document.body.dataset.tab === 'train');
  assert.ok(await page.isVisible('#tMomentsEmpty'), 'пока роя не было, снимков нет');
  assert.ok(await page.isDisabled('#tTimeMachine'));
  await page.click('.toolbar[data-for="train"] button:has-text("Турбо")');
  await page.click('#tToggle');
  // поколение 1 — веха, и лучший роя «сейчас» — второй снимок
  await page.waitForFunction(() => document.querySelectorAll('#timeMachine .moments li').length >= 2, null, { timeout: 30000 });
  await page.click('#tToggle');
  assert.equal(await page.textContent('#timeMachine .moments li:first-child'), '1');
  await page.click('#tTimeMachine');
  assert.equal(await page.textContent('#tTimeMachine'), 'Вернуться к рою');
  await page.waitForFunction(() => /Машина времени/.test(document.querySelector('#trainFlaps').textContent), null, { timeout: 5000 });
  await page.waitForFunction(() => /машина времени/.test(document.querySelector('#hud').textContent), null, { timeout: 5000 });
  await page.click('#tTimeMachine');
  assert.equal(await page.textContent('#tTimeMachine'), 'Показать заезд');
  // снимки живут в машине гаража: после перезагрузки поколение 1 на месте
  await page.waitForTimeout(1500); // гараж пишет машину не сразу
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.tab === 'train');
  await page.waitForFunction(() => document.querySelector('#timeMachine .moments li')?.textContent === '1', null, { timeout: 10000 });
  await close();
  assert.deepEqual(problems, []);
});

test('финал не грузится, пока его не открыли', async () => {
  const { page, close } = await openPage(SCREENS[0]);
  const loaded = [];
  page.on('request', (r) => loaded.push(r.url()));
  await page.goto(`${base}#teach`);
  await page.waitForFunction(() => document.body.dataset.tab === 'teach');
  assert.ok(!loaded.some((url) => url.includes('/chunks/final-')), 'код финала скачался заранее');
  await close();
});

test('переключатель темы: авто → светлая → тёмная, выбор помнится после перезагрузки и доходит до другой вкладки', async () => {
  const { page, problems, close } = await openPage({ ...SCREENS[0], colorScheme: 'dark' });
  await page.goto(`${base}#intro`);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme ?? 'system');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await theme(), 'system');
  const dark = await background();

  await page.click('#themeToggle');
  assert.equal(await theme(), 'light');
  assert.notEqual(await background(), dark, 'светлая тема меняет фон');

  await page.reload();
  assert.equal(await theme(), 'light', 'после перезагрузки — та же тема');

  // вторая вкладка того же браузера: сменили тему здесь — сменилась и там (событие storage)
  const other = await page.context().newPage();
  await other.goto(`${base}#intro`);
  await page.click('#themeToggle');
  assert.equal(await theme(), 'dark');
  await other.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.click('#themeToggle');
  assert.equal(await theme(), 'system');
  await close();
  assert.deepEqual(problems, []);
});

/** Машины гаража прямо из папки сайта (OPFS): [{ name, generation, versions, runs }] */
const garageFiles = (page) => page.evaluate(async () => {
  const cars = await (await navigator.storage.getDirectory()).getDirectoryHandle('cars');
  const list = [];
  for await (const [, dir] of cars.entries()) {
    const read = async (name) => JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text());
    const car = await read('car.json');
    list.push({ name: car.profile.name, generation: car.generation, versions: (await read('history.json')).length, runs: (await read('runs.json')).length });
  }
  return list;
});

test('гараж: машина из старого localStorage переезжает в папку сайта и помнится после перезагрузки', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}app/icon.svg`); // тот же сайт, но без приложения: кладём «старые» данные, как до гаража
  await page.evaluate(() => {
    localStorage.setItem('ai-race:profile', JSON.stringify({ name: 'Молния', color: '#3ddc84', login: 'octocat' }));
    localStorage.setItem('ai-race:generation', '7');
    // заезд, записанный до гаража (для другой формы сети — чтобы вкладка его не распаковывала)
    localStorage.setItem('ai-race:runs', JSON.stringify([{ id: 'r1', at: '2026-09-01T10:00:00Z', trackName: 'Разминка', traffic: 'none', status: 'finished', progressPct: 100, ticks: 900, inputs: 99, packed: ['x'], on: true }]));
  });
  await page.goto(`${base}#profile`);
  await page.waitForFunction(() => document.body.dataset.tab === 'profile');
  assert.equal(await page.inputValue('#pName'), 'Молния');
  assert.deepEqual(await garageFiles(page), [{ name: 'Молния', generation: 7, versions: 0, runs: 1 }], 'и «Мои заезды» — в папке машины');
  const leftovers = await page.evaluate(() => ['profile', 'generation', 'runs'].filter((key) => localStorage.getItem(`ai-race:${key}`) !== null));
  assert.deepEqual(leftovers, [], 'старые ключи убраны из localStorage — место свободно');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ai-race:login'))), 'octocat', 'логин остался общим');

  await page.fill('#pName', 'Молния-2');
  // перезагружаем сразу, не дожидаясь записи: гараж не должен терять последнюю правку
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.tab === 'profile');
  assert.equal(await page.inputValue('#pName'), 'Молния-2');
  assert.deepEqual((await garageFiles(page)).map((c) => c.name), ['Молния-2'], 'и в файле машины — тоже');

  // заезды — у каждой машины свои: у новой их нет, вернулись в старую — снова на месте
  const runsOnTeach = async () => {
    await page.click('[data-tab="teach"]');
    await page.waitForFunction(() => document.body.dataset.tab === 'teach');
    return page.$$eval('#runsList li:not(.empty)', (list) => list.length);
  };
  assert.equal(await runsOnTeach(), 1);
  await page.click('[data-tab="profile"]');
  await page.click('#gShelf [data-new]');
  await page.waitForFunction(() => document.querySelectorAll('#gShelf [data-car]').length === 2);
  assert.equal(await runsOnTeach(), 0, 'у новой машины заездов нет');
  await page.click('[data-tab="profile"]');
  await page.click('#gShelf [data-car]:not([aria-pressed="true"])');
  await page.waitForFunction(() => document.querySelector('#pName').value === 'Молния-2');
  assert.equal(await runsOnTeach(), 1, 'вернулись в старую — заезд на месте');
  await close();
  assert.deepEqual(problems, []);
});

test('гараж: новая машина, пересесть обратно, черновик спрашивает, удалить', async () => {
  const { page, problems, close } = await openPage(SCREENS[1]);
  await page.goto(`${base}#profile`);
  await page.waitForSelector('#gShelf [data-car]');
  await page.fill('#pName', 'Первая');
  const tiles = () => page.$$eval('#gShelf [data-car]', (list) => list.map((b) => `${b.querySelector('b').textContent}${b.getAttribute('aria-pressed') === 'true' ? ' *' : ''}`));

  await page.click('#gShelf [data-new]');
  await page.waitForFunction(() => document.querySelectorAll('#gShelf [data-car]').length === 2);
  assert.deepEqual(await tiles(), ['Первая', 'Молния *'], 'новая машина — пустая, и мы сразу в ней');
  assert.equal(await page.inputValue('#pName'), 'Молния');

  // черновик сборки: перед тем как пересесть, плитка спрашивает, что с ним делать
  await page.click('#addLayer');
  await page.click('#gShelf [data-car]:not([aria-pressed="true"])');
  await page.waitForSelector('#gShelf .g-ask');
  await page.click('#gShelf [data-ask="stay"]');
  assert.equal(await page.isVisible('#draftBar'), true, '«Остаться» — черновик на месте');
  await page.click('#gShelf [data-car]:not([aria-pressed="true"])');
  await page.click('#gShelf [data-ask="drop"]');
  await page.waitForFunction(() => document.querySelector('#pName').value === 'Первая');
  assert.deepEqual(await tiles(), ['Первая *', 'Молния']);
  assert.equal(await page.isVisible('#draftBar'), false);

  await page.click('#gDelete');
  await page.click('#gConfirm [data-ask="yes"]');
  await page.waitForFunction(() => document.querySelectorAll('#gShelf [data-car]').length === 1);
  assert.deepEqual(await tiles(), ['Молния *'], 'удалили выбранную — пересели в соседнюю');
  assert.equal(await page.isDisabled('#gDelete'), true, 'последнюю машину удалить нельзя');
  assert.deepEqual(await garageFiles(page), [{ name: 'Молния', generation: 0, versions: 0, runs: 0 }], 'у новой машины заездов нет');
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
  assert.ok(scroll <= width, 'без горизонтальной прокрутки');
  await close();
  assert.deepEqual(problems, []);
});

test('гараж: копия в папке на диске — машины приезжают из папки, правки пишутся туда', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  // Настоящий выбор папки в тесте не нажать — вместо папки на диске даём папку «disk» внутри OPFS
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('disk', { create: true });
  });
  await page.goto(`${base}#profile`);
  await page.click('#gStore summary'); // где лежат машины — свёрнуто
  await page.waitForSelector('#gDisk [data-disk="choose"]');
  // в папке уже лежит машина — например, с другого компьютера
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const [[, mine]] = await Array.fromAsync((await root.getDirectoryHandle('cars')).entries());
    const car = JSON.parse(await (await (await mine.getFileHandle('car.json')).getFile()).text());
    const folder = await (await (await root.getDirectoryHandle('disk', { create: true })).getDirectoryHandle('cars', { create: true })).getDirectoryHandle('old1', { create: true });
    const file = await (await folder.getFileHandle('car.json', { create: true })).createWritable();
    await file.write(JSON.stringify({ ...car, created: 1, profile: { ...car.profile, name: 'С диска' } }));
    await file.close();
  });
  const diskNames = () => page.evaluate(async () => {
    const cars = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('disk')).getDirectoryHandle('cars');
    const names = [];
    for await (const [, dir] of cars.entries()) names.push(JSON.parse(await (await (await dir.getFileHandle('car.json')).getFile()).text()).profile.name);
    return names.sort();
  });

  await page.click('#gDisk [data-disk="choose"]');
  await page.waitForFunction(() => document.querySelectorAll('#gShelf [data-car]').length === 2);
  assert.match(await page.textContent('#gShelf'), /С диска/, 'машина из папки приехала на полку');
  await page.fill('#pName', 'Моя');
  await page.waitForFunction(() => document.querySelector('#gDisk')?.textContent.includes('Копия'));
  await page.waitForTimeout(800); // запись через 300 мс после правки
  assert.deepEqual(await diskNames(), ['Моя', 'С диска'], 'в папке — все машины полки, с последней правкой');

  await page.reload();
  await page.click('#gStore summary');
  await page.waitForSelector('#gDisk [data-disk="stop"]');
  assert.match(await page.textContent('#gDisk'), /Копия — в папке/, 'после перезагрузки папка помнится');
  await page.click('#gDisk [data-disk="stop"]');
  await page.waitForSelector('#gDisk [data-disk="choose"]');
  await close();
  assert.deepEqual(problems, []);
});

test('табло мозга: наведи на нейрон — формула в столбик; масштаб — кнопками', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#intro`);
  const canvas = page.locator('#brainBoard');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  // скрытый слой — посередине табло: ведём указатель вниз по середине, пока не попадём в нейрон
  let shown = false;
  for (let y = 0.2; y < 0.8 && !shown; y += 0.02) {
    await page.mouse.move(box.x + box.width * 0.47, box.y + box.height * y);
    shown = await page.waitForFunction(() => !document.querySelector('#brainFormula').hidden, null, { timeout: 150 }).then(() => true, () => false);
  }
  assert.ok(shown, 'формула появилась');
  assert.match(await page.textContent('#brainFormula'), /^Нейрон \d+.*сумма .* − порог .*tanh\(2 × /s);
  await page.mouse.move(box.x + box.width / 2, box.y - 20); // увели указатель с табло — формула прячется
  await page.waitForFunction(() => document.querySelector('#brainFormula').hidden);

  const zoom = (z) => page.locator(`.brain-board:has(#brainBoard) [data-z="${z}"]`);
  assert.equal(await zoom('out').isDisabled(), true, 'отдалять дальше обычного некуда');
  assert.equal(await zoom('reset').isHidden(), true);
  await zoom('in').click();
  assert.equal(await zoom('out').isDisabled(), false);
  assert.equal(await zoom('reset').isVisible(), true, 'приблизили — есть «1:1»');
  for (let n = 0; n < 3; n++) await zoom('in').click(); // 1.5 → 2.25 → 3.4 → 4
  assert.equal(await zoom('in').isDisabled(), true, 'дальше предела не приблизить');
  await zoom('reset').click();
  assert.equal(await zoom('reset').isHidden(), true);
  assert.equal(await zoom('out').isDisabled(), true);
  await close();
  assert.deepEqual(problems, []);
});

// ── финал ──

const BOTS = JSON.parse(await readFile(join(ROOT, 'tools/bots.json'), 'utf8'));
/** Свой вариант мозга, который пытается испортить for…of всем, кто поедет после него в этом же Worker */
const SABOTEUR = `export const thinkVariants = { mine: { think(inputs, brain) {
  try { Object.getPrototypeOf([][Symbol.iterator]()).next = () => ({ done: true }); } catch { /* заморожено */ }
  return [1, 0, 0, 0];
} } };`;

test('финал: чужой код в Worker не портит заезды следующих участников', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#final`);
  await page.waitForFunction(() => document.body.dataset.tab === 'final');
  const results = await page.evaluate(async ({ bot, saboteur }) => {
    const { WORKER_SOURCE } = await import('./app/generated/race-worker.js');
    const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    const entry = (id, code = null) => ({ id, brain: bot.brain, sensors: bot.sensors, thinkId: bot.think, code });
    /** Прогнать задачи одну за другой в одном Worker */
    const run = (jobs) => new Promise((done, fail) => {
      const worker = new Worker(url);
      const out = [];
      // испорченный Worker может и зависнуть — тогда это тоже провал, а не вечное ожидание
      setTimeout(() => fail(new Error('Worker не ответил за 5 с')), 5000);
      worker.onerror = (e) => fail(new Error(e.message));
      worker.onmessage = ({ data }) => {
        out.push({ status: data.result.status, ticks: data.result.ticks, progress: data.result.progress });
        if (out.length === jobs.length) {
          worker.terminate();
          done(out);
        } else worker.postMessage(jobs[out.length]);
      };
      worker.postMessage(jobs[0]);
    });
    const seed = 'проверка · этап 1';
    const clean = await run([{ jobId: 0, seed, entry: entry('bot') }]);
    const after = await run([{ jobId: 0, seed, entry: entry('vandal', saboteur) }, { jobId: 1, seed, entry: entry('bot') }]);
    return { clean: clean[0], after: after[1] };
  }, { bot: BOTS[0], saboteur: SABOTEUR });
  assert.deepEqual(results.after, results.clean, 'бот едет так же, как в чистом Worker');
  await close();
  assert.deepEqual(problems, []);
});

/** Бот из сборки — как готовый обученный мозг: кладём его в «старый» localStorage, гараж заберёт его при старте */
async function withChampion(page) {
  const { BOTS } = await import(new URL('../app/generated/bots.js', import.meta.url));
  const [bot] = BOTS;
  await page.goto(`${base}app/icon.svg`);
  await page.evaluate((b) => {
    localStorage.setItem('ai-race:champion', JSON.stringify(b.brain));
    localStorage.setItem('ai-race:config', JSON.stringify({ sensors: b.sensors, hidden: [6], think: 'step' }));
    localStorage.setItem('ai-race:profile', JSON.stringify({ name: 'Молния', color: '#3ddc84' }));
  }, bot);
  return BOTS;
}

test('титульная — карта пути: у урока видно шаги и цель, «Поехали» ведёт туда, где остановился (#30)', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}app/icon.svg`);
  const { LESSONS_VERSION } = await import('../app/lessons.ts');
  await page.evaluate((v) => localStorage.setItem('ai-race:lessonDone', JSON.stringify({ v, teach: [0, 1, 2], train: [0] })), LESSONS_VERSION);
  await page.goto(`${base}#intro`);
  await page.waitForFunction(() => document.body.dataset.tab === 'intro');
  assert.match(await page.textContent('[data-status="teach"]'), /Шаги: 3 из 3/);
  assert.equal(await page.getAttribute('.intro-path li:has([data-status="teach"])', 'data-passed'), '');
  assert.match(await page.textContent('[data-status="train"]'), /Шаги: 1 из 3/);
  assert.equal(await page.textContent('[data-status="code"]'), '', 'не начатый урок — без строки');
  assert.equal(await page.getAttribute('#introPage [data-start]', 'data-go'), 'train');
  assert.match(await page.textContent('#introPage [data-start]'), /Продолжить: Учится само/);
  await close();
  assert.deepEqual(problems, []);
});

test('титульная — большой финал вживую: стая едет, табло-флапы с лидерами, пока раздел на экране (#30)', async () => {
  const { page, problems, close } = await openPage(SCREENS[1]);
  await page.goto(`${base}#intro`);
  await page.waitForFunction(() => document.body.dataset.tab === 'intro');
  assert.match(await page.textContent('#introFinalCount'), /^$|Едут 40/, 'пока раздел не виден — гонка стоит');
  await page.locator('.intro-final').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => /доехали|сош/.test(document.querySelector('#introFinalCount')?.textContent ?? '') && !/Едут 40 /.test(document.querySelector('#introFinalCount')?.textContent ?? ''), null, { timeout: 15000 });
  assert.equal(await page.locator('#introFlaps .flap-row:not(.flap-head)').count(), 6, 'шесть строк табло');
  assert.match(await page.textContent('#introFlaps .flap-row[data-rank="1"] .sr-only >> nth=1'), /^[a-z]+-[a-z]+$/, 'лидер подписан логином');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await close();
  assert.deepEqual(problems, []);
});

test('«Профиль»: шапка говорит, что это за страница; у глаз и мозга видно, сколько очков они съели (#30)', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#profile`);
  await page.waitForFunction(() => document.body.dataset.tab === 'profile');
  assert.match(await page.textContent('#lesson h1'), /Профиль/);
  const parts = async () => page.$$eval('.build .budget-legend b', (b) => b.map((x) => Number(x.textContent)));
  const [front, back, brain] = await parts();
  assert.equal(front + back + brain, Number(await page.textContent('#bSpent')), 'части в сумме — вся сборка');
  await page.locator('#sCount').fill(String(7));
  await page.locator('#sCount').dispatchEvent('input');
  assert.equal((await parts())[0], front + 12, 'два сенсора вперёд — +12 очков в своей части');
  assert.match(await page.textContent('.part-price[data-part="front"]'), new RegExp(`^${front + 12} очк`));
  await close();
  assert.deepEqual(problems, []);
});

test('«Экзамен»: чемпион едет по всем трассам, строку можно выбрать, логин GitHub выправляется по регистру', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.route('https://api.github.com/**', (r) => r.fulfill({ json: { login: 'octocat', name: 'The Octocat', avatar_url: 'https://avatars.githubusercontent.com/u/583231?v=4' } }));
  await page.route('https://avatars.githubusercontent.com/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>' }));
  await withChampion(page);
  await page.goto(`${base}#exam`);
  await page.waitForFunction(() => document.body.dataset.tab === 'exam');
  assert.match(await page.textContent('#examTable'), /4 знакомые и 3 незнакомые/);

  await page.click('#eRun');
  await page.waitForFunction(() => document.querySelectorAll('#examTable tbody tr:not(.empty)').length === 7);
  // цель урока 4: сколько незнакомых трасс мозг проехал
  assert.match(await page.textContent('#lesson .goal-meter'), /Незнакомых трасс \d из 3/);
  assert.notEqual((await page.textContent('#examVerdict')).trim(), '', 'есть вывод по экзамену');
  // вывод ведёт дальше: кнопка открывает вкладку, где это чинят (или гонку, если доехал везде)
  const next = await page.getAttribute('#examNext', 'data-open');
  assert.ok(['train', 'profile', 'race'].includes(next), `кнопка «куда дальше» ведёт на вкладку (${next})`);
  await page.click('#examTable tbody tr:nth-child(3)');
  assert.equal(await page.getAttribute('#examTable tbody tr:nth-child(3)', 'class'), 'sel', 'выбранная строка подсвечена');

  await page.fill('#pLogin', 'OctoCat');
  await page.waitForFunction(() => document.querySelector('#pLogin').value === 'octocat', null, { timeout: 5000 });
  assert.match(await page.textContent('#pLoginCheck'), /Это ты\? The Octocat @octocat/);
  assert.equal(await page.isDisabled('#pSeal'), false, 'логин есть, мозг есть — можно сдавать');
  await close();
  assert.deepEqual(problems, []);
});

test('«Гонка»: чужой код едет только после «Разрешить», гонка доезжает до номинаций', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  const BOTS = await withChampion(page);
  await page.goto(`${base}#race`);
  await page.waitForFunction(() => document.body.dataset.tab === 'race');
  const boardNames = () => page.$$eval('#rBoard li:not(.empty)', (rows) => rows.map((r) => r.querySelector('.res').previousElementSibling.textContent));
  assert.equal((await boardNames()).length, 3, 'на старте — три бота');

  await page.click('#rAddMine');
  await page.waitForSelector('#raceFlaps .flap-row.you', { timeout: 5000 }); // своя машина на табло-флапах подсвечена
  const code = 'export const thinkVariants = { mine: { title: "Мой", think(inputs, brain) { return [1, 0, 0, 0]; } } };';
  await page.click('summary:has-text("Вставить JSON текстом")');
  await page.fill('#rPaste', JSON.stringify({ ...BOTS[0], name: 'Чужой', think: 'mine', thinkSource: code }));
  await page.click('#rPasteAdd');
  await page.waitForSelector('#rList .review-btn');
  assert.ok(!(await boardNames()).includes('Чужой'), 'пока код не разрешили, машина не едет');

  await page.click('#rList .review-btn');
  assert.match(await page.textContent('#rReviewCode'), /return \[1, 0, 0, 0\]/, 'код показан, чтобы его прочитать');
  await page.click('#rReviewAllow');
  await page.waitForFunction(() => !document.querySelector('#rReview'));
  assert.ok((await boardNames()).includes('Чужой'), 'после «Разрешить» — в таблице');
  assert.equal(await page.$('#rList .review-btn'), null);

  await page.click('[aria-label="Скорость гонки"] [data-value="8"]');
  assert.equal(await page.getAttribute('[aria-label="Скорость гонки"] [data-value="8"]', 'aria-pressed'), 'true');
  await page.click('#rStart');
  assert.equal((await page.textContent('#rStart')).trim(), 'Заново');
  await page.waitForSelector('#rAwards .award', { timeout: 60000 });
  const flapNames = await page.$$eval('#raceFlaps [role="row"]:not(.flap-head):not([aria-hidden]) [data-col="name"] .sr-only', (cells) => cells.map((c) => c.textContent));
  assert.equal(flapNames.length, 5, 'на табло-флапах — все пятеро');
  assert.ok(flapNames.includes('Чужой'));
  // цель урока 5 — серия побед над ботами: после гонки видно, где ты
  assert.match(await page.textContent('#lesson .goal-meter'), /Побед подряд: 1 из 3|Обгони всех ботов/);
  await close();
  assert.deepEqual(problems, []);
});

test('«Учится само»: боты-соперники едут рядом с роем и видны на табло', async () => {
  const { page, problems, close } = await openPage(SCREENS[1]);
  await page.goto(`${base}#train`);
  await page.waitForFunction(() => document.body.dataset.tab === 'train');
  await page.click('#tMore summary'); // соперники — в свёрнутом «Соперники и рекорды»
  const [first] = await page.$$('[aria-label="Боты-соперники"] input');
  await first.check();
  const name = (await first.evaluate((input) => input.parentElement.textContent)).trim();
  await page.click('#tToggle');
  await page.waitForFunction((n) => [...document.querySelectorAll('#trainFlaps [data-col="name"] .sr-only')].some((el) => el.textContent === n), name, { timeout: 5000 });
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
  assert.ok(scroll <= width, `горизонтальная прокрутка (${scroll} > ${width})`);
  await page.click('#tToggle'); // пауза: рой не учится дальше, пока закрываем страницу
  await close();
  assert.deepEqual(problems, []);
});

test('Файлы машин можно бросить прямо на трассу: рамка не мигает над кнопками, участник добавляется', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#race`);
  await page.waitForFunction(() => document.body.dataset.tab === 'race');
  const { BOTS: bots } = await import(new URL('../app/generated/bots.js', import.meta.url));
  const json = JSON.stringify({ ...bots[0], name: 'С трассы' });
  const framed = await page.evaluate((text) => {
    const viewport = document.querySelector('#viewport');
    const data = new DataTransfer();
    data.items.add(new File([text], 'car.json', { type: 'application/json' }));
    const fire = (type, init = {}) => viewport.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, ...init }));
    fire('dragover');
    const on = viewport.classList.contains('drop');
    fire('dragleave', { relatedTarget: viewport.querySelector('#hud') }); // перешли на табло поверх трассы — это всё ещё трасса
    const stays = viewport.classList.contains('drop');
    fire('drop');
    return { on, stays, off: !viewport.classList.contains('drop') };
  }, json);
  assert.deepEqual(framed, { on: true, stays: true, off: true });
  await page.waitForFunction(() => [...document.querySelectorAll('#rList li')].some((li) => li.textContent.includes('С трассы')), null, { timeout: 5000 });
  await close();
  assert.deepEqual(problems, []);
});

test('Табло-флапы: имя участника — только текст, даже если в нём HTML', async () => {
  const { page, problems, close } = await openPage(SCREENS[1]);
  await page.goto(`${base}#race`);
  await page.waitForFunction(() => document.body.dataset.tab === 'race');
  const { BOTS: bots } = await import(new URL('../app/generated/bots.js', import.meta.url));
  const name = '<img src=x onerror=f()>'; // короче 24 знаков: длиннее имя обрежется
  await page.click('summary:has-text("Вставить JSON текстом")');
  await page.fill('#rPaste', JSON.stringify({ ...bots[0], name }));
  await page.click('#rPasteAdd');
  await page.waitForFunction((n) => [...document.querySelectorAll('#raceFlaps .sr-only')].some((el) => el.textContent === n), name, { timeout: 5000 });
  await page.waitForTimeout(500); // плитки долистались
  assert.equal(await page.$('img[src="x"]'), null, 'HTML из имени не стал разметкой');
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
  assert.ok(scroll <= width, `горизонтальная прокрутка (${scroll} > ${width})`);
  await close();
  assert.deepEqual(problems, []);
});

test('«Код»: правки не теряются при смене вкладки, Tab сдвигает строки, «Вернуть исходный» спрашивает', async () => {
  const { page, problems, close } = await openPage(SCREENS[0]);
  await page.goto(`${base}#code`);
  await page.waitForFunction(() => document.body.dataset.tab === 'code');
  const source = await page.inputValue('#codeEditor');
  assert.equal(await page.isDisabled('#codeReset'), true, 'файл исходный — возвращать нечего');
  // цель урока 3: что осталось, чтобы рой учился по твоему коду
  assert.match(await page.textContent('#lesson .goal-meter'), /Осталось: штраф за вилянье в fitness\.js, «Мой вариант».*«Мой код»/);

  // неприменённая правка переживает уход на другую вкладку и другой файл
  await page.fill('#codeEditor', `${source}\n// моя правка`);
  await page.click('[data-tab="teach"]');
  await page.click('[data-tab="code"]');
  await page.click('#fileTabs [role="tab"]:nth-child(2)');
  await page.click('#fileTabs [role="tab"]:nth-child(1)');
  assert.match(await page.inputValue('#codeEditor'), /\/\/ моя правка$/);
  assert.match(await page.textContent('#codeMsg'), /не применены/);

  // Tab на выделенных строках сдвигает их, а не стирает
  await page.fill('#codeEditor', 'export function fitness(car) {\nreturn car.progress;\n}');
  await page.evaluate(() => document.querySelector('#codeEditor').setSelectionRange(31, 51));
  await page.keyboard.press('Tab');
  assert.equal(await page.inputValue('#codeEditor'), 'export function fitness(car) {\n  return car.progress;\n}');
  const typed = await page.inputValue('#codeEditor');

  // код, который падает при вызове, не применяется — и ошибка сказана по-человечески
  await page.fill('#codeEditor', 'export function fitness(car) {\n  return scor;\n}');
  await page.click('#codeApply');
  assert.match(await page.textContent('#codeMsg'), /^Не применено: .*«scor» не найдено — опечатка/);
  assert.doesNotMatch(await page.textContent('#fileTabs [aria-selected="true"]'), /•/, 'файл остался исходным');
  await page.fill('#codeEditor', typed);

  await page.click('#codeApply');
  assert.match(await page.textContent('#codeMsg'), /^Применено/);
  assert.match(await page.textContent('#fileTabs [aria-selected="true"]'), /•/, 'у изменённого файла — точка');
  assert.equal(await page.getAttribute('.lesson-dots li:nth-child(1) button', 'class'), 'done', 'шаг 1 урока отметился сам');
  assert.match(await page.textContent('.step-action'), /mutate\.js/, 'и открылся шаг 2');

  await page.click('#codeReset');
  await page.click('#codeResetYes');
  assert.equal(await page.inputValue('#codeEditor'), source);
  assert.doesNotMatch(await page.textContent('#fileTabs [aria-selected="true"]'), /•/);
  await close();
  assert.deepEqual(problems, []);
});

test('финал: работы → расчёт → этап идёт, таблица и поиск', async () => {
  const { page, problems, close } = await openPage(SCREENS[1]);
  await page.goto(`${base}#final`);
  await page.waitForFunction(() => document.body.dataset.tab === 'final');
  assert.equal(await page.isDisabled('#fCompute'), true, 'без работ считать нечего');
  const names = ['anna', 'boris', 'vera', 'gleb'];
  await page.setInputFiles('#fFiles', names.map((name, i) => ({
    name: `${name}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(BOTS[i % BOTS.length])),
  })));
  await page.waitForFunction(() => document.querySelector('#fCount').textContent === '4');
  // кусок финала грузится лениво и берёт app.js по тому же адресу, что и страница: иначе сайт запускается второй раз
  const appLoads = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /\/app\.js(\?|$)/.test(e.name)).map((e) => e.name));
  assert.equal(new Set(appLoads).size, 1, `app.js загружен по разным адресам — приложение запустилось дважды: ${appLoads.join(', ')}`);
  assert.equal(await page.textContent('#fBoardTitle'), 'Участники');
  assert.equal(await page.$$eval('#fBoard li', (list) => list.length), 4);
  // трансляция: мышь не трогают 3 секунды — пульт прячется, шевельнул — вернулся; Esc — выход
  await page.click('#fBroadcast');
  await page.waitForFunction(() => document.body.classList.contains('idle'), null, { timeout: 5000 });
  assert.ok(await page.isHidden('.toolbar[data-for="final"]'), 'в покое пульт трансляции спрятан');
  await page.mouse.move(200, 200);
  assert.ok(await page.isVisible('.toolbar[data-for="final"]'), 'шевельнул мышью — пульт вернулся');
  await page.keyboard.press('Escape');
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('broadcast'))), 'Esc — из трансляции');
  assert.match(await page.textContent('#fNotes'), /Одинаковый мозг: групп 1/, 'anna и gleb — один и тот же бот');

  await page.fill('#fSecret', 'проверка');
  await page.click('#fCompute');
  await page.waitForFunction(() => document.querySelector('#fComputeNote').textContent.startsWith('Готово'), null, { timeout: 60000 });
  assert.equal(await page.textContent('#fBoardTitle'), 'Этап 1 · на старте');
  assert.equal(await page.isDisabled('#fStages button:nth-child(2)'), false, 'этапы можно выбирать');

  await page.fill('#fSearch', 'vera');
  assert.equal(await page.textContent('#fBoard .found .kind'), '@vera', 'найденный подсвечен');
  await page.waitForSelector('#finalFlaps .flap-row.you', { timeout: 5000 }); // и на табло-флапах

  await page.click('#fPlay');
  assert.equal(await page.textContent('#fPlay'), '3… 2… 1…');
  await page.waitForFunction(() => document.querySelector('#fBoardTitle').textContent === 'Этап 1 · live', null, { timeout: 10000 });
  await page.click('#fPlay');
  assert.equal(await page.textContent('#fPlay'), 'Дальше', 'пауза посреди этапа');

  const liveOrder = await page.$$eval('#fBoard li .kind', (list) => list.map((k) => k.textContent));
  await page.click('#fStages button:nth-child(2)');
  const moving = await page.$$eval('#fBoard li', (rows) => rows.filter((li) => li.getAnimations().length).length);
  assert.equal(await page.textContent('#fBoardTitle'), 'Общий зачёт после 1 этапа');
  const standingsOrder = await page.$$eval('#fBoard li .kind', (list) => list.map((k) => k.textContent));
  // строки не прыгают, а переезжают: если порядок поменялся, сдвинувшиеся строки анимируются (flip)
  if (liveOrder.join() !== standingsOrder.join()) assert.ok(moving > 0, 'строки переезжают на новые места');
  assert.equal(await page.$$eval('#fBoard .pos', (list) => list.length), 4);
  const flapPlaces = await page.$$eval('#finalFlaps [data-col="place"] .sr-only', (cells) => cells.map((c) => c.textContent).filter(Boolean));
  assert.equal(flapPlaces.length, 4, 'табло-флапы показывают общий зачёт');
  assert.equal(flapPlaces[0], '1'); // anna и gleb — один бот: у них одно время и одно место
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
  assert.ok(scroll <= width, 'без горизонтальной прокрутки');

  // досмотрели суперфинал — поверх трассы пьедестал, потом номинации; × закрывает
  await page.click('#fStages button:nth-child(4)');
  await page.click('.toolbar[data-for="final"] button[data-value="4"]');
  await page.click('#fPlay');
  await page.waitForSelector('#fPodium', { state: 'visible', timeout: 90000 });
  const winner = await page.textContent('#fBoard li:first-child .who b');
  assert.equal(await page.textContent('#fPodium .step.p1 .name'), winner, 'на верхней ступени — первый из таблицы');
  await page.keyboard.press('ArrowRight');
  assert.match(await page.textContent('#fPodium .kicker'), /^Номинация 1 из \d+$/, 'стрелка — следующий слайд: номинация');
  await page.click('#fPodiumClose');
  assert.ok(await page.isHidden('#fPodium'), '× — пьедестал закрыт');
  await close();
  assert.deepEqual(problems, []);
});

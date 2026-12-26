// AI Race — точка входа: вкладки, строка чемпиона и кадровый цикл.
import './dev.ts';
import { isString, messageOf } from '@reely/basics';
import { readPalette } from '../engine/draw/render.ts';
import { checkBrain, type Brain } from '../engine/net/brain.ts';
import { state, on, emit, persist, sizesOf, brainTitle, type TabId } from './state.ts';
import { restoreEdits, endCodeStartup } from './student-code.ts';
import { renderLesson } from './lesson.tsx';
import { beginFrame, showBanner, hideBanner } from './stage.ts';
import { stopCountdown } from './countdown.ts';
import { steerWith } from './manual-drive.ts';
import { onStorageFull, load, save, remove } from './storage.ts';
import { startGarage } from './garage.ts';
import { $$ } from './ui.ts';
import { element } from './dom.ts';
import { initTheme } from './theme.ts';
import { lookChanged } from './look.ts';
import { yourControl } from './variants.ts';
import { trainTab } from './tabs/train.tsx';
import { updateTraining, isRunning as isTraining } from './tabs/train-swarm.ts'; // рой учится в фоне, на любой вкладке
import { codeTab, runAllTests } from './tabs/code.tsx';
import { examTab } from './tabs/exam.tsx';
import { raceTab } from './tabs/race.tsx';
import { acceptChallenge, CHALLENGE_HASH } from './tabs/race-challenge.tsx';
import { introTab } from './tabs/intro.tsx';
import { teachTab } from './tabs/teach.tsx';
import { profileTab } from './tabs/profile.tsx';
import { listen } from '@reely/dommy-kit';
import { startBadges } from './components/badges.tsx';

/** Вкладка: enter() — её открыли, frame() — нарисовать кадр (зовётся, пока она открыта), leave() — с неё ушли */
export type Tab = { enter(): void; frame(frameNo: number): void; leave?(): void };
/** Финал: его код (Worker, печать, экспорт) нужен только ведущим — грузим, когда вкладку открыли */
type FinalModule = { finalTab: Tab };

const TABS: Record<Exclude<TabId, 'final'>, Tab> = { intro: introTab, profile: profileTab, teach: teachTab, train: trainTab, code: codeTab, exam: examTab, race: raceTab };
let finalModule: FinalModule | null = null;
const loadFinal = async (): Promise<FinalModule> => (finalModule ??= await import('./tabs/final.tsx'));
/** Вкладка, которая сейчас рисует кадры */
let current: Tab | null = null;
/** Старые адреса вкладок: «Гараж» и «Учитель» стали одной вкладкой «Я учу» */
const ALIASES: Record<string, TabId> = { garage: 'teach' };
const tabId = (id: string | undefined): TabId | null => {
  if (!id) return null;
  if (id in ALIASES) return ALIASES[id] ?? null;
  return id in TABS || id === 'final' ? (id as TabId) : null;
};
/** У финала нет своей кнопки в шапке: он живёт внутри «Гонки» */
const buttonOf = (id: TabId): TabId => (id === 'final' ? 'race' : id);

async function openTab(id: TabId): Promise<void> {
  const tab = id === 'final' ? (await loadFinal()).finalTab : TABS[id];
  state.tab = id;
  save('lastTab', id); // в следующий раз откроем там же
  document.body.dataset.tab = id;
  const isIntro = id === 'intro';
  element('#introPage').hidden = !isIntro;
  element('#lesson').hidden = element('.work').hidden = isIntro;
  if (!isIntro) renderLesson(id);
  for (const b of $$('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === buttonOf(id)));
  for (const el of $$('[data-panel]')) el.hidden = el.dataset.panel !== id;
  for (const el of $$('.toolbar')) el.hidden = el.dataset.for !== id;
  element('#viewport').hidden = id === 'code';
  element('#editor').hidden = id !== 'code';
  hideBanner();
  stopCountdown(); // ушли с гонки во время «3 — 2 — 1» — цифры не должны висеть над другой трассой
  steerWith(null); // рулить руками можно только там, где вкладка это разрешит
  if (current !== tab) current?.leave?.();
  current = tab;
  tab.enter();
  try {
    history.replaceState(null, '', `#${id}`);
  } catch { /* в превью истории может не быть */ }
  if (isIntro) window.scrollTo(0, 0);
}

for (const b of $$('.tabs button')) {
  listen(b, 'click', () => {
    const id = tabId(b.dataset.tab);
    if (id) openTab(id);
  });
}
listen(element('[data-home]'), 'click', (e) => {
  e.preventDefault();
  openTab('intro');
});
listen(window, 'hashchange', () => {
  if (openChallenge()) return;
  const id = tabId(location.hash.slice(1));
  if (id && id !== state.tab) openTab(id);
});

/** Адрес — ссылка вызова (#challenge=…): на «Гонку», дуэль с машиной из ссылки. false — это не она */
function openChallenge(): boolean {
  const hash = location.hash.slice(1);
  if (!hash.startsWith(CHALLENGE_HASH)) return false;
  void openTab('race').then(() => acceptChallenge(hash.slice(CHALLENGE_HASH.length))); // openTab сам сменит адрес на #race
  return true;
}
// Кнопки «открыть вкладку» внутри панелей и титульной: data-open (+ data-file — какой файл кода), data-go, data-start
listen(document, 'click', (e) => {
  const button = e.target instanceof Element ? e.target.closest<HTMLElement>('.panel [data-open], #introPage [data-start], #introPage [data-go]') : null;
  if (!button) return;
  const id = tabId(button.dataset.open ?? button.dataset.go ?? 'teach');
  if (!id) return;
  const { file } = button.dataset; // «Править fitness.js» в рецепте роя: вкладка «Код» сразу с этим файлом
  void openTab(id).then(() => file && emit('file', file));
  if (!button.dataset.open) window.scrollTo(0, 0);
});
// Файл, брошенный мимо «Гонки» и финала, браузер открыл бы вместо сайта — и всё несохранённое пропало бы.
// Там, где файлы ждут, их ловят свои обработчики раньше (они сами отменяют действие браузера)
listen(window, ['dragover', 'drop'], (e) => e.preventDefault());

onStorageFull(() => showBanner('Память браузера переполнена: новое не сохранится. Удали лишние заезды на вкладке «Я учу».', 6000));

// ── строка чемпиона в шапке ──

const chip = element('#champChip');
const bold = (text: string) => Object.assign(document.createElement('b'), { textContent: text });
let chipText = '';

function renderChampion(): void {
  const parts: (string | Node)[] = [];
  if (!state.champion) {
    parts.push('Мозг не обучен');
  } else {
    parts.push('Мозг: ', bold(brainTitle()));
    // как едет именно твой мозг — контрольный заезд (тот же, что на табло «Рост мозга»), а не лучший роя
    const yours = yourControl();
    if (yours) {
      const done = yours.legs.filter((leg) => leg.seconds !== null).length;
      parts.push(' · доезжает ', bold(`${done} из ${yours.legs.length}`), ' контрольных');
    }
  }
  // рой учится в фоне — видно с любой вкладки. Его время не пишем: оно на другой трассе, чем контрольный,
  // и рядом с «доезжает» путает — «какое же время моё?»
  if (isTraining()) parts.push(' · рой учится: ', bold(state.generation > 0 ? `поколение ${state.generation}` : 'старт'));
  const text = parts.map((p) => (isString(p) ? p : p.textContent)).join('');
  if (text === chipText) return; // зовём дважды в секунду — страницу трогаем, только когда текст другой
  chipText = text;
  chip.title = text; // в шапке хвост может уйти в многоточие
  chip.replaceChildren(...parts);
}
on('champion', renderChampion);

// ── кадровый цикл ──

// Мир живёт тиками: 60 тиков — секунда. Браузер зовёт кадр с частотой экрана — 60, 120, 144 Гц или 30 на слабом
// ноутбуке, — поэтому один кадр = один тик нельзя: на 144 Гц машина ехала бы в 2,4 раза быстрее. Копим время и
// делаем тик, когда набежала 1/60 секунды (немного раньше — дрожание кадров не должно пропускать тики на 60 Гц);
// на медленном экране — до двух тиков за кадр. Время на табло от этого не зависит: оно всегда в тиках.
const TICK_MS = 1000 / 60;
const JITTER_MS = 3;
let frameNo = 0;
let lastTime = 0;
let owed = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  owed = Math.min(owed + (lastTime ? now - lastTime : TICK_MS), TICK_MS * 3); // вкладка спала — не догоняем рывком
  lastTime = now;
  for (let i = 0; i < 2 && owed >= TICK_MS - JITTER_MS; i++) {
    owed -= TICK_MS;
    tick();
  }
}

function tick(): void {
  frameNo++;
  try {
    beginFrame();
    updateTraining(); // эволюция идёт в фоне на любой вкладке
    current?.frame(frameNo);
    if (frameNo % 30 === 0) renderChampion();
  } catch (e) {
    console.error(e);
    showBanner(`Ошибка: ${messageOf(e)}`, 3000);
  }
}

// Сменились размер, тема или догрузились шрифты — холсты перерисуются сами (app/look.ts)
new ResizeObserver(() => lookChanged()).observe(document.body);
initTheme(lookChanged);
document.fonts.ready.then(lookChanged);

// ── старт ──

/** Один раз: мозг со старой вкладки «Учитель» — в историю мозга */
function migrateOldData(): void {
  const student = load<Brain | null>('teachStudent', null);
  if (!student) return;
  remove('teachStudent');
  if (checkBrain(student, sizesOf())) return; // другой формы — на нём не поехать
  state.versions = [{
    id: 'old-student', at: new Date().toISOString(), pinned: true,
    brain: student, config: { ...structuredClone(state.config), think: 'smooth' }, generation: 0, handEdited: false,
    brainNote: 'мозг со старой вкладки «Учитель»',
  }, ...state.versions];
  persist();
}

startBadges(); // значки ловят шаги игры с самого начала
const { failed: failedEdits, frozen } = restoreEdits(); // если код игрока здесь зависнет,
runAllTests();                                          // при следующей загрузке правки отключатся
endCodeStartup();
readPalette();
// Сначала садимся в свою машину гаража (хранилище браузера отвечает не сразу), потом открываем вкладку
startGarage().catch((e: unknown) => {
  console.error(e);
  showBanner(`Гараж не открылся: ${messageOf(e)}`, 5000);
}).finally(() => {
  migrateOldData();
  renderChampion();
  if (!openChallenge()) openTab(tabId(location.hash.slice(1)) ?? tabId(load<string>('lastTab', 'intro')) ?? 'intro'); // впервые — титульная, потом — где остановился
});
if (frozen) showBanner('Прошлый раз код завис — твои правки отключены, вернули исходные файлы', 6000);
else if (failedEdits.length) showBanner(`Сохранённые правки не применились: ${failedEdits[0]}`, 4000);
requestAnimationFrame(frame);

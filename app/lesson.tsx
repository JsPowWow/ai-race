// Урок над вкладкой — как страница инструкции к набору: крупно один текущий шаг, остальные — кружками.
// Цель — сразу под названием. «Готово» отмечает шаг и открывает следующий. Теория и влияние на гонку — под «Что изучаем».
// Отметки запоминаются в браузере по номерам шагов; сменились шаги (LESSONS_VERSION) — старые отметки забываем.
// Тексты уроков — app/lessons.ts; здесь только вид и отметки. Урок рисуется один раз и дальше обновляется сам.
import { mount, signal, untracked } from '@reely/dommy';
import { isPlainObject } from '@reely/basics';
import { LESSONS, LESSONS_VERSION } from './lessons.ts';
import type { LessonTab } from './lessons.ts';
import { stored } from './storage.ts';
import { on, state } from './state.ts';
import { yours } from './variants.ts';
import { num, pct } from './format.ts';
import { element } from './dom.ts';
import { Keyed } from '@reely/dommy';
import { TextWithCode } from './components/text-with-code.tsx';

/** Выполненные шаги: { v: 3, teach: [0, 2], … } — версия шагов и номера по вкладкам */
type Done = { v: number } & Partial<Record<LessonTab, number[]>>;

const isLessonTab = (tab: string): tab is LessonTab => Object.hasOwn(LESSONS, tab);

/** Отметки из браузера годятся: та же версия шагов, у вкладок — номера шагов. Нет — начинаем с чистого листа */
const isDone = (saved: unknown): saved is Done =>
  isPlainObject(saved) && saved.v === LESSONS_VERSION &&
  Object.entries(saved).every(([tab, steps]) => tab === 'v' || (isLessonTab(tab) && Array.isArray(steps) && steps.every(Number.isInteger)));

const done = stored<Done>('lessonDone', { v: LESSONS_VERSION }, isDone);
/** Какой шаг открыт на вкладке; если не выбирали — первый невыполненный */
const picked = signal<Partial<Record<LessonTab, number>>>({});
/** Раскрыт ли «Что изучаем и зачем» — помним для каждой вкладки, пока открыта страница */
const moreOpen: Partial<Record<LessonTab, boolean>> = {};
/** Вкладка, над которой сейчас урок (null — на вкладке урока нет) */
const shownTab = signal<LessonTab | null>(null);

const doneSteps = (tab: LessonTab): Set<number> => new Set(done.value[tab]);

function setDone(tab: LessonTab, step: number, isDone: boolean): void {
  const steps = doneSteps(tab);
  if (isDone) steps.add(step);
  else steps.delete(step);
  done.update((now) => ({ ...now, [tab]: [...steps].sort((a, b) => a - b) }));
}

/** Показать шаг step (null — снова «первый невыполненный») */
function pick(tab: LessonTab, step: number | null): void {
  const next = { ...picked.value };
  if (step === null) delete next[tab];
  else next[tab] = step;
  picked.value = next;
}

function stepToShow(tab: LessonTab): number {
  const chosen = picked.value[tab];
  if (chosen !== undefined) return chosen;
  const checked = doneSteps(tab);
  const next = LESSONS[tab].tasks.findIndex((_, i) => !checked.has(i));
  return next === -1 ? LESSONS[tab].tasks.length - 1 : next;
}

/** «Готово»: отметить шаг и показать следующий невыполненный. Ещё раз — снять отметку */
function toggleDone(tab: LessonTab, step: number): void {
  const isDone = doneSteps(tab).has(step);
  setDone(tab, step, !isDone);
  if (!isDone) pick(tab, null);
}

/** Шаг: первое предложение — что сделать (крупно), остальное — пояснение (мельче) */
function splitTask(text: string): { action: string; detail: string } {
  const cut = text.search(/[.!?]\s/);
  if (cut === -1) return { action: text, detail: '' };
  return { action: text.slice(0, cut + 1), detail: text.slice(cut + 1).trim() };
}

/** Текущий шаг крупно. Кнопка «Готово» остаётся той же при смене шага — фокус с клавиатуры не теряется */
function Step({ tab }: { tab: LessonTab }): Node {
  const step = () => stepToShow(tab);
  const task = () => splitTask(LESSONS[tab].tasks[step()]);
  const isDone = () => doneSteps(tab).has(step());
  // на телефоне пояснение шага — две строки и «Подробнее»: иначе урок занимает больше половины первого экрана
  const more = signal(false);
  return (
    <div className={() => (isDone() ? 'lesson-step is-done' : 'lesson-step')} data-more={() => String(more.value)}>
      <span className="step-num" aria={{ ariaHidden: true }}>{() => step() + 1}</span>
      <p className="step-text">
        <span className="step-action"><TextWithCode text={() => task().action} /></span>
        {' '}
        <span className="step-detail" hidden={() => !task().detail}><TextWithCode text={() => task().detail} /></span>
        <button type="button" className="step-more" hidden={() => !task().detail} aria={{ ariaExpanded: more }}
          onClick={() => more.update((open) => !open)}>
          {() => (more.value ? 'Свернуть' : 'Подробнее')}
        </button>
      </p>
      <button type="button" className="btn step-done" aria={{ ariaPressed: isDone }}
        onClick={() => toggleDone(tab, step())}>
        {() => (isDone() ? 'Сделано' : 'Готово')}
      </button>
    </div>
  );
}

/**
 * Далеко ли до цели урока: твой мозг на той трассе контрольного заезда, которую называет цель. Та же мерка,
 * что на табло «Рост мозга», — поэтому «цель достигнута» и строки табло никогда не спорят
 */
function GoalMeter({ tab, leg }: { tab: LessonTab; leg: number }): Node {
  const now = () => yours()?.legs[leg] ?? null;
  const reached = () => now()?.seconds != null;
  const text = () => {
    const l = now();
    if (!l) return 'Мозга пока нет — до цели далеко';
    if (l.seconds !== null) return `${cheering.value === tab ? 'Есть! ' : ''}Цель достигнута: мозг доехал за ${num(l.seconds)} с`;
    return `Мозг сейчас проезжает ${pct(l.progress * 100)} этой трассы и сходит`;
  };
  return (
    <div className="goal-meter" data-reached={() => String(reached())} data-cheer={() => String(cheering.value === tab)} aria={{ role: 'status' }}>
      <span className="goal-bar" aria={{ ariaHidden: true }}>
        <span className="goal-fill" styles={{ '--g': () => String(now()?.seconds != null ? 1 : now()?.progress ?? 0) }} />
      </span>
      <span className="goal-text">{text}</span>
    </div>
  );
}

// Цель урока достигнута, пока ты на странице, — это момент: индикатор цели вспыхивает и говорит «Есть!».
// Не баннер над трассой: его в ту же минуту занимает то, что ты нажал («Взять», рекорд). При загрузке страницы
// (цель была достигнута раньше) не хвалим: прежнее значение ещё неизвестно
const wasReached: Partial<Record<LessonTab, boolean>> = {};
/** Только что достигли цели на этой вкладке — индикатор празднует */
const cheering = signal<LessonTab | null>(null);
let cheerTimer = 0;
/** Номер трассы контрольного, которую называет цель урока (у урока без такой цели — undefined) */
const goalLegOf = (tab: LessonTab): number | undefined => { const l = LESSONS[tab]; return 'goalLeg' in l ? l.goalLeg : undefined; };
/** Доехал ли твой мозг трассу цели урока — без подписки: зовут из обработчиков, а не из вида */
const goalReached = (leg: number): boolean => untracked(() => yours()?.legs[leg]?.seconds != null);
on('champion', () => queueMicrotask(cheer));
function cheer(): void {
  const tab = shownTab.peek();
  const leg = tab ? goalLegOf(tab) : undefined;
  if (!tab || leg === undefined || !state.champion) return;
  const reached = goalReached(leg);
  if (reached && wasReached[tab] === false) {
    cheering.value = tab;
    clearTimeout(cheerTimer);
    cheerTimer = window.setTimeout(() => (cheering.value = null), 6000);
  }
  wasReached[tab] = reached;
}

function LessonCard({ tab }: { tab: LessonTab }): Node {
  const lesson = LESSONS[tab];
  const isDone = (i: number) => doneSteps(tab).has(i);
  return (
    <div className="lesson-card">
      <div className="lesson-head">
        <h1 id="lessonTitle">{lesson.title}</h1>
        <ol className="lesson-dots" aria={{ ariaLabel: 'Шаги урока' }}>
          {lesson.tasks.map((_, i) => (
            <li>
              <button type="button" className={() => (isDone(i) ? 'done' : null)}
                aria={{ ariaLabel: () => `Шаг ${i + 1}${isDone(i) ? ' — сделано' : ''}`, ariaCurrent: () => (i === stepToShow(tab) ? 'step' : null) }}
                onClick={() => pick(tab, i)}>
                {i + 1}
              </button>
            </li>
          ))}
        </ol>
      </div>
      <p className="lesson-goal"><b>Цель:</b> <TextWithCode text={lesson.goal} /></p>
      {goalLegOf(tab) !== undefined && <GoalMeter tab={tab} leg={goalLegOf(tab) ?? 0} />}
      <Step tab={tab} />
      <details className="lesson-more" open={moreOpen[tab] ?? false} onToggle={(e) => (moreOpen[tab] = e.currentTarget.open)}>
        <summary>Что изучаем и зачем</summary>
        <div className="lesson-more-body">
          <section>
            <h2>Что изучаем</h2>
            <p><span className="tag js">JS</span><TextWithCode text={lesson.learn.js} /></p>
            <p><span className="tag ai">ИИ</span><TextWithCode text={lesson.learn.ai} /></p>
          </section>
          <section>
            <h2>Простыми словами</h2>
            <p><TextWithCode text={lesson.theory} /></p>
          </section>
          <section>
            <h2>Как это влияет на гонку</h2>
            <p><TextWithCode text={lesson.impact} /></p>
          </section>
        </div>
      </details>
    </div>
  );
}

// Сменилась вкладка — урок строится заново; внутри одной вкладки обновляются только шаги и отметки
mount(element('#lesson'), () => <Keyed value={() => shownTab.value}>{(tab) => (tab ? <LessonCard tab={tab} /> : null)}</Keyed>);

/** Показать урок вкладки tab (у вкладки без урока — ничего) */
export function renderLesson(tab: string): void {
  shownTab.value = isLessonTab(tab) ? tab : null;
  const leg = isLessonTab(tab) ? goalLegOf(tab) : undefined;
  if (isLessonTab(tab) && leg !== undefined && wasReached[tab] === undefined) wasReached[tab] = goalReached(leg);
}

// Шаг отмечается сам, когда ученик сделал то, что в нём сказано (lessons.ts → auto). Снять отметку можно кнопкой.
function did(what: string): void {
  for (const [tab, lesson] of Object.entries(LESSONS)) {
    if (!isLessonTab(tab) || !('auto' in lesson)) continue;
    lesson.auto.forEach((action, step) => {
      if (action !== what || doneSteps(tab).has(step)) return;
      setDone(tab, step, true);
      if (picked.value[tab] === step) pick(tab, null); // смотрел этот шаг — покажем следующий
    });
  }
}
on('did', did);
on('champion', ({ by }: { by: string }) => did(`champion:${by}`));

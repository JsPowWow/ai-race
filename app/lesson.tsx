// Урок над вкладкой — как страница инструкции к набору: крупно один текущий шаг, остальные — кружками.
// Цель — сразу под названием. «Готово» отмечает шаг и открывает следующий; у сделанного — «✓ Сделано» и переход к несделанному. Теория и влияние на гонку — под «Что изучаем».
// Отметки запоминаются в браузере по номерам шагов; сменились шаги (LESSONS_VERSION) — старые отметки забываем.
// Тексты уроков — app/lessons.ts; здесь только вид и отметки. Урок рисуется один раз и дальше обновляется сам.
import { mount, signal, effect, Show } from '@reely/dommy';
import { isBoolean, isPlainObject } from '@reely/basics';
import { LESSONS, LESSONS_VERSION, PAGES } from './lessons.ts';
import type { LessonTab } from './lessons.ts';
import { stored } from './storage.ts';
import { on } from './state.ts';
import { yours } from './variants.ts';
import { goalOf, type Goal } from './goals.ts';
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
/**
 * Урок свёрнут в одну строку: название, шаги, что сделать, «Готово». Цель и пояснения прячутся — трасса выше,
 * на ноутбуке её видно целиком. Одно на все уроки и помнится в браузере: свернул — значит, освоился
 */
const compact = stored('lessonCompact', false, isBoolean);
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

/** «Готово»: отметить шаг и показать следующий невыполненный */
function markDone(tab: LessonTab, step: number): void {
  setDone(tab, step, true);
  pick(tab, null);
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
  /** Первый ещё не сделанный шаг (всё сделано — null) */
  const nextOpen = (): number | null => { const i = LESSONS[tab].tasks.findIndex((_, n) => !doneSteps(tab).has(n)); return i === -1 ? null : i; };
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
      {/* сделанный шаг — отметка, а не кнопка: нажать «Сделано» хочется, а снимать отметку незачем */}
      <div className="step-end">
        <span className="step-check" hidden={() => !isDone()}>{() => (nextOpen() === null ? '✓ Все шаги сделаны' : '✓ Сделано')}</span>
        <button type="button" className="btn step-done" hidden={() => isDone() && nextOpen() === null}
          onClick={() => (isDone() ? pick(tab, null) : markDone(tab, step()))}>
          {() => (isDone() ? `К шагу ${(nextOpen() ?? 0) + 1} →` : 'Готово')}
        </button>
      </div>
    </div>
  );
}

/** Номер трассы контрольного, которую называет цель урока (у урока без такой цели — undefined) */
const goalLegOf = (tab: LessonTab): number | undefined => { const l = LESSONS[tab]; return 'goalLeg' in l ? l.goalLeg : undefined; };

/**
 * Далеко ли до цели урока. «Я учу» и «Учится само» — твой мозг на той трассе контрольного заезда, которую называет
 * цель (та же мерка, что на табло «Рост мозга», — цель и табло не спорят). Остальные уроки сообщают сами (app/goals.ts)
 */
function goalNow(tab: LessonTab): Goal | null {
  const leg = goalLegOf(tab);
  if (leg === undefined) return goalOf(tab);
  const l = yours()?.legs[leg];
  if (!l) return { share: 0, text: 'Мозга пока нет — до цели далеко', reached: false };
  if (l.seconds !== null) return { share: 1, text: `Цель достигнута: мозг доехал за ${num(l.seconds)} с`, reached: true };
  return { share: l.progress, text: `Мозг сейчас проезжает ${pct(l.progress * 100)} этой трассы и сходит`, reached: false };
}

/** Следующий урок по порядку (у последнего — null) */
function nextLesson(tab: LessonTab): LessonTab | null {
  const order = Object.keys(LESSONS) as LessonTab[];
  return order[order.indexOf(tab) + 1] ?? null;
}

function GoalMeter({ tab }: { tab: LessonTab }): Node {
  const goal = () => goalNow(tab);
  return (
    <div className="goal-meter" hidden={() => !goal()} data-reached={() => String(!!goal()?.reached)}
      data-cheer={() => String(cheering.value === tab)} aria={{ role: 'status' }}>
      <span className="goal-bar" aria={{ ariaHidden: true }}>
        <span className="goal-fill" styles={{ '--g': () => String(goal()?.share ?? 0) }} />
      </span>
      <span className="goal-text">{() => `${cheering.value === tab ? 'Есть! ' : ''}${goal()?.text ?? ''}`}</span>
      <Show when={() => goal()?.reached && nextLesson(tab)}>
        {(next) => <a className="btn small primary goal-next" href={`#${next()}`}>Дальше: {LESSONS[next()].title} →</a>}
      </Show>
    </div>
  );
}

// Цель урока достигнута, пока ты на этой вкладке, — это момент: индикатор цели вспыхивает и говорит «Есть!».
// Не баннер над трассой: его в ту же минуту занимает то, что ты нажал («Взять», «Старт гонки»). Открыл вкладку,
// а цель достигнута раньше, — не хвалим: это не сейчас
const cheering = signal<LessonTab | null>(null);
let cheerTimer = 0;
let seen: { tab: LessonTab | null; reached: boolean | null } = { tab: null, reached: null };
effect(() => {
  const tab = shownTab.value;
  const reached = tab ? goalNow(tab)?.reached ?? null : null;
  if (tab && tab === seen.tab && seen.reached === false && reached) {
    cheering.value = tab;
    clearTimeout(cheerTimer);
    cheerTimer = window.setTimeout(() => (cheering.value = null), 6000);
  }
  seen = { tab, reached };
});

function LessonCard({ tab }: { tab: LessonTab }): Node {
  const lesson = LESSONS[tab];
  const isDone = (i: number) => doneSteps(tab).has(i);
  return (
    <div className="lesson-card" data-compact={() => String(compact.value)}>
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
        <button type="button" className="lesson-fold" aria={{ ariaExpanded: () => !compact.value }}
          title={() => (compact.value ? 'Показать цель и пояснения' : 'Свернуть урок в одну строку — трасса будет выше')}
          onClick={() => compact.update((now) => !now)}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4" /></svg>
          {() => (compact.value ? 'Развернуть' : 'Свернуть')}
        </button>
      </div>
      <p className="lesson-goal"><b>Цель:</b> <TextWithCode text={lesson.goal} /></p>
      <GoalMeter tab={tab} />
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

/** Как дела с уроком — для карты пути на титульной: сколько шагов отмечено и достигнута ли цель (нет меры — null) */
export function lessonProgress(tab: string): { done: number; total: number; reached: boolean | null } | null {
  if (!isLessonTab(tab)) return null;
  const goal = goalNow(tab);
  return { done: doneSteps(tab).size, total: LESSONS[tab].tasks.length, reached: goal ? goal.reached : null };
}

/** Вкладка без урока, но с короткой шапкой: что это за страница (null — шапки нет) */
const shownPage = signal<keyof typeof PAGES | null>(null);

/** Шапка вкладки без урока: та же карточка, что у урока, только заголовок и пара строк */
function PageCard({ page }: { page: keyof typeof PAGES }): Node {
  const { title, text } = PAGES[page];
  return (
    <div className="lesson-card page-card">
      <div className="lesson-head"><h1 id="lessonTitle">{title}</h1></div>
      <p className="lesson-goal"><TextWithCode text={text} /></p>
    </div>
  );
}

// Сменилась вкладка — урок строится заново; внутри одной вкладки обновляются только шаги и отметки
mount(element('#lesson'), () => (
  <Keyed value={() => shownTab.value ?? shownPage.value}>
    {(key) => (key && isLessonTab(key) ? <LessonCard tab={key} /> : key && key in PAGES ? <PageCard page={key as keyof typeof PAGES} /> : null)}
  </Keyed>
));

/** Показать урок вкладки tab (у вкладки без урока — ничего) */
export function renderLesson(tab: string): void {
  shownTab.value = isLessonTab(tab) ? tab : null;
  shownPage.value = tab in PAGES ? (tab as keyof typeof PAGES) : null;
}

// Шаг отмечается сам, когда игрок сделал то, что в нём сказано (lessons.ts → auto).
function did(what: string): void {
  for (const [tab, lesson] of Object.entries(LESSONS)) {
    if (!isLessonTab(tab) || !('auto' in lesson)) continue;
    lesson.auto.forEach((action, step) => {
      if (action !== what || doneSteps(tab).has(step)) return;
      // цель урока достигнута — значит, и шаги до неё пройдены: иначе карточка так и просит «прокатись без аварий»
      if (what.startsWith('goal:')) for (let i = 0; i < step; i++) setDone(tab, i, true);
      setDone(tab, step, true);
      if (picked.value[tab] === step) pick(tab, null); // смотрел этот шаг — покажем следующий
    });
  }
}
on('did', did);
// Цель урока достигнута — шаг «goal:<вкладка>» отмечается сам (например, «покажи, где мозг врезается» — когда он уже доехал)
effect(() => {
  const tab = shownTab.value;
  if (tab && goalNow(tab)?.reached) did(`goal:${tab}`);
});
on('champion', ({ by }: { by: string }) => did(`champion:${by}`));

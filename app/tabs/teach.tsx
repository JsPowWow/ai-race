// Вкладка «Я учу» (урок 1): ездишь сам — заезды записываются, мозг учится повторять за тобой.
// Панель справа и полоска под трассой — на @reely/dommy (#20): «Мои заезды» и обучение (teach-runs, teach-learn),
// блок «Мозг» с «Историей» и «Мозг под микроскопом» (network-editor). Трасса — холст: машину двигает
// и рисует кадровый цикл (frame), он же учит мозг по эпохе за кадр.
import { mount, signal, effect } from '@reely/dommy';
import { isPlainObject } from '@reely/basics';
import { size, listen } from '@reely/dommy-kit';
import { DRIVE_TRACKS, type Track } from '../../engine/world/track.ts';
import { Car, CAR, carReport, kmh, SOFT_BUMPS } from '../../engine/world/car.ts';
import type { CarStatus } from '../../engine/world/car.ts';
import { sampleOf, worthLearning, DROP_BEFORE_CRASH } from '../../engine/learn/imitation.ts';
import type { Sample } from '../../engine/learn/imitation.ts';
import { cssColor } from '../../engine/draw/render.ts';
import { state, thinkFn, on, emit } from '../state.ts';
import { runs, addRun, type RunStatus } from '../runs.ts';
import { steerWith, applyKeys, buzz } from '../manual-drive.ts';
import { drawRide, trafficOn, setHud, lapText, showBanner, bumpBanner } from '../stage.ts';
import { field, isTyping, phone } from '../ui.ts';
import { stored } from '../storage.ts';
import { secs, pct, plural } from '../format.ts';
import { element } from '../dom.ts';
import { onLook } from '../look.ts';
import { BrainLibrary } from '../components/brain-library.tsx';
import { DriveBar } from './teach-toolbar.tsx';
import type { Mode } from './teach-toolbar.tsx';
import { Runs } from './teach-runs.tsx';
import { trainStep, redrawLoss, lessonTrack, duel } from './teach-learn.tsx';
import { createMicroscope } from './network-editor.tsx';
import { Tries, TakeShortcut } from '../components/tries.tsx';
import { makeGhost, stepGhost, ghostGap, type Ghost } from './teach-ghost.ts';
import { controlNames } from '../variants.ts';
import { SoundSwitch, hearRide } from '../components/sound-switch.tsx';
import { ViewSwitch, cockpitOn, cockpitTip } from '../components/view-switch.tsx';
import { aimStick } from '../joystick.ts';
import { TILT } from '../../engine/core/tilt.ts';

/** После финиша или аварии машина постоит столько (мс) — видно, чем кончилось, — и поедет заново */
const RESTART_DELAY = 1100;
/** Доехал — пауза подольше: финиш — главная награда урока, её надо успеть увидеть */
const FINISH_DELAY = 2600;

const mode = signal<Mode>('me');
let track: Track;
let car: Car;
/** Кто едет рядом полупрозрачным: мозг, пока рулишь ты, или твой лучший заезд, пока рулит мозг */
let ghost: Ghost | null = null;
let restartAt = 0;
let recording: Sample[] | null = null; // идущий заезд — начинается, как только машина тронулась
/** До какого тика табло пишет «газ отпущен»: помощник включается и выключается у порога скорости — надпись не мигает */
let easedTill = 0;
/** Сколько раз уже показали «газ отпущен»: с клавиатуры руль всегда до упора — после пары раз подсказка только мешает */
let easeHints = 0;
/** С какого тика идёт нынешний случай: надпись висит не дольше двух секунд — дальше и так понятно */
let easeFrom = 0;
const EASE_HINTS = 3;
/** Круги заезда: сколько проехано и на каком тике начат нынешний — на черте табло скажет время круга */
let laps = { done: 0, from: 0 };
/** Машины не наложены друг на друга: дальше длины кузова */
const apart = (a: Car, b: Car) => Math.hypot(a.x - b.x, a.y - b.y) > CAR.length;
/**
 * Длинные трассы — для езды руками: разбился — машина через секунду снова на дороге, там же, а время идёт дальше.
 * Иначе после аварии на втором круге «Шоссе» пришлось бы ехать всё заново. R — всё равно на старт
 */
const recovers = (): boolean => mode.peek() === 'me' && DRIVE_TRACKS.some((t) => t.id === track.id);

/** Твой лучший круг на каждой трассе, в тиках — помним в браузере: рекорд есть ради чего бить и завтра */
const bestLaps = stored<Record<string, number>>('bestLaps', {},
  (v): v is Record<string, number> => isPlainObject(v) && Object.values(v).every((x) => Number.isFinite(x)));

const microscope = createMicroscope({
  inputs: () => car?.lastInputs ?? null,
  onEdit: () => (mode.peek() === 'brain' ? resetCar() : setMode('brain')), // поправил вес — смотри, как мозг едет теперь
});

mount(element('#teachView'), () => {
  // табло над трассой не должно залезать под кнопки справа: оставляем ему место слева от них (CSS берёт --switch-w)
  const box = size(element('#teachView'));
  effect(() => element('#viewport').style.setProperty('--switch-w', `${Math.ceil(box.value.width)}px`));
  return (
    <>
      <TakeShortcut source="teach" className="view-btn take-now" />
      <button className="view-btn" id="dSeat" title="Кто рулит: ты или мозг"
        aria={{ ariaLabel: 'Едет мозг', ariaPressed: () => mode.value === 'brain' }}
        onClick={() => setMode(mode.peek() === 'brain' ? 'me' : 'brain')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 12v8M12 12 5.5 9M12 12l6.5-3" /></svg>
        <span>Едет мозг</span>
      </button>
      <SoundSwitch id="dSound" /><ViewSwitch id="dView" />
    </>
  );
});
// R — заново, как в гоночных играх: врезался — сразу на старт, не ища кнопку мышью
listen(window, 'keydown', (e) => {
  if (e.code !== 'KeyR' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || state.tab !== 'teach' || isTyping(e.target)) return;
  e.preventDefault();
  resetCar();
});
mount(element('#teachToolbar'), () => <DriveBar mode={() => mode.value} onMode={setMode} onRestart={resetCar} />);
mount(element('#teachTries'), () => (
  <Tries source="teach" empty="Научи мозг на своих заездах: новый вариант проедет контрольный заезд против твоего мозга, и будет видно, стал ли он лучше."
    control={controlNames} duel={duel} />
));
mount(element('#teachPanel'), () => (
  <>
    <h2 className="parts-title">Заезды и мозг</h2>
    <Runs />
    <section className="block library"><BrainLibrary /></section>
    <microscope.View />
  </>
));

export const teachTab = {
  enter() {
    resetCar();
  },
  frame() {
    const learned = trainStep();
    if (learned) {
      if (learned.taken) setMode('brain'); // поехал новый мозг — смотри, как он едет
      showBanner(learned.text, 4200);
    }
    drive();
    microscope.frame(!car.done && car.ticks > 0);
  },
};

// облик поменялся — схема сети и график ошибки перерисовываются (на скрытой вкладке холсты без размера — ждём)
onLook(() => {
  if (state.tab !== 'teach') return;
  redrawLoss();
});

// ── машина ──

/** Шаг машины и кадр трассы */
function drive(): void {
  let traffic = trafficOn(track, car.ticks);
  // рулишь сам — нажатое попадает в машину с помощником газа: руль до упора на скорости — газ отпущен
  if (mode.peek() === 'me' && !car.done && applyKeys(car.speed)) {
    if (car.ticks >= easedTill) { easeHints++; easeFrom = car.ticks; } // новый случай, а не тот же поворот
    if (easeHints <= EASE_HINTS) easedTill = car.ticks + 45;
  }
  // и машина ждёт на старте, пока не нажмёшь что-нибудь: иначе заглохнет, пока тянешься к клавишам
  const c = car.controls;
  const waiting = mode.peek() === 'me' && car.ticks === 0 && !(c.gas || c.brake || c.left || c.right);
  if (car.done) {
    if (!restartAt) {
      restartAt = performance.now() + (car.status === 'finished' ? FINISH_DELAY : RESTART_DELAY);
      finishRun();
    } else if (performance.now() > restartAt) {
      // на длинной трассе — обратно на дорогу (нет места — ждём, пока поток проедет), иначе на старт
      if (car.status === 'crashed' && recovers()) {
        if (car.recover(track, traffic)) restartAt = 0;
      } else resetCar();
    }
  } else if (!waiting) {
    const byBrain = mode.peek() === 'brain';
    const bumps = car.bumps;
    car.step(track, Infinity, traffic);
    stepGhost(ghost, track, traffic, car); // с тем же трафиком, что видела твоя машина на этом тике
    if (car.bumps > bumps) bumped(byBrain);
    else if (!byBrain) record();
    lapSplit();
    traffic = trafficOn(track, car.ticks);
  }
  const me = mode.peek() === 'me';
  const color = me ? state.profile.color : cssColor('--brain'); // едет мозг — машина синяя, цвета мозга
  drawRide(track, {
    me: { car, color, body: state.profile.body }, traffic, tick: car.ticks,
    // подпись — только когда призрак отъехал: на старте он стоит ровно на твоей машине, и «мозг» висел бы над тобой
    ghost: ghost && { car: ghost.car, color: ghost.color(), alpha: 0.4, label: apart(ghost.car, car) ? ghost.label : undefined },
  }, cockpitOn() ? 'cockpit' : 'top');
  // стик: из машины «вперёд» — всегда вверх по экрану; сверху — куда машина смотрит на экране (пол сжат по высоте)
  aimStick(cockpitOn() ? null : Math.atan2(Math.sin(car.angle) * TILT, Math.cos(car.angle)), waiting);
  hearRide(car, [...(traffic ?? []), ...(ghost ? [{ x: ghost.car.x, y: ghost.car.y, speed: ghost.car.speed, loud: 0.6 }] : [])]);
  setHud([
    me ? (recording ? `<b class="rec">запись</b> ${recording.length}` : 'рулишь <b class="word">ты</b>') : 'рулит <b class="word">мозг</b>',
    // из машины — спидометр; встал — 0, а не скорость удара. На телефоне табло в одну строку: дорога впереди важнее
    !cockpitOn() && !phone.value && field('скорость', `${kmh(car.done ? 0 : car.speed)} км/ч`),
    lapText(track, car.bestS),
    !phone.value && field('пройдено', pct(carReport(car, track).progressPct)),
    field('время', secs(car.ticks + car.penaltyTicks)),
    car.bumps > 0 && field('удары', `${car.bumps}`),
    ghostGap(ghost),
    car.ticks < easedTill && car.ticks - easeFrom < 120 && '<b class="word">газ отпущен</b> — руль до упора',
  ]);
}

/** Пересёк черту, а заезд ещё не кончился — время круга на табло, лучший круг — с пометкой */
function lapSplit(): void {
  const done = Math.floor(car.bestS / track.lap);
  if (done <= laps.done) return;
  const time = car.ticks - laps.from;
  laps = { done, from: car.ticks };
  // рекорд — только за твои круги: мозг едет сам, его круг тебе не в зачёт. Последний круг тоже считается
  const mine = mode.peek() === 'me';
  const best = mine ? bestLaps.peek()[track.id] : undefined;
  const record = mine && (best === undefined || time < best);
  if (record) bestLaps.update((all) => ({ ...all, [track.id]: time }));
  if (mine) emit('did', 'teach:lap'); // значок «Первый круг»
  if (car.done || done >= track.laps) return; // последний круг — это финиш, у него свой праздник
  const delta = best === undefined || record ? '' : ` · лучший ${secs(best)}`;
  showBanner(`${secs(time)}${record && best !== undefined ? ' — лучший круг!' : delta}`, 2200, `Круг ${done}`);
}

/** Машина на старт. Недоеханный заезд записываем как «прервал» */
function resetCar(): void {
  if (recording && car && !car.done) finishRun({ interrupted: true });
  track = lessonTrack();
  const byBrain = mode.peek() === 'brain' && state.champion;
  car = new Car(track, { ...(byBrain ? { brain: state.champion, think: thinkFn() } : {}), sensors: state.config.sensors, bumps: SOFT_BUMPS });
  ghost = makeGhost(track, mode.peek() === 'brain');
  restartAt = 0;
  easedTill = 0;
  laps = { done: 0, from: 0 };
  recording = null;
  steerWith(mode.peek() === 'me' ? car.controls : null, { onTouch: () => setMode('me') }); // тронул пульт — рулишь ты
}

function setMode(next: Mode): void {
  if (next === 'brain' && !state.champion) {
    showBanner('Мозга пока нет: запиши пару заездов и нажми «Учить на заездах» — или поправь веса в «Мозге под микроскопом»', 3200);
    next = 'me';
  }
  mode.value = next;
  // на другой вкладке машину не трогаем: там рулить руками нельзя (steerWith), а вернёмся — enter() поставит её заново
  if (state.tab === 'teach') resetCar();
}

// ── запись: заезд начинается, когда машина тронулась, и заканчивается финишем или аварией ──

/**
 * Удар — не конец заезда: машина теряет скорость, к времени +2 с. Секунду перед ударом мозг не учит —
 * как перед аварией: это и есть ошибка
 */
function bumped(byBrain: boolean): void {
  if (!byBrain) {
    recording?.splice(-DROP_BEFORE_CRASH);
    buzz();
  }
  bumpBanner(car, SOFT_BUMPS);
}

function record(): void {
  const sample = sampleOf(car);
  if (!worthLearning(sample)) return; // стоишь и ничего не жмёшь — не учим
  recording ??= [];
  recording.push(sample);
}

const RESULT_TEXT: Partial<Record<CarStatus, string>> = { crashed: 'Авария!', stalled: 'Заглох.', timeout: 'Время вышло.' };

function finishRun({ interrupted = false } = {}): void {
  const status: RunStatus = interrupted || car.status === 'driving' ? 'stopped' : car.status;
  // лучший прежний финиш на этой трассе с тем же трафиком — до того, как этот заезд попадёт в список
  const best = Math.min(...runs.filter((r) => r.status === 'finished' && r.trackName === track.name && r.traffic === state.drive.traffic).map((r) => r.ticks));
  const saved = recording ? addRun(recording, {
    trackName: track.name, traffic: state.drive.traffic, status,
    progressPct: carReport(car, track).progressPct, ticks: car.finishTick ?? car.ticks, // время — со штрафом за удары
  }) : null;
  recording = null;
  if (saved && typeof saved !== 'string' && runs.filter((r) => r.status === 'finished').length >= 2) emit('did', 'runs'); // 2 чистых заезда — шаг 1 урока
  if (interrupted) return;
  if (car.status === 'crashed' && mode.peek() === 'me') buzz();
  const finished = car.status === 'finished';
  if (finished && !car.bumps && mode.peek() === 'me') emit('did', 'teach:clean'); // значок «Ни царапины»
  const time = secs(car.finishTick ?? car.ticks);
  const record = finished && mode.peek() === 'me' && Number.isFinite(best) && (car.finishTick ?? car.ticks) < best;
  const head = !finished ? RESULT_TEXT[car.status] ?? ''
    : mode.peek() === 'brain' ? `Мозг доехал сам! ${time}`
    : `Финиш! ${time}${record ? ' · Новый рекорд!' : ''}`;
  const examples = (n: number) => `${n} ${plural(n, 'пример', 'примера', 'примеров')}`;
  // после аварии последнюю секунду не учим (keptFromRun) — поэтому примеров меньше, чем было «запись N» на табло
  const cut = car.status === 'crashed' ? ' — секунду перед аварией мозг не увидит' : '';
  const back = car.status === 'crashed' && recovers() ? 'Сейчас вернём на дорогу, R — на старт.' : '';
  // едем дальше — хватит короткой пометки; «не записан» тут только сбил бы с толку: заезд ведь продолжается
  const note = !saved ? '' : typeof saved === 'string' ? (back ? '' : saved)
    : back ? `Записано ${examples(saved.packed.length)}.` : `Заезд записан: ${examples(saved.packed.length)}${cut}`;
  // мозг разбился или заглох — это не «сломался», а «такого не видел»: подсказываем, что с этим делать (шаг 3 урока)
  const brainTip = mode.peek() !== 'brain' || finished ? ''
    : car.status === 'stalled' ? 'Мозг не знает, что тут делать: в твоих заездах такого не было. Прокатись здесь сам плавно и снова «Учить на заездах».'
    : car.status === 'crashed' ? 'Такого места в твоих заездах, видно, не было — мозг умеет только то, что видел. Подъедь сюда сам, проедь чисто и снова «Учить на заездах».' : '';
  const tip = car.status === 'crashed' && mode.peek() === 'me' ? cockpitTip() : brainTip;
  showBanner([back, note, tip].filter(Boolean).join(' '), (finished ? FINISH_DELAY : RESTART_DELAY) + (tip ? 3000 : 400), head, finished ? 'finish' : '');
}

// ── реакция на перемены ──

on('config', () => {
  microscope.reset();
  if (state.tab !== 'teach') return;
  resetCar(); // другие глаза — другая машина
});
on('champion', ({ by }: { by: string }) => {
  if (state.tab !== 'teach' || by === 'editor') return;
  if (mode.peek() === 'brain') resetCar(); // поехал новый мозг
  microscope.reset(); // у нового мозга другие веса — прежний выбор и ползунки не про него
});
// Пересели в другую машину: недоеханный заезд был записан прежней — новой он не пригодится
on('car', () => (recording = null));
on('reset', () => {
  microscope.reset();
  if (mode.peek() === 'brain') setMode('me');
});

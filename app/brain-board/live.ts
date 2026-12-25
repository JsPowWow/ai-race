// Живое табло мозга в свёрнутом блоке <details>: «Мозг лидера» роя и табло «Профиля».
// Каждый кадр вкладка отдаёт мозг и то, что машина видит, а табло пересчитывает ход мысли и рисует его.
import type { Brain } from '../../engine/net/brain.ts';
import type { Think } from '../../engine/world/car.ts';
import { live } from '../student-code.ts';
import { element } from '../dom.ts';
import { phone } from '../ui.ts';
import { onLook } from '../look.ts';
import { isString } from '@reely/basics';
import { createBrainBoard, type BrainBoard, type PickedNeuron } from './board.ts';
import { SMOOTH, ANY_ACT } from './formula.ts';

/** Что показать: мозг, его входы и как он думает (thinkId — вариант из think.js: от него зависит подпись выходов) */
export type Thought = { brain: Brain; inputs: number[]; think: Think; thinkId: string };

export type LiveBrain = {
  /** Блок раскрыт? Свёрнутое табло не считаем и не рисуем */
  isOpen(): boolean;
  /** Кадр табло. running = false — пауза: импульсы стоят, как на стоп-кадре */
  show(thought: Thought, running?: boolean): void;
  /** Обвести нейрон (null — снять) */
  pick(sel: PickedNeuron | null, marks?: readonly number[]): void;
  /** Что посчитал каждый слой на последнем кадре (null — ещё не показывали) */
  trace(): readonly (readonly number[])[] | null;
};

type Where<T> = string | T;
/** Селектор из разметки или уже готовый элемент (блок, который нарисовал компонент) */
const find = <T extends Element>(x: Where<T>): T => (isString(x) ? element<T>(x) : x);

type LiveOptions = {
  fold: Where<HTMLDetailsElement>; canvas: Where<HTMLCanvasElement>; card: Where<HTMLElement>;
  /** щелчок по нейрону — см. createBrainBoard */
  onPick?: ((hit: PickedNeuron) => void) | null;
  /** свернуть на телефоне (по умолчанию да); блок, который и так раскрывают руками, сворачивать нельзя */
  foldOnPhone?: boolean;
};

/** fold — блок <details>; внутри — холст canvas, карточка формулы card и кнопки .zoom */
export function liveBrain({ fold, canvas, card, onPick = null, foldOnPhone = true }: LiveOptions): LiveBrain {
  const details = find(fold);
  // на телефоне табло большое: свёрнуто, чтобы кнопки и настройки были ближе
  if (foldOnPhone && phone.value) details.open = false;
  let board: BrainBoard | null = null;
  let at = performance.now();
  let picked: PickedNeuron | null = null, picks: readonly number[] = [];
  let last: number[][] | null = null;
  onLook(() => board?.readColors());
  return {
    isOpen: () => details.open,
    show({ brain, inputs, think, thinkId }, running = true) {
      const act = thinkId === 'smooth' ? SMOOTH : ANY_ACT;
      board ??= createBrainBoard({ canvas: find(canvas), card: find(card), zoomBar: details.querySelector<HTMLElement>('.zoom'), brain, act, onPick });
      board.setBrain(brain, act);
      board.pick(picked, picks);
      // пересчитать ход мысли на этих входах: feedForward из think.js запишет, что посчитал каждый слой
      const feed = live.think.feedForward;
      feed.lastTrace = null;
      think(inputs, brain);
      const trace = feed.lastTrace as number[][] | null; // TypeScript не знает, что вызов выше его поменял
      const now = performance.now();
      if (trace) board.frame(trace, [], running ? (now - at) / 1000 : 0);
      last = trace;
      at = now;
    },
    pick(sel, marks = []) { picked = sel; picks = marks; board?.pick(sel, marks); },
    trace: () => last,
  };
}

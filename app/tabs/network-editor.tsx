// «Мозг под микроскопом» на вкладке «Я учу»: то же живое табло, что у «Мозга лидера» и в «Профиле»,
// только нейрон на нём можно выбрать щелчком — и поправить руками его порог и самые сильные входы.
// Табло рисует кадр вкладки (frame), подписи и ползунки — компонент dommy.
import { For, Show, signal } from '@reely/dommy';
import { createBrain, OUTPUT_LABELS, inputLabel } from '../../engine/net/brain.ts';
import type { Brain } from '../../engine/net/brain.ts';
import { mulberry32 } from '../../engine/core/utils.ts';
import { state, sizesOf, setChampion, thinkFn } from '../state.ts';
import { remember } from '../library.ts';
import { liveBrain, type LiveBrain } from '../brain-board/live.ts';
import type { PickedNeuron } from '../brain-board/board.ts';

/** Сколько входов выбранного нейрона показать ползунками: самые сильные, остальные видно на табло */
const TOP = 4;

type MicroscopeOptions = {
  /** Что машина видит сейчас (null — ещё не ехала): табло показывает, что мозг нажал бы на этих входах */
  inputs: () => number[] | null;
  /** Вес поправили руками — мозг стал другим */
  onEdit: () => void;
};

/** Ползунок: вход from нейрона (или его порог — from = 'bias'); mark — номерок, тот же стоит у кружка на табло */
type Knob = { from: number | 'bias'; name: string; mark?: number };

/** Блок «Мозг под микроскопом»: View — сам блок, frame() — кадр табло, reset() — забыть выбор (другая форма сети) */
export function createMicroscope({ inputs, onEdit }: MicroscopeOptions) {
  let details: HTMLDetailsElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let card: HTMLElement | null = null;
  let board: LiveBrain | null = null;
  let preview: Brain | null = null; // случайная сеть, пока своего мозга нет
  const open = signal(false); // свёрнут, пока не раскроют: схема — для тех, кому интересно
  const note = signal('');
  const picked = signal<PickedNeuron | null>(null);
  const knobs = signal<Knob[]>([]); // порядок замораживаем при выборе: тянешь ползунок — строки не прыгают
  const title = signal('');
  const explain = signal('');
  const version = signal(0); // правка или новый мозг: ползунки перечитывают веса

  /** Какой мозг показываем: текущий, а пока его нет — случайный (его тоже можно править) */
  function shownBrain(): Brain {
    if (state.champion) return state.champion;
    preview ??= createBrain(sizesOf(), mulberry32(7));
    return preview;
  }

  /** Кадр табло: running — машина едет (импульсы бегут), иначе стоп-кадр */
  function frame(running: boolean): void {
    note.value = noteText();
    if (!details || !canvas || !card || !open.peek()) return; // свёрнутый — не считаем и не рисуем
    board ??= liveBrain({ fold: details, canvas, card, onPick: choose, foldOnPhone: false });
    const brain = shownBrain();
    const seen = inputs() ?? new Array<number>(brain.layers[0].weights.length).fill(0);
    board.show({ brain, inputs: seen, think: thinkFn(), thinkId: state.config.think }, running);
  }

  // ── выбор нейрона ──

  function choose(hit: PickedNeuron): void {
    const brain = shownBrain();
    const layer = brain.layers[hit.k - 1];
    if (!layer) return;
    picked.value = hit;
    const strong = layer.weights.map((row, from) => ({ from, w: Math.abs(row[hit.i] ?? 0) }))
      .filter((x) => x.w > 0).sort((a, b) => b.w - a.w).slice(0, TOP);
    board?.pick(hit, strong.map((x) => x.from));
    knobs.value = [...strong.map(({ from }, n) => ({ from, name: nodeName(brain, hit.k - 1, from), mark: n + 1 })), { from: 'bias', name: 'Порог' }];
    title.value = `«${nodeName(brain, hit.k, hit.i)}»: от чего зависит`;
    explain.value = neuronText(brain, hit, strong.length);
  }

  // ── правка ──

  /** Первая правка после обучения: сперва отложим мозг целым в «Историю», чтобы можно было вернуть.
   *  Дальше мозг уже «поправлен руками» — следующие правки той же серии в «Историю» не кладём */
  function beforeEdit(): void {
    if (state.champion && !state.handEdited) remember();
  }

  /** Правка руками превращает показанную сеть в «мой мозг» */
  function commit(brain: Brain): void {
    setChampion(brain, { by: 'editor', handEdited: true });
    if (brain === preview) preview = null;
    version.update((v) => v + 1);
    onEdit();
  }

  function read(knob: Knob): number {
    const sel = picked.peek(), layer = sel && shownBrain().layers[sel.k - 1];
    if (!sel || !layer) return 0;
    return (knob.from === 'bias' ? layer.biases[sel.i] : layer.weights[knob.from]?.[sel.i]) ?? 0;
  }

  function setKnob(knob: Knob, value: number): void {
    const sel = picked.peek(), brain = shownBrain(), layer = sel && brain.layers[sel.k - 1];
    if (!sel || !layer) return;
    beforeEdit();
    if (knob.from === 'bias') layer.biases[sel.i] = value;
    else layer.weights[knob.from][sel.i] = value;
    explain.value = knobText(brain, sel, knob, value, board?.trace() ?? null);
    commit(brain);
  }

  function zeroAll(): void {
    const brain = shownBrain();
    beforeEdit();
    for (const layer of brain.layers) {
      layer.biases.fill(0);
      for (const row of layer.weights) row.fill(0);
    }
    commit(brain);
  }

  function randomAll(): void {
    const brain = shownBrain();
    beforeEdit();
    const fresh = createBrain(sizesOf());
    brain.layers.forEach((layer, k) => Object.assign(layer, fresh.layers[k]));
    commit(brain);
  }

  function View(): Node {
    return (
      <details className="block brain-fold microscope" open={open} elementRef={(el) => (details = el)} onToggle={(e) => {
        open.value = e.currentTarget.open;
      }}>
        <summary><h2>Мозг под микроскопом</h2></summary>
        <p className="hint" id="netNote">{note}</p>
        <div className="brain-board">
          <div className="brain-board-bar">
            <span>Табло мозга</span>
            <div className="zoom" role="group" aria={{ ariaLabel: 'Масштаб табло' }} />
          </div>
          <div className="brain-board-screen">
            <canvas id="netCanvas" elementRef={(el) => (canvas = el)}
              aria={{ ariaLabel: 'Схема нейросети: нажми нейрон или кнопку пульта, чтобы поменять его веса' }} />
            <div className="formula" hidden elementRef={(el) => (card = el)} />
          </div>
        </div>
        <div className="wedit" id="wEdit">
          <p id="wLabel" className="hint" hidden={() => !!picked.value}>
            Нажми на нейрон или кнопку пульта — например «Газ»: увидишь, от чего он зависит, и сможешь поправить руками.
          </p>
          <div className="wknobs" id="wRow" hidden={() => !picked.value}>
            <h3 id="wName">{title}</h3>
            <For each={knobs} by={(k) => String(k.from)}>
              {(knob) => {
                const id = knob().from === 'bias' ? 'wBias' : `wIn${String(knob().from)}`;
                const now = () => (version.value, picked.value, read(knob()));
                return (
                  <div className="field">
                    <label htmlFor={id}>
                      <Show when={() => knob().mark}>{(n) => <span className="mark" aria-hidden="true">{() => String(n())}</span>}</Show>
                      {() => knob().name}
                    </label>
                    <input type="range" id={id} min="-2" max="2" step="0.01" value={() => String(now())}
                      onInput={(e) => setKnob(knob(), +e.currentTarget.value)} />
                    <output id={`${id}Out`} className={() => (now() < 0 ? 'neg' : 'pos')}>{() => fixed(now())}</output>
                  </div>
                );
              }}
            </For>
          </div>
          <p className="hint" id="wExplain" hidden={() => !picked.value}>{explain}</p>
          <div className="row">
            <button className="btn small" id="wZero" onClick={zeroAll}>Все веса в ноль</button>
            <button className="btn small" id="wRandom" onClick={randomAll}>Случайные веса</button>
          </div>
        </div>
      </details>
    );
  }

  return {
    View,
    frame,
    /** Форма сети или мозг поменялись — старый выбор больше не годится */
    reset(): void {
      preview = null;
      picked.value = null;
      knobs.value = [];
      board?.pick(null);
      version.update((v) => v + 1);
    },
  };
}

function noteText(): string {
  if (!state.champion) return 'Пока мозга нет — это случайные веса. Поменяй любой вес, и он станет твоим мозгом. Или обучи его на своих заездах.';
  if (state.handEdited) return 'Мозг поправлен руками. Рой на «Учится само» продолжит с него.';
  return 'Горит то, что мозг видит и жмёт: когда рулишь ты — что нажал бы он на твоём месте. Наведи на нейрон — формула.';
}

// ── подписи ──

const fixed = (x: number) => (Math.round(x * 100) / 100).toFixed(2);

/** Имя нейрона: s1…sN, v, s1′…sN′, зн, m1…m3 на входе, н1.2 внутри, «Газ»… и заметки на выходе */
function nodeName(brain: Brain, level: number, index: number): string {
  if (level === 0) return inputLabel(brain.layers[0].weights.length, index);
  if (level === brain.layers.length) return OUTPUT_LABELS[index];
  return `н${level}.${index + 1}`;
}

/** Что делает нейрон — одной фразой: от кого он загорается и кто ему мешает */
function neuronText(brain: Brain, sel: PickedNeuron, shown: number): string {
  const layer = brain.layers[sel.k - 1], name = nodeName(brain, sel.k, sel.i);
  const top = layer.weights.map((row, from) => ({ from, w: row[sel.i] ?? 0 }))
    .filter((x) => Math.abs(x.w) >= 0.05).sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, TOP);
  const list = (sign: number) => top.filter((x) => Math.sign(x.w) === sign).map((x) => nodeName(brain, sel.k - 1, x.from)).join(', ');
  const push = list(1), stop = list(-1);
  const parts = [
    `«${name}» складывает входы, каждый умножен на свой вес, и срабатывает, когда сумма больше порога.`,
    push && `Толкают сильнее всего: ${push}.`,
    stop && `Мешают: ${stop}.`,
    layer.weights.length > shown && 'Остальные входы слабее — на табло они тонкие.',
  ];
  return parts.filter(Boolean).join(' ');
}

/** Что значит вес, который сейчас тянут */
function knobText(brain: Brain, sel: PickedNeuron, knob: Knob, value: number, trace: readonly (readonly number[])[] | null): string {
  const to = nodeName(brain, sel.k, sel.i);
  if (knob.from === 'bias') {
    return `Порог ${fixed(value)}: ` + (value < 0 ? `ниже нуля — «${to}» срабатывает даже в тишине.` : `чем выше, тем труднее «${to}» сработать.`);
  }
  const from = knob.name, input = trace?.[sel.k - 1]?.[knob.from];
  const now = input === undefined ? '' : ` Сейчас: ${fixed(input)} × ${fixed(value)} = ${fixed(input * value)}.`;
  const meaning = Math.abs(value) < 0.05
    ? `Связи почти нет: «${from}» не влияет на «${to}».`
    : value > 0
      ? `Чем сильнее сигнал «${from}», тем сильнее он толкает «${to}» сработать.`
      : `Сигнал «${from}» мешает «${to}» сработать.`;
  return meaning + now;
}

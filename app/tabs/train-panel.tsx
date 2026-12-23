// Панель «Учится само» справа: рецепт, поколение, соперники, «Машина времени», мозг с «Историей» и рекорды роя.
// Как растёт рой (график) — под трассой, app/tabs/train-growth.tsx.
import { For, Show } from '@reely/dommy';
import { cloneBrain, checkBrain } from '../../engine/net/brain.ts';
import { sizesOf } from '../state.ts';
import { setBrain } from '../library.ts';
import { showBanner } from '../stage.ts';
import { secs, pct, num } from '../format.ts';
import { BrainLibrary } from '../components/brain-library.tsx';
import { ErrorNote } from '../components/error-note.tsx';
import { train, setTrain } from './train-settings.ts';
import { results, pickedCars, clearPicked, errorText, currentSwarm, trackForGeneration, mutationId, OWN_MUTATION } from './train-swarm.ts';
import { MILESTONES, moments, startReplay, stopReplay, currentReplay, type Latest } from './train-timeline.ts';
import type { HallEntry } from '../state.ts';
import { Recipe } from './train-recipe.tsx';
import { Rivals } from './train-rivals.tsx';
import { element } from '../dom.ts';

// ── поколение ──

type SliderProps = { id: string; label: string; min: number; max: number; step: number; value: () => number; format: (v: number) => string; set: (v: number) => void };

function Slider({ id, label, min, max, step, value, format, set }: SliderProps): Node {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input type="range" id={id} min={String(min)} max={String(max)} step={String(step)} value={() => String(value())}
        onInput={(e) => set(+e.currentTarget.value)} />
      <output id={`${id}Out`}>{() => format(value())}</output>
    </div>
  );
}

/** Что значит «сила мутации» — у выбранного способа «Как меняем детей» */
function rateHint(): string {
  const id = mutationId(train().mutation);
  if (id === 'noise') return 'Сила мутации — насколько сильно встряхиваем все числа ребёнка.';
  if (id === OWN_MUTATION) return 'Сила мутации — число rate, которое получает твой mutate() из mutate.js.';
  return 'Сила мутации — какая доля чисел у ребёнка сдвигается: 0,1 — каждое десятое.';
}

function pickedText(): string {
  if (train().parents === 1) return 'Выбрана машина вручную: она станет родителем следующего поколения.';
  const n = pickedCars().length;
  return `Выбрано вручную: ${n} из 2. ${n === 2 ? 'Эти двое станут родителями.' : 'Второго родителя возьмём лучшего по фитнесу — или щёлкни ещё одну машину.'}`;
}

function Generation(): Node {
  return (
    <section className="block">
      <h2>Поколение</h2>
      <Slider id="tPop" label="Машин" min={10} max={300} step={10} value={() => train().population} format={String}
        set={(v) => setTrain('population', v)} />
      <Slider id="tRate" label="Сила мутации" min={0} max={0.5} step={0.01} value={() => train().rate} format={(v) => num(v, 2)}
        set={(v) => setTrain('rate', v)} />
      <p className="hint">{rateHint}</p>
      <div className="pending" id="pickedBar" hidden={() => !pickedCars().length}>
        <p id="pickedText">{pickedText}</p>
        <button className="btn small" id="pickedCancel" onClick={clearPicked}>Отменить выбор</button>
      </div>
      <ErrorNote id="tError" text={errorText} />
    </section>
  );
}

// ── машина времени ──

function TimeMachine(): Node {
  // results() — чтобы перечитать снимки в конце поколения; лучший роя сейчас — у самого роя
  const latest = (): Latest => {
    void results();
    const evo = currentSwarm();
    return evo?.parent ? { gen: evo.generation, brain: evo.parent } : null;
  };
  const list = () => moments(results().timeline, latest());
  const toggle = () => {
    if (currentReplay()) return stopReplay();
    startReplay(trackForGeneration(0), latest());
    element('.stage').scrollIntoView({ block: 'start' }); // панель длинная: заезд — на трассе, её надо видеть
  };
  return (
    <section className="block" id="timeMachine">
      <h2>Машина времени</h2>
      <p className="hint">
        Лучшие роя из разных поколений едут вместе по трассе урока — видно, как рой учился.
        Рой запоминает поколения {MILESTONES.slice(0, 4).join(', ')}, {MILESTONES[4]}…
      </p>
      <Show when={() => list().length > 0} fallback={() => <p className="hint" id="tMomentsEmpty">Нажми «Старт»: первое поколение роя запомнится само.</p>}>
        {() => (
          <ol className="moments" aria={{ ariaLabel: 'Запомненные поколения' }}>
            <For each={list} by={(m) => (m.now ? 'now' : m.gen)}>
              {(m) => <li data-now={() => String(m().now)}>{() => (m().now ? `сейчас · ${m().gen}` : String(m().gen))}</li>}
            </For>
          </ol>
        )}
      </Show>
      <button className="btn" id="tTimeMachine" disabled={() => !currentReplay() && list().length < 2} onClick={toggle}>
        {() => (currentReplay() ? 'Вернуться к рою' : 'Показать заезд')}
      </button>
    </section>
  );
}

// ── рекорды роя ──

function takeRecord(record: HallEntry): void {
  if (checkBrain(record.brain, sizesOf())) return showBanner('Этот мозг от другой архитектуры сети');
  setBrain(cloneBrain(record.brain), { by: 'hall', generation: record.gen });
  showBanner(`Текущий мозг — рекорд поколения ${record.gen}. Прежний — в «Истории»`, 2800);
}

function HallRow({ record }: { record: () => HallEntry }): Node {
  return (
    <li>
      <span>
        <span className="meta">пок. {() => record().gen}</span> · {() => record().trackName} ·{' '}
        <span className="meta">{() => (record().finished ? secs(record().ticks) : pct(record().progressPct))}</span>
      </span>
      <button className="btn small" onClick={() => takeRecord(record())}>Взять</button>
    </li>
  );
}

function Hall(): Node {
  // у рекорда нет своего id: строка — место в списке, а что в ней, строка перечитает сама
  const rows = () => results().hall.map((record, place) => ({ record, place }));
  return (
    <section className="block">
      <h2>Рекорды роя</h2>
      <ol className="hall" id="hall">
        <Show when={() => rows().length > 0} fallback={() => <li className="empty">Здесь появятся рекорды: лучший результат на каждой трассе.</li>}>
          {() => <For each={rows} by={(row) => row.place}>{(row) => <HallRow record={() => row().record} />}</For>}
        </Show>
      </ol>
    </section>
  );
}

/** Панель целиком */
export function TrainPanel(): Node {
  return (
    <>
      <Recipe />
      <Generation />
      <Rivals />
      <TimeMachine />
      <section className="block library"><BrainLibrary /></section>
      <Hall />
    </>
  );
}

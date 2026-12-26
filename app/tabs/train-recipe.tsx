// «Рецепт роя»: на виду — за что хвалим (фитнес) и сила мутации; в «Тонкой настройке» — как меняем детей,
// как думает мозг, сколько родителей и машин.
// Новый рецепт действует со следующего поколения: рой перечитывает его в начале каждого (train-swarm.ts).
import { signal, Show } from '@reely/dommy';
import { isBoolean } from '@reely/basics';
import { stored } from '../storage.ts';
import { num } from '../format.ts';
import { ErrorNote } from '../components/error-note.tsx';
import { FITNESS_PARTS, MUTATIONS } from '../../engine/learn/recipes.ts';
import { state } from '../state.ts';
import { changeShape } from '../library.ts';
import { fromEvents, variants, SHAPE_EVENTS } from '../signals.ts';
import { Seg, Select } from '../components/controls.tsx';
import { train, setTrain } from './train-settings.ts';
import { mutationId, setParents, OWN_MUTATION, pickedCars, clearPicked, errorText } from './train-swarm.ts';

type CheckProps = { id: string; title: string; hint: string; checked: () => boolean; disabled?: () => boolean; toggle: (on: boolean) => void };

/**
 * О какой галочке рассказать. Пояснения под каждой галочкой растягивали колонку на два экрана — теперь одна строка
 * под группой говорит о той галочке, на которую навели, перешли с клавиатуры или которую нажали
 */
const told = signal<{ id: string; hint: string; on: () => boolean } | null>(null);
const DEFAULT_HINT = 'Основа — сколько проехал. Галочки добавляют поправки: что делает каждая и включена ли она, появится здесь, когда наведёшь на неё или нажмёшь «?».';

/** Галочка: пояснение — в общей строке под группой (aria-describedby связывает их для читалки) */
function Check({ id, title, hint, checked, disabled, toggle }: CheckProps): Node {
  const tell = () => (told.value = { id, hint, on: checked });
  return (
    <label className="check" data-told={() => String(told.value?.id === id)} onPointerEnter={tell}>
      <input type="checkbox" checked={checked} disabled={disabled ?? false} aria={{ ariaDescribedby: 'tPartsHint' }}
        onFocus={tell} onChange={(e) => { tell(); toggle(e.currentTarget.checked); }} />
      <b>{title}</b>
      {/* на сенсорном экране «навести» нельзя, а нажать на галочку — значит переключить: «?» только рассказывает */}
      <button type="button" className="check-why" aria={{ ariaLabel: `Что делает «${title}»` }} onClick={(e) => { e.preventDefault(); tell(); }}>?</button>
    </label>
  );
}

/** «Мой вариант» и «Мой код» — из файлов игрока: кнопка сразу открывает файл на вкладке «Код» (data-file ловит app/main.ts) */
function CodeJump({ files }: { files: string[] }): Node {
  return (
    <p className="code-jump">
      {files.map((id) => <button type="button" className="btn small" data-open="code" data-file={id}>Править {id}.js</button>)}
    </p>
  );
}

/** Галочки фитнеса. Порядок частей не важен: поправки всегда идут в порядке FITNESS_PARTS */
function setPart(id: string, on: boolean): void {
  setTrain('parts', Object.keys(FITNESS_PARTS).filter((part) => (part === id ? on : train().parts.includes(part))));
}

function FitnessParts(): Node {
  const own = () => train().ownFitness;
  return (
    <fieldset className="parts">
      <legend>За что хвалим — фитнес</legend>
      <div id="tParts">
        {Object.entries(FITNESS_PARTS).map(([id, part]) => (
          <Check id={id} title={part.title} hint={part.hint} checked={() => train().parts.includes(id)} disabled={own} toggle={(on) => setPart(id, on)} />
        ))}
        <Check id="own" title="Мой вариант" hint="Своя функция fitness из student/fitness.js (вкладка «Код») вместо галочек."
          checked={own} toggle={(on) => setTrain('ownFitness', on)} />
      </div>
      <p className="hint parts-hint" id="tPartsHint" aria={{ ariaLive: 'polite' }}>{() => { const t = told.value; return t ? `${t.on() ? 'Включено' : 'Выключено'}. ${t.hint}` : DEFAULT_HINT; }}</p>
      <Show when={own}><CodeJump files={['fitness']} /></Show>
    </fieldset>
  );
}

/** Встроенные рецепты и «Мой код» — mutate.js и crossover.js игрока (урок 3) */
const OWN_HINT = 'Дети — из твоих mutate() и crossover() (вкладка «Код»): правишь код — со следующего поколения рой учится с ним.';
const MUTATION_CHOICES = [...Object.entries(MUTATIONS).map(([id, { title }]) => ({ id, title })), { id: OWN_MUTATION, title: 'Мой код' }];
const mutationHint = (id: string) => (id === OWN_MUTATION ? OWN_HINT : MUTATIONS[id].hint);

/** Вариант мозга в машине: меняют и здесь, и в «Профиле» */
const think = fromEvents(SHAPE_EVENTS, (): string => state.config.think);
/** Вариант на экране: такого в think.js уже нет — думает «Ступенька» (как thinkVariant() в state.js) */
const shownThink = () => (think() in variants() ? think() : 'step');

/** Форма сети та же — мозг остаётся, меняется только то, как он считает */
const setThink = (id: string) => changeShape({ ...state.config, think: id });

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
  if (id === 'noise') return 'Сила мутации — насколько сильно встряхиваем все числа ребёнка. 0 — дети как родители, 0,5 — хаос, около 0,1 — в самый раз.';
  if (id === OWN_MUTATION) return 'Сила мутации — число rate, которое получает твой mutate() из mutate.js.';
  return 'Сила мутации — какая доля чисел у ребёнка сдвигается: 0,1 — каждое десятое. 0 — ничего нового, 0,5 — хаос.';
}

function pickedText(): string {
  if (train().parents === 1) return 'Выбрана машина вручную: она станет родителем следующего поколения.';
  const n = pickedCars().length;
  return `Выбрано вручную: ${n} из 2. ${n === 2 ? 'Эти двое станут родителями.' : 'Второго родителя возьмём лучшего по фитнесу — или выбери ещё одну машину на трассе.'}`;
}

/** «Тонкая настройка» свёрнута: чтобы рой учился, хватает «За что хвалим» и силы мутации; браузер помнит, раскрыта ли */
const fineOpen = stored('trainFine', false, isBoolean);

/** Рецепт: на виду — за что хвалим и сила мутации, остальное — в «Тонкой настройке» */
export function Recipe(): Node {
  const thinkChoices = () => Object.entries(variants()).map(([id, v]) => ({ id, title: v.title || id }));
  return (
    <section className="block recipe" id="recipe">
      <h2>Рецепт роя</h2>
      <FitnessParts />
      <Slider id="tRate" label="Сила мутации" min={0} max={0.5} step={0.01} value={() => train().rate} format={(v) => num(v, 2)}
        set={(v) => setTrain('rate', v)} />
      <p className="hint">{rateHint}</p>
      <div className="pending" id="pickedBar" hidden={() => !pickedCars().length}>
        <p id="pickedText">{pickedText}</p>
        <button className="btn small" id="pickedCancel" onClick={clearPicked}>Отменить выбор</button>
      </div>
      <ErrorNote id="tError" text={errorText} />
      <details className="fold fine" id="tFine" open={fineOpen} onToggle={(e) => (fineOpen.value = e.currentTarget.open)}>
        <summary>Тонкая настройка</summary>
        <div className="fine-body">
          <div className="field wide">
            <label htmlFor="tMutation">Как меняем детей</label>
            <Select id="tMutation" items={MUTATION_CHOICES} value={() => mutationId(train().mutation)} pick={(id) => setTrain('mutation', id)} />
          </div>
          <p className="hint" id="tMutationHint">{() => mutationHint(mutationId(train().mutation))}</p>
          <Show when={() => mutationId(train().mutation) === OWN_MUTATION}><CodeJump files={['mutate', 'crossover']} /></Show>
          <div className="field wide">
            <label htmlFor="tThink">Как думает мозг</label>
            <Select id="tThink" items={thinkChoices} value={shownThink} pick={setThink} />
          </div>
          <p className="hint" id="tThinkHint">{() => variants()[shownThink()]?.hint ?? ''}</p>
          <div className="field wide">
            <span className="lbl">Родителей</span>
            <Seg label="Сколько родителей" items={[{ id: 1, title: '1' }, { id: 2, title: '2' }]} value={() => train().parents} pick={setParents} />
          </div>
          <p className="hint">Родители — лучшие 10% поколения (или машины, выбранные на трассе): с двумя ребёнок берёт нейроны от обоих (кроссовер), с одним — копия. Лучший едет дальше без изменений, на трассе он № 1.</p>
          <Slider id="tPop" label="Машин" min={10} max={300} step={10} value={() => train().population} format={String}
            set={(v) => setTrain('population', v)} />
          <p className="hint">Больше машин — больше удачных детей за поколение, но поколение дольше. Новый рецепт — со следующего поколения.</p>
        </div>
      </details>
    </section>
  );
}

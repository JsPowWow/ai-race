// «Рецепт роя»: за что хвалим (фитнес), как меняем детей (мутация), как думает мозг и сколько родителей.
// Новый рецепт действует со следующего поколения: рой перечитывает его в начале каждого (train-swarm.ts).
import { signal } from '@reely/dommy';
import { FITNESS_PARTS, MUTATIONS } from '../../engine/learn/recipes.ts';
import { state } from '../state.ts';
import { changeShape } from '../library.ts';
import { fromEvents, variants, SHAPE_EVENTS } from '../signals.ts';
import { Seg, Select } from '../components/controls.tsx';
import { train, setTrain } from './train-settings.ts';
import { mutationId, setParents, OWN_MUTATION } from './train-swarm.ts';

type CheckProps = { id: string; title: string; hint: string; checked: () => boolean; disabled?: () => boolean; toggle: (on: boolean) => void };

/**
 * О какой галочке рассказать. Пояснения под каждой галочкой растягивали колонку на два экрана — теперь одна строка
 * под группой говорит о той галочке, на которую навели, перешли с клавиатуры или которую нажали
 */
const told = signal<{ id: string; hint: string } | null>(null);
const DEFAULT_HINT = 'Основа — сколько проехал. Галочки добавляют поправки: наведи или нажми — расскажу, что делает каждая.';

/** Галочка: пояснение — в общей строке под группой (aria-describedby связывает их для читалки) */
function Check({ id, title, hint, checked, disabled, toggle }: CheckProps): Node {
  const tell = () => (told.value = { id, hint });
  return (
    <label className="check" data-told={() => String(told.value?.id === id)} onPointerEnter={tell}>
      <input type="checkbox" checked={checked} disabled={disabled ?? false} aria={{ ariaDescribedby: 'tPartsHint' }}
        onFocus={tell} onChange={(e) => { tell(); toggle(e.currentTarget.checked); }} />
      <b>{title}</b>
    </label>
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
      <legend>За что хвалим</legend>
      <div id="tParts">
        {Object.entries(FITNESS_PARTS).map(([id, part]) => (
          <Check id={id} title={part.title} hint={part.hint} checked={() => train().parts.includes(id)} disabled={own} toggle={(on) => setPart(id, on)} />
        ))}
        <Check id="own" title="Мой вариант" hint="Своя функция fitness из student/fitness.js (вкладка «Код») вместо галочек."
          checked={own} toggle={(on) => setTrain('ownFitness', on)} />
      </div>
      <p className="hint parts-hint" id="tPartsHint" aria={{ ariaLive: 'polite' }}>{() => told.value?.hint ?? DEFAULT_HINT}</p>
    </fieldset>
  );
}

/** Встроенные рецепты и «Мой код» — mutate.js и crossover.js студента (урок 3) */
const OWN_HINT = 'Дети — из твоих mutate() и crossover() (вкладка «Код»): правишь код — со следующего поколения рой учится с ним.';
const MUTATION_CHOICES = [...Object.entries(MUTATIONS).map(([id, { title }]) => ({ id, title })), { id: OWN_MUTATION, title: 'Мой код: mutate.js и crossover.js' }];
const mutationHint = (id: string) => (id === OWN_MUTATION ? OWN_HINT : MUTATIONS[id].hint);

/** Вариант мозга в машине: меняют и здесь, и в «Профиле» */
const think = fromEvents(SHAPE_EVENTS, (): string => state.config.think);
/** Вариант на экране: такого в think.js уже нет — думает «Ступенька» (как thinkVariant() в state.js) */
const shownThink = () => (think() in variants() ? think() : 'step');

/** Форма сети та же — мозг остаётся, меняется только то, как он считает */
const setThink = (id: string) => changeShape({ ...state.config, think: id });

export function Recipe(): Node {
  const thinkChoices = () => Object.entries(variants()).map(([id, v]) => ({ id, title: v.title || id }));
  return (
    <section className="block recipe">
      <h2>Рецепт роя</h2>
      <FitnessParts />
      <div className="field wide">
        <label htmlFor="tMutation">Как меняем детей</label>
        <Select id="tMutation" items={MUTATION_CHOICES} value={() => mutationId(train().mutation)} pick={(id) => setTrain('mutation', id)} />
      </div>
      <p className="hint" id="tMutationHint">{() => mutationHint(mutationId(train().mutation))}</p>
      <div className="field wide">
        <label htmlFor="tThink">Как думает мозг</label>
        <Select id="tThink" items={thinkChoices} value={shownThink} pick={setThink} />
      </div>
      <p className="hint" id="tThinkHint">{() => variants()[shownThink()]?.hint ?? ''}</p>
      <div className="field wide">
        <span className="lbl">Родителей</span>
        <Seg label="Сколько родителей" items={[{ id: 1, title: '1' }, { id: 2, title: '2' }]} value={() => train().parents} pick={setParents} />
      </div>
      <p className="hint">Родители — лучшие 10% поколения: с двумя ребёнок берёт нейроны от обоих (кроссовер), с одним — копия. Лучший едет дальше без изменений, на трассе он № 1. Новый рецепт — со следующего поколения.</p>
    </section>
  );
}

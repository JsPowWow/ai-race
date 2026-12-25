// Панель «Учится само» справа: рецепт, мозг с «Историей», «Машина времени»; соперники и рекорды роя — свёрнуты.
// Как растёт рой (график) — под трассой, app/tabs/train-growth.tsx.
import { For, Show } from '@reely/dommy';
import { cloneBrain, checkBrain } from '../../engine/net/brain.ts';
import { sizesOf, state } from '../state.ts';
import { propose } from '../variants.ts';
import { showBanner } from '../stage.ts';
import { secs, pct } from '../format.ts';
import { isBoolean } from '@reely/basics';
import { asSaved, stored } from '../storage.ts';
import { BrainLibrary } from '../components/brain-library.tsx';
import { results, currentSwarm, trackForGeneration } from './train-swarm.ts';
import { MILESTONES, moments, startReplay, stopReplay, currentReplay, type Latest } from './train-timeline.ts';
import type { HallEntry } from '../state.ts';
import { Recipe } from './train-recipe.tsx';
import { Rivals } from './train-rivals.tsx';
import { element } from '../dom.ts';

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

/**
 * Рекорд хорош на своей трассе, но не обязательно вообще: «Взять» гонит его на тот же контрольный заезд,
 * что и всех (app/variants.ts), — слабее твоего мозга он его не заменит
 */
function takeRecord(record: HallEntry): void {
  if (checkBrain(record.brain, sizesOf())) return showBanner('Этот мозг от другой архитектуры сети');
  const label = `рекорд пок. ${record.gen}`;
  const attempt = propose({ brain: cloneBrain(record.brain), config: state.config, by: 'train', note: `рекорд роя, поколение ${record.gen}` }, label);
  if (!attempt) {
    // рой сам уже приносил этот мозг на контрольный заезд — повторять незачем
    const yours = JSON.stringify(asSaved(record.brain)) === JSON.stringify(state.champion);
    return showBanner(yours ? `Рекорд поколения ${record.gen} — это и есть твой мозг` : `Рекорд поколения ${record.gen} уже проверен — смотри табло «Рост мозга»`, 2800);
  }
  if (attempt.taken) return showBanner(`Рекорд поколения ${record.gen} теперь твой мозг. Прежний — в «Истории»`, 2800);
  if (attempt.mark === 'better') return showBanner('Рекорд лучше твоего мозга — жми «Взять» на табло «Рост мозга»', 3200);
  showBanner(`Рекорд хорош на трассе «${record.trackName}», а на контрольном ${attempt.mark === 'same' ? 'не лучше' : 'слабее'} твоего мозга — оставили твой`, 3600);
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
      <p className="hint">Лучший на каждой трассе. «Взять» сначала сверит рекорд с твоим мозгом на контрольном заезде.</p>
      <ol className="hall" id="hall">
        <Show when={() => rows().length > 0} fallback={() => <li className="empty">Здесь появятся рекорды: лучший результат на каждой трассе.</li>}>
          {() => <For each={rows} by={(row) => row.place}>{(row) => <HallRow record={() => row().record} />}</For>}
        </Show>
      </ol>
    </section>
  );
}

/** Панель целиком */
/** «Соперники» и «Рекорды роя» — для тех, кому интересно, свёрнуты: учиться рою они не нужны */
const moreOpen = stored('trainMore', false, isBoolean);

export function TrainPanel(): Node {
  return (
    <>
      <Recipe />
      <section className="block library"><BrainLibrary /></section>
      <TimeMachine />
      <details className="block fold fold-group" id="tMore" open={moreOpen} onToggle={(e) => (moreOpen.value = e.currentTarget.open)}>
        <summary><h2>Соперники и рекорды</h2></summary>
        <Rivals />
        <Hall />
      </details>
    </>
  );
}

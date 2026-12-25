// «Как растёт рой» под трассой (#30): итог последнего поколения, график роста в процентах и что меняли в рецепте.
// Раньше этот график лежал пятым блоком справа, ниже первого экрана, и мерил «фитнес 50k» — теперь он рядом
// с трассой и меряет понятное: сколько трассы проехала лучшая и сколько машин роя доехали.
import { For, Show } from '@reely/dommy';
import { drawGrowth, mixedTracks } from '../../engine/draw/netviz.ts';
import { state, type HistoryEntry } from '../state.ts';
import { secs, pct } from '../format.ts';
import { onLook } from '../look.ts';
import { train } from './train-settings.ts';
import { results } from './train-swarm.ts';

let chart: HTMLCanvasElement | null = null;
let drawnHistory: HistoryEntry[] | null = null;
// облик поменялся — график заново (на скрытой вкладке холст без размера — ждём)
onLook(() => state.tab === 'train' && drawSwarmChart(true));

/** Нарисовать график, если пришли новые поколения (force — всё равно: сменились размер или тема). Зовёт кадр вкладки */
export function drawSwarmChart(force = false): void {
  const { history } = results();
  if (!chart || (!force && history === drawnHistory)) return; // в турбо поколений бывает несколько за кадр — рисуем раз
  drawnHistory = history;
  drawGrowth(chart, history);
}

/** Сколько последних перемен рецепта перечислить под графиком */
const CHANGES_SHOWN = 4;

export function Growth(): Node {
  const last = () => results().history.at(-1);
  const mixed = () => mixedTracks(results().history); // «Микс»: линия сглажена, времени нет
  const best = () => {
    const entry = last();
    if (!entry) return '—';
    return entry.finished ? `финиш за ${secs(entry.ticks)}` : `${pct(entry.progressPct)} трассы`;
  };
  // сколько машин ехало в том поколении, а не сколько стоит на ползунке сейчас
  const finishers = () => {
    const entry = last();
    return entry ? `${entry.finishers} из ${entry.population ?? train().population}` : '—';
  };
  // засечки на графике по порядку: номер, поколение, что поменяли; показываем последние
  const changes = () => {
    let n = 0;
    return results().history.flatMap((h) => (h.changed?.length ? [{ n: ++n, gen: h.gen, text: h.changed.join(', ') }] : [])).slice(-CHANGES_SHOWN);
  };
  return (
    <section className="growth" aria={{ ariaLabel: 'Как растёт рой' }}>
      <div className="growth-head">
        <h2>Как растёт рой</h2>
        <dl className="growth-stats">
          <div><dt>Поколений</dt><dd>{() => String(last()?.gen ?? '—')}</dd></div>
          <div><dt>Лучшая</dt><dd id="stBest">{best}</dd></div>
          <div><dt>Доехали</dt><dd id="stFin">{finishers}</dd></div>
        </dl>
      </div>
      {/* до старта график пуст — вместо пустого холста только схема поколения ниже */}
      <canvas id="chart" className="chart growth-chart" hidden={() => !results().history.length} aria={{ ariaLabel: 'Рост роя по поколениям: сколько трассы проехала лучшая машина и сколько машин доехали' }}
        elementRef={(canvas) => (chart = canvas)} />
      <p className="legend" id="chartLegend" hidden={() => !results().history.length}>
        <span className="sw line" />{() => (mixed() ? 'лучшая машина проехала (жирная — в среднем за 5 поколений)' : 'лучшая машина проехала')} <span className="sw bar" />доехали из роя <span className="sw dot" />финиш
        <Show when={() => !mixed() && results().history.some((h) => h.finished)}><span className="sw time" />время финиша (справа, выше — быстрее)</Show>
        <span className="sw mark" />что-то поменял
      </p>
      {/* в «Миксе» «лучшая» скачет вместе с трассой — два рецепта так не сравнить */}
      <Show when={mixed}><p className="hint">В «Миксе» трасса каждое поколение своя, и время скачет вместе с ней. Сравниваешь рецепты — выбери одну трассу.</p></Show>
      <Show when={() => changes().length > 0}>
        {() => (
          <ol className="growth-changes" aria={{ ariaLabel: 'Что меняли в рецепте' }}>
            <For each={changes} by={(c) => c.n}>
              {(c) => <li><b>{() => String(c().n)}</b> пок. {() => String(c().gen)}: {() => c().text}</li>}
            </For>
          </ol>
        )}
      </Show>
    </section>
  );
}

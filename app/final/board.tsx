// Панель финала: таблица (участники → живой порядок этапа → общий зачёт) и итоги с номинациями.
// Участников сотни, поэтому строки — For с ключом «ник»: при обновлении строка остаётся той же,
// меняются только её текст и место в списке, а не вся таблица.
import { emit } from '../state.ts';
import { For, Show, computed, signal, untracked } from '@reely/dommy';
import { STAGES, isSuperfinal, stageLabel } from '../../engine/world/rally.ts';
import { saveFile } from '../download.ts';
import { resultText, toCsv, toJson, toMarkdown } from './export.ts';
import { countStatuses } from './show.ts';
import type { StageReplay } from './show.ts';
import type { StageResult } from '../../engine/world/rally.ts';
import { calc } from './calc.ts';
import type { Calc } from './calc.ts';
import { pool, racers } from './works.ts';
import { stage, replay, watched, boardOrder, query, found, matches, live, boardRows } from './stream.ts';
import type { FinalEntry } from './entries.ts';
import { messageOf } from '@reely/basics';
import { num } from '../format.ts';

const LIVE_ROWS = 10; // в живой таблице — первая десятка (и найденный участник, если он ниже)
const FLAP_ROWS = 40; // табло-флапы у трассы высокие: там — сколько влезет, а не пустые плитки под десяткой

/**
 * Строка участника: place — место (null — мест ещё нет), move — на сколько мест поднялся (+) или опустился (−),
 * value — результат; short — он же коротко, для плиток табло-флапов («54,32», «АВАРИЯ», «87%»)
 */
/** note — мелкая подпись под ником (у первой десятки в итоге — сумма этапов) */
export type RacerLine = { kind: 'racer'; key: string; entry: FinalEntry; place: number | null; move: number; value: string; short: string; note?: string };
/** Ключи служебных строк начинаются с @ — в нике GitHub такого знака не бывает */
export type Line = RacerLine | { kind: 'gap'; key: '@gap' } | { kind: 'empty'; key: '@empty' };
/** flapTitle — заголовок табло-флапов: короткий, на плитки; flapLines — строки для них, если их больше, чем в таблице */
type BoardView = { title: string; flapTitle: string; counts: string; lines: Line[]; flapLines?: Line[] };

const racerLine = (entry: FinalEntry, place: number | null = null, value = '', move = 0, short = value): RacerLine =>
  ({ kind: 'racer', key: entry.id, entry, place, move, value, short });

/** Секунды коротко: 54.321 → «54,3» */
const shortSecs = (s: number, digits = 1) => (Number.isFinite(s) ? num(s, digits) : '—');
/** Сумма этапов на плитки — не длиннее 6 знаков: «335,41», но «1204,3» */
const tileSum = (s: number) => shortSecs(s, s >= 1000 ? 1 : 2);

/** Результат заезда на плитки: время финиша или почему сошёл — не длиннее 6 знаков */
const SHORT_STATUS: Record<string, string> = { crashed: 'АВАРИЯ', stalled: 'ЗАГЛОХ', timeout: 'ВРЕМЯ', hung: 'ЗАВИС', error: 'ОШИБКА' };
function shortResult(result: StageResult | null | undefined): string {
  if (!result) return '—';
  if (result.status === 'finished') return shortSecs((result.finishTick ?? result.ticks) / 60, 2);
  if (result.status === 'crashed' && result.crashedInto !== 'car') return 'БОРДЮР';
  return SHORT_STATUS[result.status] ?? '—';
}

/** До расчёта: просто список участников */
function entrantsView(): BoardView {
  const list = racers();
  return {
    title: 'Участники',
    flapTitle: 'Участники',
    counts: '',
    lines: list.length ? list.map((e) => racerLine(e)) : [{ kind: 'empty', key: '@empty' }],
  };
}

/** Этап идёт: первая десятка по живому порядку */
function liveView(): BoardView {
  const order = boardOrder.value;
  const count = countStatuses(order);
  const line = (i: number): RacerLine => {
    const { car, row } = order[i];
    if (car.status === 'driving') return racerLine(row.entry, i + 1, `${Math.floor(car.progress * 100)}%`);
    return racerLine(row.entry, i + 1, resultText(row.result), 0, shortResult(row.result));
  };
  const foundId = found()?.id;
  const foundAt = foundId ? order.findIndex((x) => x.row.entry.id === foundId) : -1;
  const top = (n: number): Line[] => {
    const lines: Line[] = order.slice(0, n).map((_, i) => line(i));
    if (foundAt >= n) lines.push({ kind: 'gap', key: '@gap' }, line(foundAt));
    return lines;
  };
  const flapLines = top(FLAP_ROWS);
  const lines = flapLines.length > LIVE_ROWS ? top(LIVE_ROWS) : flapLines;
  return {
    flapLines,
    title: `${stageLabel(stage.value)} · live`,
    flapTitle: `${stageLabel(stage.value)} · в пути`,
    counts: `На трассе ${count.driving} · финиш ${count.finished} · сошли ${count.out}`,
    lines,
  };
}

/** Этап стоит: общий зачёт до него (или после, если его уже досмотрели), в конце — итог финала */
function standingsView(done: Calc, now: StageReplay): BoardView {
  const i = stage.value;
  const seen = watched.value.has(i);
  const counts = (n: number) => `Сумма времени этапов. Не доехал — штраф. ${n} участников.`;
  if (isSuperfinal(i) && seen) {
    const superResult = (row: Calc['final'][number]) => done.results[STAGES].get(row.entry.id);
    // у первой десятки — время суперфинала, а сумма этапов под ником: она решает при равном времени
    const value = (row: Calc['final'][number]) => (row.superTime !== undefined ? resultText(superResult(row)) : `сумма ${num(row.total, 2)} с`);
    const note = (row: Calc['final'][number]) => (row.superTime !== undefined ? `сумма ${num(row.total, 2)} с` : undefined);
    // на плитках у не доехавших из десятки — сколько проехали: «ЗАГЛОХ» у всех подряд не объяснит залу места
    const short = (row: Calc['final'][number]) => {
      if (row.superTime === undefined) return tileSum(row.total);
      const r = superResult(row);
      return r && r.status !== 'finished' && r.progress > 0 ? `${Math.floor(r.progress * 100)}%` : shortResult(r);
    };
    return {
      title: 'Итог финала', flapTitle: 'Итог финала',
      counts: `Первая десятка — по времени суперфинала (поровну — по сумме этапов), дальше — по сумме этапов. ${done.final.length} участников.`,
      lines: done.final.map((r) => ({ ...racerLine(r.entry, r.place, value(r), 0, short(r)), note: note(r) })),
    };
  }
  const shown = seen ? Math.min(i, STAGES - 1) : i - 1; // зачёт после скольких этапов (−1 — ещё ни одного)
  if (shown < 0) {
    return { title: `${stageLabel(i)} · на старте`, flapTitle: `${stageLabel(i)} · старт`, counts: `Участников: ${now.rows.length}`, lines: now.rows.map(({ entry }) => racerLine(entry)) };
  }
  const before = shown > 0 ? new Map(done.after[shown - 1].map((r) => [r.entry.id, r.place])) : null;
  const rows = done.after[shown];
  return {
    title: isSuperfinal(i) ? 'Суперфинал · едет первая десятка' : `Общий зачёт после ${shown + 1} ${shown ? 'этапов' : 'этапа'}`,
    flapTitle: `Зачёт после ${shown + 1}-го`,
    counts: counts(rows.length),
    lines: rows.map((r) => {
      const was = before?.get(r.entry.id);
      // сумма — с сотыми: иначе соседи на разных местах выглядят одинаково («335,4 с» у 2-го и 9-го)
      return racerLine(r.entry, r.place, `${shortSecs(r.total, 2)} с`, was === undefined ? 0 : was - r.place, tileSum(r.total));
    }),
  };
}

/** Что сейчас в таблице (её же показывают табло-флапы). Каждый раз новые строки — так For узнаёт, что у строки поменялись место или результат */
export const view = computed((): BoardView => {
  const done = calc.value;
  const now = replay.value;
  if (!done || !now) return entrantsView();
  return live() ? liveView() : standingsView(done, now);
});

function RacerRow({ line }: { line: () => RacerLine }): Node {
  const entry = () => line().entry;
  const place = () => line().place;
  const move = () => line().move;
  const rowClass = () => {
    const p = place();
    return [entry().id === found()?.id ? 'found' : '', p !== null && p <= 3 ? `p${p}` : ''].filter(Boolean).join(' ');
  };
  return (
    <li className={rowClass}>
      <Show when={() => place() !== null}>{() => <span className="pos">{place}</span>}</Show>
      <span className="car-dot" styles={{ background: () => entry().color }} />
      <span className="who"><b>{() => entry().name}</b><span className="kind">{() => `@${entry().author}${line().note ? ` · ${line().note}` : ''}`}</span></span>
      <Show when={move}>
        {() => <span className={() => (move() > 0 ? 'up' : 'down')}>{() => (move() > 0 ? `▲${move()}` : `▼${-move()}`)}</span>}
      </Show>
      <Show when={() => line().value}>{() => <span className="res">{() => line().value}</span>}</Show>
    </li>
  );
}

function Board(): Node {
  let list: HTMLOListElement | null = null;
  /** Прокрутить таблицу (но не страницу) к найденному участнику */
  const scrollToFound = () => {
    const row = list?.querySelector<HTMLElement>('.found');
    if (list && row) list.scrollTop = row.offsetTop - list.clientHeight / 2;
  };
  return (
    <section className="block board-block">
      <h2 id="fBoardTitle">{() => view().title}</h2>
      <div className="field wide">
        <label htmlFor="fSearch">Найти</label>
        <input type="search" id="fSearch" placeholder="ник или имя машины" autocomplete="off" list="fNames"
          value={query} onInput={(e) => {
            query.value = e.currentTarget.value;
            scrollToFound(); // таблица уже обновилась: сигналы пишут в DOM сразу
          }} />
      </div>
      <datalist id="fNames">
        <For each={() => pool.value.entries} by={(e) => e.id}>{(entry) => <option value={() => entry().author}>{() => entry().name}</option>}</For>
      </datalist>
      <p className="note" id="fCounts">{() => view().counts}</p>
      <Show when={() => matches() !== 1 && query.value.trim() !== ''}>
        <p className="note" id="fFound" role="status">
          {() => (matches() ? `Подходят ${matches()}: подсвечен @${found()?.author ?? ''}. Уточни ник или выбери из списка` : 'Никого не нашли')}
        </p>
      </Show>
      <ol className="board fboard" id="fBoard" elementRef={(ol) => {
        list = ol;
        boardRows.attach(ol); // обгоны и переход к общему зачёту — строки переезжают, а не прыгают
      }}>
        <For each={() => view().lines} by={(line) => line.key}>
          {(line) => {
            const first = untracked(line);
            if (first.kind === 'gap') return <li className="gap">…</li>;
            if (first.kind === 'empty') return <li className="empty">Загрузите работы участников</li>;
            return <RacerRow line={line as () => RacerLine} />; // у строки с ключом-ником вид не меняется: всегда участник
          }}
        </For>
      </ol>
    </section>
  );
}

/** Сохранить итоги в файл; что вышло — строкой под кнопками */
async function save(note: { value: string }, filename: string, make: (done: Calc) => string, type?: string): Promise<void> {
  const done = calc.peek();
  if (!done) return;
  try {
    await saveFile(filename, make(done), type);
    note.value = `Сохранено: ${filename}`;
    if (filename === 'RESULTS.md') emit('did', 'final:results'); // последний шаг карточки финала
  } catch (e) {
    const declined = typeof e === 'object' && e !== null && 'code' in e && e.code === 'declined';
    note.value = declined ? 'Скачивание отменено.' : `Не получилось сохранить: ${messageOf(e)}`;
  }
}

/** Итоги: видны, когда досмотрели суперфинал */
function Results(): Node {
  const note = signal('');
  const awards = () => calc.value?.awards ?? [];
  return (
    <section className="block setup" id="fResults" hidden={() => !calc.value || !watched.value.has(STAGES)}>
      <h2>Итоги</h2>
      <div className="awards" id="fAwards">
        <For each={awards} by={(award) => award.title}>
          {(award) => {
            const who = () => award().entry;
            return (
              <div className="award">
                <b>{() => award().title}</b>
                {() => { const e = who(); return e ? `${e.name} (@${e.author}) — ` : ''; }}
                {() => award().text}
              </div>
            );
          }}
        </For>
      </div>
      <div className="row">
        <button className="btn small" id="fSaveMd" onClick={() => save(note, 'RESULTS.md', toMarkdown, 'text/markdown')}>RESULTS.md</button>
        <button className="btn small" id="fSaveCsv" onClick={() => save(note, 'ai-race-results.csv', toCsv, 'text/csv')}>Таблица .csv</button>
        <button className="btn small" id="fSaveJson" onClick={() => save(note, 'results.json', toJson)}>results.json</button>
      </div>
      <p className="note" id="fSaveNote" aria={{ role: 'status' }}>{note}</p>
    </section>
  );
}

/** Таблица и итоги — нижние секции панели финала */
export function Standings(): Node {
  return (
    <>
      <Board />
      <Results />
    </>
  );
}

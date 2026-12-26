// «Экзамен», таблица итогов: трасса, итог, время. Щёлкнул строку — на трассе повтор этого заезда.
import { signal, For, Show } from '@reely/dommy';
import { state, on, emit } from '../state.ts';
import { reportGoal } from '../goals.ts';
import { showBanner } from '../stage.ts';
import { secs, pct, bumpsText } from '../format.ts';
import { runExam, verdict, KNOWN_COUNT, UNKNOWN_COUNT } from './exam-run.ts';
import type { ExamResult } from './exam-run.ts';

/** Итоги последней проверки (пусто — ещё не проверяли этот мозг) */
export const results = signal<readonly ExamResult[]>([]);
/** Какой заезд показываем на трассе (номер строки) или null */
export const selected = signal<number | null>(null);

/** «Проверить чемпиона»: все трассы сразу, на трассе — первый провал (или первая, если провалов нет) */
export function check(): void {
  if (!state.champion) return showBanner('Сначала обучи мозг: на «Я учу» или «Учится само»');
  const list = runExam();
  results.value = list;
  selected.value = Math.max(0, list.findIndex((r) => r.status !== 'finished'));
  emit('did', 'exam');
  const { kind } = verdict(list);
  if (kind === 'all' || kind === 'overfit') emit('did', `exam:${kind}`); // значки «Экзамен без сходов» и «Поймал переобучение»
  reportExam();
}

// Мозг поменялся — прежние итоги уже не про него
on('champion', () => {
  results.value = [];
  selected.value = null;
  reportExam();
});

// ── цель урока 4: хотя бы 2 из 3 незнакомых трасс и скачанный файл для сдачи ──
const UNKNOWN_GOAL = 2;
let sealed = false;
on('did', (what: string) => {
  if (what !== 'sealed') return;
  sealed = true;
  reportExam();
});
function reportExam(): void {
  const unknown = results.peek().filter((r) => !r.known);
  const done = unknown.filter((r) => r.status === 'finished').length;
  const passed = unknown.length > 0 && done >= UNKNOWN_GOAL;
  const share = (Math.min(done, UNKNOWN_GOAL) + (sealed ? 1 : 0)) / (UNKNOWN_GOAL + 1);
  const text = !unknown.length ? `Нажми «Проверить мозг» — увидим, сколько незнакомых трасс он проедет`
    : passed && sealed ? `Цель достигнута: незнакомых трасс ${done} из ${UNKNOWN_COUNT}, файл для сдачи скачан`
    : passed ? `Незнакомых трасс ${done} из ${UNKNOWN_COUNT} — понял! Осталось скачать файл для сдачи`
    : `Незнакомых трасс ${done} из ${UNKNOWN_COUNT} — нужно хотя бы ${UNKNOWN_GOAL}: мозг выучил, а не понял`;
  reportGoal('exam', { share, text, reached: passed && sealed });
}
reportExam();

/** Итог словами и его цвет */
function statusOf(result: ExamResult): { text: string; className: string } {
  if (result.status === 'finished') return { text: result.bumps ? `доехал · ${bumpsText(result.bumps)}` : 'доехал', className: 'st-ok' };
  if (result.status === 'crashed') return { text: `${result.into === 'car' ? 'авария' : 'бордюр'} на ${pct(result.pct)}`, className: 'st-bad' };
  return { text: `заглох на ${pct(result.pct)}`, className: 'st-meh' };
}

/** Строку можно выбрать и с клавиатуры: Tab до неё, потом Enter или пробел */
function showOnEnter(e: KeyboardEvent, index: number): void {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault(); // пробел иначе прокрутит страницу
  selected.value = index;
}

export function Results(): Node {
  // строки — каждый раз новые объекты: так строка узнаёт, что после новой проверки у неё другой итог
  const rows = () => results.value.map((result, index) => ({ result, index }));
  return (
    <section className="block">
      <h2>Результаты</h2>
      <p className="hint">Здесь на каждой трассе попутные и встречные машины, как на гонке. Поэтому «Разминка» здесь труднее, чем в «Росте мозга»: мозг, который доезжал там по пустой дороге, здесь может разбиться.</p>
      <div className="table-wrap">
        <table className="results" id="examTable">
          <thead><tr><th>Трасса · везде с машинами</th><th>Итог</th><th className="num">Время</th></tr></thead>
          <tbody>
            <For each={rows} by={(row) => row.index}>
              {(row) => {
                const result = () => row().result;
                return (
                  <tr className={() => (selected.value === row().index ? 'sel' : null)} tabIndex={0}
                    onClick={() => (selected.value = row().index)} onKeyDown={(e) => showOnEnter(e, row().index)}>
                    <td>{() => result().title}</td>
                    <td><span className={() => statusOf(result()).className}>{() => statusOf(result()).text}</span></td>
                    <td className="num">{() => (result().status === 'finished' ? secs(result().ticks) : '—')}</td>
                  </tr>
                );
              }}
            </For>
            <Show when={() => !results.value.length}>
              {() => (
                <tr className="empty">
                  <td colSpan={3}>Нажми «Проверить мозг»: он проедет {KNOWN_COUNT} знакомые и {UNKNOWN_COUNT} незнакомые трассы.</td>
                </tr>
              )}
            </Show>
          </tbody>
        </table>
      </div>
      <Show when={() => (results.value.length ? verdict(results.value) : null)}>
        {(v) => (
          <div className="verdict-row">
            <p className="verdict" id="examVerdict">{() => v().text}</p>
            {/* data-open ловит app/main.ts: вкладки друг друга не импортируют */}
            <button className="btn small" id="examNext" data-open={() => v().go.tab}>{() => v().go.label}</button>
          </div>
        )}
      </Show>
    </section>
  );
}

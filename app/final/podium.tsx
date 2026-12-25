// Итог финала на экране трансляции: досмотрели суперфинал — поверх трассы встаёт пьедестал (2 — 1 — 3),
// потом номинации, по одной на слайд, — их зачитывает ведущий. Слайды листаются сами (SLIDE_MS),
// стрелки ← → и кнопки — вручную, × — закрыть (таблица и итоги под трассой остаются).
// Поверх трассы — всегда тёмный пластик, как табло (стили — app/styles/final.css).
import { For, Keyed, Show, computed, effect, signal } from '@reely/dommy';
import { later, listen } from '@reely/dommy-kit';
import { state } from '../state.ts';
import { isTyping } from '../ui.ts';
import { num } from '../format.ts';
import { calc } from './calc.ts';
import type { Calc } from './calc.ts';

/** Сколько висит слайд: ведущий успевает прочитать номинацию вслух */
const SLIDE_MS = 7000;

/** Открыт ли пьедестал. Открывает конец суперфинала (stream.ts), закрывает × или новый расчёт */
export const podiumOpen = signal(false);
const slide = signal(0);

type Row = Calc['final'][number];
type Slide = { kind: 'podium'; top: Row[] } | { kind: 'award'; award: Calc['awards'][number]; n: number; of: number };

const slides = computed((): Slide[] => {
  const done = calc.value;
  if (!done) return [];
  const awards = done.awards.filter((a) => a.title !== 'Победитель'); // победитель и так на пьедестале
  return [
    { kind: 'podium', top: done.final.slice(0, 3) },
    ...awards.map((award, i): Slide => ({ kind: 'award', award, n: i + 1, of: awards.length })),
  ];
});

export function openPodium(): void {
  slide.value = 0;
  podiumOpen.value = true;
}
const go = (step: number) => slide.update((n) => (n + step + slides.peek().length) % Math.max(1, slides.peek().length));

// новый расчёт — старый пьедестал не к месту
effect(() => {
  if (!calc.value) podiumOpen.value = false;
});
// сам листается; ручное «дальше» начинает отсчёт заново (effect перезапускается — later прежний гасит)
effect(() => {
  if (!podiumOpen.value || slides.value.length < 2) return;
  slide.value; // eslint-disable-line @typescript-eslint/no-unused-expressions -- подписка: новый слайд — новый отсчёт
  later(SLIDE_MS, () => go(1));
});
listen(window, 'keydown', (e) => {
  if (!podiumOpen.peek() || state.tab !== 'final' || isTyping(e.target)) return;
  if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
  else return;
  e.preventDefault();
});

const time = (row: Row) => (row.superTime !== undefined ? `${num(row.superTime, 2)} с` : `сумма ${num(row.total)} с`);

/** Ступень пьедестала: высота — по месту, цвет — золото, серебро, бронза */
function Step({ row, place }: { row: Row | undefined; place: number }): Node {
  return (
    <li className={`step p${place}`}>
      <Show when={() => row}>
        {(r) => (
          <>
            <span className="car" styles={{ background: () => r().entry.color }} />
            <b className="name">{() => r().entry.name}</b>
            <span className="who">{() => `@${r().entry.author}`}</span>
            <span className="time">{() => time(r())}</span>
          </>
        )}
      </Show>
      <span className="plinth">{place}</span>
    </li>
  );
}

function PodiumSlide({ top }: { top: () => Row[] }): Node {
  return (
    <div className="slide podium-slide">
      <p className="kicker">Итог финала</p>
      <h2>{() => (top()[0] ? `Победитель — ${top()[0].entry.name}` : 'Финал завершён')}</h2>
      {/* порядок на сцене — 2, 1, 3: первый в середине и выше всех */}
      <ol className="steps">
        <Step row={top()[1]} place={2} />
        <Step row={top()[0]} place={1} />
        <Step row={top()[2]} place={3} />
      </ol>
    </div>
  );
}

function AwardSlide({ s }: { s: () => Extract<Slide, { kind: 'award' }> }): Node {
  return (
    <div className="slide award-slide">
      <p className="kicker">{() => `Номинация ${s().n} из ${s().of}`}</p>
      <h2>{() => s().award.title}</h2>
      <Show when={() => s().award.entry}>
        {(e) => (
          <p className="winner">
            <span className="car" styles={{ background: () => e().color }} />
            <b>{() => e().name}</b> <span className="who">{() => `@${e().author}`}</span>
          </p>
        )}
      </Show>
      <p className="why">{() => s().award.text}</p>
    </div>
  );
}

export function Podium(): Node {
  const now = () => slides.value[Math.min(slide.value, slides.value.length - 1)];
  return (
    <section className="podium" id="fPodium" hidden={() => !podiumOpen.value || !now()} aria={{ ariaLabel: 'Итог финала', ariaLive: 'polite' }}>
      <button className="podium-close" id="fPodiumClose" title="Закрыть" aria={{ ariaLabel: 'Закрыть итог' }} onClick={() => (podiumOpen.value = false)}>×</button>
      <Keyed value={now}>
        {(s: Slide | undefined) => (!s ? null : s.kind === 'podium' ? <PodiumSlide top={() => s.top} /> : <AwardSlide s={() => s} />)}
      </Keyed>
      <nav className="podium-nav">
        <button className="podium-arrow" title="Назад (←)" aria={{ ariaLabel: 'Предыдущий слайд' }} onClick={() => go(-1)}>‹</button>
        <ol className="dots" aria-hidden="true">
          <For each={() => slides.value.map((_, i) => i)} by={(i) => i}>
            {(i) => <li className={() => (i() === slide.value ? 'on' : '')} />}
          </For>
        </ol>
        <button className="podium-arrow" id="fPodiumNext" title="Дальше (→)" aria={{ ariaLabel: 'Следующий слайд' }} onClick={() => go(1)}>›</button>
      </nav>
    </section>
  );
}

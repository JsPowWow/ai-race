// «Рост мозга» под трассой (#24, #30): хронометраж, как табло времён в автогонках. Столбцы — три трассы
// контрольного заезда (одна мерка на весь сайт, app/variants.ts), строки — твой мозг и попытки, новые сверху.
// Ячейка — время финиша или «сход» с пройденной долей; зелёная — лучше твоего мозга на этой трассе, красная — хуже.
// По строке видно, кто принёс вариант (ты или рой) и что он дал; вариант лучше — «Взять» прямо в его строке.
import { For, Keyed, Show } from '@reely/dommy';
import { autoTake, dismiss, feed, offer, take, yours, CONTROL_NAMES, type Attempt, type LegMark, type Source } from '../variants.ts';
import { num, pct } from '../format.ts';
import { powerPoints } from '../../engine/course/control.ts';
import { showBanner } from '../stage.ts';

const WORDS: Record<Attempt['mark'], string> = { better: 'лучше', worse: 'хуже', same: 'так же', first: 'первый мозг' };
const WHO: Record<Source, string> = { teach: 'ты', train: 'рой' };
/** Сколько попыток на табло: последние, остальное — в «Истории» мозга */
const ROWS = 6;

/** Очки силы с десятыми — те же, по которым вердикт (engine/course/control.ts): «87,8» */
const pointsText = (power: number): string => num(powerPoints(power), 1);

/** «сила 61,2 против 34,0 у твоего мозга» */
const versus = (power: number, base: number): string => `сила ${pointsText(power)} против ${pointsText(base)} у твоего мозга`;

/** Ячейка трассы: «22,3 с» или «сход 40%» */
const cellText = (leg: LegMark): string => (leg.seconds === null ? `сход ${pct(leg.progress * 100)}` : `${num(leg.seconds)} с`);
/** Лучше или хуже твоего мозга на этой трассе (разница меньше десятой очка — так же) */
function cellMark(leg: LegMark, base: LegMark | undefined): string {
  if (!base) return 'first';
  const diff = powerPoints(leg.power) - powerPoints(base.power);
  return diff > 0 ? 'better' : diff < 0 ? 'worse' : 'same';
}

/** «поколение 25» … «поколение 36» → «поколения 25–36»; разные подписи — последняя и «×N» */
function labelOf(a: Attempt): string {
  if (a.count === 1 || !a.from) return a.label;
  const first = a.from.match(/^(.*?)(\d+)$/), last = a.label.match(/^(.*?)(\d+)$/);
  if (first && last && first[1] === last[1]) return `${first[1].replace(/поколение /, 'поколения ')}${first[2]}–${last[2]}`;
  return `${a.label} ×${a.count}`;
}

/** «Взять» — и сказать словами, что произошло: иначе меняется только строка в шапке, и не понять, взялось ли */
function takeNow(source: Source): void {
  const now = offer(source);
  take(source);
  const { attempt } = now ?? {};
  if (attempt) showBanner(`Вариант «${labelOf(attempt)}» — теперь твой мозг: сила ${pointsText(attempt.power)} вместо ${pointsText(attempt.base ?? 0)}. Прежний — в «Истории»`, 3200);
}

const describe = (a: Attempt) =>
  `${labelOf(a)}: ${a.mark === 'first' ? a.text : `${WORDS[a.mark]} — ${a.text}`}. Контрольный: ${a.result}${a.taken ? '. Взят' : ''}`;

export function Tries({ source, empty, control, duel }: {
  source: Source;
  /** Ты против мозга одной строкой («ты: 42,3 с · мозг: 45,1 с — ты быстрее на 2,8 с»); пусто — строки нет */
  duel?: () => string;
  /** Что написать, пока попыток нет: откуда они возьмутся */
  empty: string;
  /** На каких трассах контрольный заезд — словами */
  control: () => string;
}): Node {
  const list = () => feed(source).slice(-ROWS).reverse();
  const waiting = () => offer(source);
  const last = () => feed(source).at(-1);
  return (
    <>
      <div className="tries-head">
        <h2 className="tries-title">Рост мозга</h2>
        <p className="tries-sub">{() => `Каждый новый вариант проезжает контрольный заезд — ${control()} — и сравнивается с твоим мозгом`}</p>
        <label className="check tries-auto">
          <input type="checkbox" id={`${source}AutoTake`} checked={autoTake} onChange={(e) => (autoTake.value = e.currentTarget.checked)} />
          Брать лучшее само
        </label>
      </div>
      <div className="timing" role="table" aria={{ ariaLabel: 'Рост мозга: твой мозг и попытки на трассах контрольного заезда' }}>
        <div className="timing-row timing-heads" role="row">
          <span className="timing-who" role="columnheader">Вариант</span>
          {CONTROL_NAMES.map((name) => <span className="timing-cell" role="columnheader">{name}</span>)}
          <span className="timing-power" role="columnheader">Сила</span>
        </div>
        <div className="timing-row timing-yours" role="row">
          <span className="timing-who" role="rowheader"><b>Твой мозг</b></span>
          <Show when={yours} fallback={() => <span className="timing-none" role="cell">Мозга пока нет — первый вариант станет твоим сразу</span>}>
            {(now) => (
              // мозг сменился (взял вариант, вернул из «Истории») — ячейки строим заново: Show перестраивает только «есть / нет»
              <Keyed value={now}>
                {(yourNow) => (
                  <>
                    {yourNow.legs.map((leg) => <span className="timing-cell" role="cell" data-done={String(leg.seconds !== null)}>{cellText(leg)}</span>)}
                    <PowerCell power={yourNow.power} />
                  </>
                )}
              </Keyed>
            )}
          </Show>
        </div>
        <For each={list} by={(a) => a.id}>
          {(a) => (
            <div className="timing-row" role="row" data-mark={() => a().mark} data-taken={() => String(a().taken)}
              data-offer={() => String(waiting()?.attempt === a())} title={() => describe(a())}>
              <span className="timing-who" role="rowheader">
                <span className="who-chip" data-who={source}>{WHO[source]}</span>
                <span className="try-mark" data-mark={() => a().mark} aria={{ ariaHidden: true }} />
                <span className="timing-label">{() => labelOf(a())}</span>
                <Show when={() => a().taken}><span className="taken-chip">взят</span></Show>
              </span>
              {/* слитая строка («поколения 29–88») получает новую попытку с тем же id — ячейки строим заново */}
              <Keyed value={a}>
                {(now) => (
                  <>
                    {now.legs.map((leg, i) => (
                      <span className="timing-cell" role="cell" data-done={String(leg.seconds !== null)} data-vs={cellMark(leg, now.baseLegs?.[i])}>{cellText(leg)}</span>
                    ))}
                    <PowerCell power={now.power} base={now.base} mark={now.mark} />
                  </>
                )}
              </Keyed>
            </div>
          )}
        </For>
        <Show when={() => !last()}><p className="timing-empty">{empty}</p></Show>
      </div>
      <p className="tries-legend"><b>Сила</b> — очки до 100 за три трассы вместе. Не доехал — до 50 за пройденный путь (сход 38% лучше схода 23%: уехал дальше), доехал — от 50 и выше: чем быстрее, тем больше. Поэтому вариант, быстрый на двух трассах, но сошедший на третьей, может оказаться слабее. Рядом с силой — на сколько лучше (+) или хуже (−) твоего мозга. Одинаковые итоги подряд слиты в одну строку: «поколения 43–72».</p>
      <p className="sr-only" aria={{ ariaLive: 'polite' }}>{() => { const a = last(); return a ? describe(a) : ''; }}</p>
      <Show when={waiting}>
        {(offer) => (
          <div className="offer" aria={{ role: 'group', ariaLabel: 'Новый вариант лучше твоего мозга' }}>
            <p className="offer-text">
              <b>{() => `${labelOf(offer().attempt)}: лучше твоего мозга — ${offer().attempt.text}`}</b>
              <span className="offer-note">{() => versus(offer().attempt.power, offer().attempt.base ?? 0)}</span>
            </p>
            <div className="offer-actions">
              <button className="btn brain" onClick={() => takeNow(source)}>Взять</button>
              <button className="btn" onClick={() => dismiss(source)}>Не надо</button>
            </div>
          </div>
        )}
      </Show>
      <Show when={() => duel?.()}>
        {(text) => <p className="tries-duel" id={`${source}Duel`}>{text}</p>}
      </Show>
    </>
  );
}

/** Сила: очки и полоска; у попытки — ещё засечка, где был твой мозг, и разница */
function PowerCell({ power, base = null, mark }: { power: number; base?: number | null; mark?: Attempt['mark'] }): Node {
  // вердикт считает по тем же очкам: разница есть — значит, и «лучше» или «хуже»
  const diff = base === null || mark === 'first' ? 0 : Math.round((powerPoints(power) - powerPoints(base)) * 10) / 10;
  const delta = diff ? `${diff > 0 ? '+' : '−'}${num(Math.abs(diff), 1)}` : null;
  return (
    <span className="timing-power" role="cell">
      <span className="power-bar" data-base={String(base !== null)} styles={{ '--p': power.toFixed(3), '--b': (base ?? 0).toFixed(3) }} aria={{ ariaHidden: true }} />
      <b className="power-num">{pointsText(power)}</b>
      {delta && <span className="power-delta" data-up={String(delta.startsWith('+'))}>{delta}</span>}
    </span>
  );
}

/**
 * «Взять» на виду — у кнопок трассы, а не только на табло под ней (там его не видно, пока не прокрутишь).
 * Есть вариант лучше твоего мозга — кнопка горит; взял — прежний мозг в «Истории», как и с табло.
 */
export function TakeShortcut({ source, className }: { source: Source; className: string }): Node {
  return (
    <Show when={() => !autoTake.value && offer(source)}>
      {(o) => (
        <button className={className} id={`${source}TakeNow`} onClick={() => takeNow(source)}
          title={() => `${labelOf(o().attempt)}: ${o().attempt.text}`}>
          <span aria-hidden="true">▲</span> <span>Взять мозг лучше</span>
        </button>
      )}
    </Show>
  );
}

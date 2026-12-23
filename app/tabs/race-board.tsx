// «Гонка», таблица и номинации (они — под трассой). Строки не перерисовываются: при обгоне строка плавно переезжает на новое место (flip).
import { For, Show } from '@reely/dommy';
import { CarDot } from '../components/car-dot.tsx';
import { board, awards, boardRows } from './race-run.ts';

export function Board(): Node {
  return (
    <section className="block race-board">
      <h2>Таблица</h2>
      {/* место в строке рисует CSS-счётчик (.board li::before): он идёт по порядку строк */}
      <ol className="board" id="rBoard" elementRef={boardRows.attach}>
        <For each={board} by={(row) => row.entrant.id}>
          {(row) => (
            <li className={() => row().podium}>
              <CarDot look={() => row().entrant} />
              <span>{() => row().entrant.name}</span>
              <span className="res">{() => row().result}</span>
            </li>
          )}
        </For>
        <Show when={() => !board.value.length}>{() => <li className="empty">Добавь участников</li>}</Show>
      </ol>
    </section>
  );
}

/** Номинации — под трассой, на виду: место там свободно, а итог гонки — главное, что хочется увидеть после финиша */
export function Awards(): Node {
  return (
    <Show when={() => awards.value.length > 0}>
      <section className="block race-awards" aria-label="Итоги гонки">
        <h2>Итоги гонки</h2>
        <div className="awards" id="rAwards">
          <For each={awards} by={(award) => award.title}>
            {(award) => <div className="award" data-win={() => String(award().title === 'Победитель')} data-you={() => String(!!award().you)}><b>{() => award().title}</b>{() => award().text}</div>}
          </For>
        </div>
      </section>
    </Show>
  );
}

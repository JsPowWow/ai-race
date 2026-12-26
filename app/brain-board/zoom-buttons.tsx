// Кнопки табло: масштаб «+», «−», «1:1» и вид табло. Кладутся в контейнер .zoom (role="group" — в разметке).
// Что можно нажать, решает сам масштаб: отдалять дальше обычного некуда, приближать — дальше предела.
import { nextSkin, skinTitle } from './skin.ts';

/** Куда двинуть масштаб */
export type ZoomStep = 'in' | 'out' | 'reset';

export function ZoomButtons({ zoom, max, onZoom }: { zoom: () => number; max: number; onZoom: (how: ZoomStep) => void }): Node {
  return (
    <>
      <button className="btn" data-z="in" aria={{ ariaLabel: 'Приблизить' }} disabled={() => zoom() >= max} onClick={() => onZoom('in')}>+</button>
      <button className="btn" data-z="out" aria={{ ariaLabel: 'Отдалить' }} disabled={() => zoom() === 1} onClick={() => onZoom('out')}>−</button>
      <button className="btn" data-z="reset" aria={{ ariaLabel: 'Обычный масштаб' }} hidden={() => zoom() === 1} onClick={() => onZoom('reset')}>1:1</button>
      <button className="btn skin" title="Сменить вид табло" aria={{ ariaLabel: () => `Вид табло: ${skinTitle()}. Сменить` }} onClick={nextSkin}>{skinTitle}</button>
    </>
  );
}

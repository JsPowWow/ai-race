// Кнопка на трассе «Вид из машины» (#25) — на «Я учу» и на «Гонке». Нажал (или клавиша V) — камера садится
// позади машины; нажал ещё раз — снова вид сверху. Выбор один на обе вкладки, его помнит браузер.
// Это только картинка: рулить, учить и гоняться можно в обоих видах. Клавиша L прячет и возвращает лучи сенсоров.
import { signal } from '@reely/dommy';
import { isBoolean } from '@reely/basics';
import { listen } from '@reely/dommy-kit';
import { stored } from '../storage.ts';
import { state } from '../state.ts';
import { isTyping, calm, phone } from '../ui.ts';
import { showBanner, raysShown } from '../stage.ts';

const cockpit = stored('cockpit', false, isBoolean);
/** На каких вкладках трассу можно смотреть из машины */
const TABS = new Set(['teach', 'race']);

/** Включён ли вид из машины */
export const cockpitOn = (): boolean => cockpit.peek();

const warned = signal(false); // подсказку про укачивание показываем один раз
const tipped = stored('cockpitTip', false, isBoolean);

/**
 * Подсказка после аварии, когда рулишь сам, глядя сверху: из машины дорогу впереди видно, как в гонках.
 * Один раз навсегда — и не тем, кто уже пробовал вид из машины. Пустая строка — подсказывать нечего
 */
export function cockpitTip(): string {
  if (cockpit.peek() || tipped.peek()) return '';
  tipped.value = true;
  return phone.peek()
    ? 'Сверху поворот не разглядеть? Кнопка с машинкой справа — поедешь «из машины».'
    : 'Сверху поворот не разглядеть? Нажми V — поедешь «из машины».';
}

export function toggleCockpit(): void {
  cockpit.update((on) => !on);
  tipped.value = true; // уже знает про вид из машины
  if (cockpit.peek() && calm.value && !warned.peek()) {
    warned.value = true;
    showBanner('Если укачивает — нажми «Вид из машины» ещё раз или V: вернётся вид сверху', 3600);
  }
}

/** Лучи сенсоров: показать или спрятать. Спрятал — баннер напомнит, как вернуть */
function toggleRays(): void {
  raysShown.update((on) => !on);
  showBanner(raysShown.peek() ? 'Лучи сенсоров снова видно: так смотрит мозг' : 'Лучи сенсоров спрятаны. L — вернуть', 2200);
}

// V — вид, как в гоночных играх; L — лучи. Не когда печатаешь в поле
listen(window, 'keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !TABS.has(state.tab) || isTyping(e.target)) return;
  const act = e.code === 'KeyV' ? toggleCockpit : e.code === 'KeyL' ? toggleRays : null;
  if (!act) return;
  e.preventDefault();
  act();
});

/** Кнопка в углу трассы: тёмный пластик, как табло; нажата — значит, смотришь из машины */
export function ViewSwitch({ id }: { id: string }): Node {
  return (
    <button className="view-btn" id={id} title="Вид из машины (V). Лучи сенсоров — L"
      aria={{ ariaLabel: 'Вид из машины', ariaPressed: cockpit }} onClick={toggleCockpit}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 16v-4l2.5-5h11l2.5 5v4z" /><path d="M8 11h8" /><path d="M6 16v2.5M18 16v2.5" />
      </svg>
      <span>Вид из машины</span>
    </button>
  );
}

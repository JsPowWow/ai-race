// «Я учу»: выключатель звука мотора (в обоих видах — сверху и из машины). Браузер разрешает звук
// лишь после нажатия, поэтому — кнопкой. Кнопка вида — общая с «Гонкой»: app/components/view-switch.tsx.
import { isBoolean } from '@reely/basics';
import { listen } from '@reely/dommy-kit';
import { stored } from '../storage.ts';
import { wakeSound } from '../engine-sound.ts';

const sound = stored('sound', false, isBoolean);

/** Звучит ли мотор */
export const soundOn = (): boolean => sound.peek();

function toggleSound(): void {
  sound.update((on) => !on);
  if (sound.peek()) wakeSound();
}

// Звук включили в прошлый раз — после перезагрузки браузер снова ждёт касания: первое нажатие его и будит
listen(window, ['pointerdown', 'keydown'], () => { if (soundOn()) wakeSound(); });

/** Выключатель звука мотора — и сверху, и из машины */
export function SoundSwitch(): Node {
  return (
    <button className="view-btn" id="dSound" title="Звук мотора"
      aria={{ ariaLabel: 'Звук мотора', ariaPressed: sound }} onClick={toggleSound}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
        <path d={() => (sound.value ? 'M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11' : 'M16 9.5l5 5M21 9.5l-5 5')} />
      </svg>
      <span>Звук</span>
    </button>
  );
}

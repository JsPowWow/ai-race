// Выключатель звука мотора — на «Я учу» и на «Гонке», в обоих видах (сверху и из машины). Браузер разрешает звук
// лишь после нажатия, поэтому — кнопкой. Выбор один на обе вкладки, его помнит браузер. Провода — app/engine-sound.ts.
import { isBoolean } from '@reely/basics';
import { listen } from '@reely/dommy-kit';
import { stored } from '../storage.ts';
import { wakeSound, hearFrame, type Hearing } from '../engine-sound.ts';
import { skidOf, type Car } from '../../engine/world/car.ts';

const sound = stored('sound', false, isBoolean);

function toggleSound(): void {
  sound.update((on) => !on);
  if (sound.peek()) wakeSound();
}

// Звук включили в прошлый раз — после перезагрузки браузер снова ждёт касания: первое нажатие его и будит
listen(window, ['pointerdown', 'keydown'], () => { if (sound.peek()) wakeSound(); });

/**
 * Звук кадра: мотор и колёса машины, за которой камера, и моторы рядом (трафик, соперники, призрак).
 * Звук выключен или слушать некого — тишина
 */
export function hearRide(car: Car | null | undefined, others: Hearing['others']): void {
  hearFrame(sound.peek() && car ? {
    me: {
      x: car.x, y: car.y, angle: car.angle, speed: car.speed, gas: Math.min(1, car.controls.gas), done: car.done,
      hill: car.hill, air: car.air, skid: skidOf(car), crashed: car.status === 'crashed',
    },
    others,
  } : null);
}

/** Кнопка «Звук» на трассе */
export function SoundSwitch({ id }: { id: string }): Node {
  return (
    <button className="view-btn" id={id} title="Звук мотора"
      aria={{ ariaLabel: 'Звук мотора', ariaPressed: sound }} onClick={toggleSound}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
        <path d={() => (sound.value ? 'M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11' : 'M16 9.5l5 5M21 9.5l-5 5')} />
      </svg>
      <span>Звук</span>
    </button>
  );
}

// «Профиль», витрина: твоя машина на подиуме фотостудии, камера медленно обходит её кругом.
// Меняешь цвет или кузов — сразу видно, какой она будет на трассе. Потянул пальцем или мышью вбок — повернул сам.
import { hold, size } from '@reely/dommy-kit';
import { drawShowroom } from '../../engine/draw/cockpit/showroom.ts';
import { fitCanvas } from '../../engine/draw/render.ts';
import { state } from '../state.ts';
import { calm } from '../ui.ts';

/** Камера сзади — 0, спереди — π. Начинаем с «трёх четвертей спереди»: так машину рассматривают в салоне */
let turn = Math.PI * 0.78;
/** Сколько ещё кадров стоять после того, как покрутили руками: дать рассмотреть */
let resting = 0;
/** Скорость обхода, рад за кадр: круг — секунд за двадцать */
const SPIN = 0.005;
let canvas: HTMLCanvasElement | null = null;
let box: ReturnType<typeof size> | null = null;

export function Showroom(): Node {
  const el = (<canvas className="showroom" aria={{ role: 'img', ariaLabel: 'Твоя машина на подиуме: потяни вбок, чтобы повернуть' }} />) as HTMLCanvasElement;
  canvas = el;
  box = size(el);
  el.style.touchAction = 'pan-y'; // вертикально — листаем страницу, вбок — крутим машину
  hold(el, (down) => {
    let x = down.clientX;
    return {
      move: (e) => {
        turn -= (e.clientX - x) * 0.012;
        x = e.clientX;
        resting = 180;
      },
    };
  });
  return el;
}

/** Кадр витрины — из frame() вкладки «Профиль» */
export function paintShowroom(): void {
  if (!canvas || !box || !canvas.isConnected) return;
  const ctx = canvas.getContext('2d');
  if (!ctx || !box.value.width) return;
  fitCanvas(canvas, box.value);
  if (resting > 0) resting--;
  else if (!calm.value) turn += SPIN;
  drawShowroom(ctx, { color: state.profile.color, body: state.profile.body }, turn);
}

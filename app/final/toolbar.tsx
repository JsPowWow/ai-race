// Пульт шоу под трассой: этап, старт и пауза, скорость показа, камера и режим трансляции.
import { signal } from '@reely/dommy';
import { stageLabel } from '../../engine/world/rally.ts';
import { calc, STAGE_COUNT } from './calc.ts';
import { podiumOpen } from './podium.tsx';
import { stage, phase, speed, camera, watched, play, selectStage, upcoming } from './stream.ts';
import type { CameraMode } from './stream.ts';
import { listen, debounced } from '@reely/dommy-kit';
import { Seg, type Choice } from '../components/controls.tsx';

// ── режим трансляции: только трасса и таблица, на весь экран ──

const broadcast = signal(false);

/** Включить или выключить трансляцию (класс на body прячет всё лишнее, см. app/styles/final.css) */
export function setBroadcast(on: boolean): void {
  if (broadcast.peek() === on) return;
  broadcast.value = on;
  document.body.classList.toggle('broadcast', on);
  wake();
  if (on) document.documentElement.requestFullscreen?.().catch(() => {}); // не дали на весь экран — просто без него
  else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
// Мышь не трогают 3 секунды — пульт и курсор прячутся: на проекторе только трасса и таблица.
// Шевельнул мышью или нажал клавишу — всё вернулось
const IDLE_MS = 3000;
const sleep = debounced(() => document.body.classList.add('idle'), IDLE_MS);
function wake(): void {
  document.body.classList.remove('idle');
  if (broadcast.peek()) sleep();
  else sleep.cancel();
}
// клавиши ведущего (пробел, N, стрелки) пульт не будят: в трансляции их нажимают при зале, а пульт залу не нужен
listen(window, ['pointermove', 'pointerdown'], wake);

// Вышли из полноэкранного режима (Esc браузера) — выходим и из трансляции
listen(document, 'fullscreenchange', () => {
  if (!document.fullscreenElement) setBroadcast(false);
});
// Esc: открыт итог — сначала закрывается он (это делает podium.tsx), второй Esc — выход из трансляции
listen(document, 'keydown', (e) => {
  if (e.key === 'Escape' && !podiumOpen.peek()) setBroadcast(false);
});

// ── кнопки ──

const SHOW_SPEEDS: Choice<number>[] = [1, 2, 4].map((x) => ({ id: x, title: `×${x}` }));
const CAMERAS: Choice<CameraMode>[] = [{ id: 'fit', title: 'Вся трасса' }, { id: 'follow', title: 'За лидером' }];

/** Всё уже показано и дальше только «Ещё раз» — кнопка старта не главная: её легко нажать случайно */
const replayOnly = () => phase.value === 'ready' && watched.value.has(upcoming());

function playText(): string {
  switch (phase.value) {
    case 'counting': return '3… 2… 1…';
    case 'running': return '⏸ Пауза';
    case 'paused': return 'Дальше';
    default: {
      const next = upcoming();
      return `${watched.value.has(next) ? 'Ещё раз' : 'Старт'}: ${stageLabel(next)}`;
    }
  }
}

// ── клавиши ведущего: пробел — старт или пауза, N — следующий этап ──
const typing = (el: EventTarget | null) => el instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(el.tagName) || el.isContentEditable);
listen(document, 'keydown', (e) => {
  if (document.body.dataset.tab !== 'final' || !calc.peek() || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
  if (e.code === 'Space' && phase.peek() !== 'counting') {
    e.preventDefault();
    play();
  } else if (e.code === 'KeyN' && phase.peek() === 'ready' && stage.peek() + 1 < STAGE_COUNT) {
    e.preventDefault();
    selectStage(stage.peek() + 1);
  }
});

// Финал посчитан — случайный F5 или закрытая вкладка сотрут его: браузер переспросит. Финал нарочно ничего не хранит
listen(window, 'beforeunload', (e) => {
  if (calc.peek()) e.preventDefault();
});

export function Toolbar(): Node {
  const stages = Array.from({ length: STAGE_COUNT }, (_, i) => i);
  return (
    <>
      <div className="seg" id="fStages" aria={{ role: 'group', ariaLabel: 'Этап' }}>
        {stages.map((i) => (
          <button data-fstage={String(i)} disabled={() => !calc.value} aria={{ ariaPressed: () => stage.value === i }}
            onClick={() => selectStage(i)}>
            {() => `${stageLabel(i)}${watched.value.has(i) ? ' ✓' : ''}`}
          </button>
        ))}
      </div>
      <button className={() => (replayOnly() ? 'btn' : 'btn primary')} id="fPlay" title="Пробел — старт и пауза, N — следующий этап" disabled={() => !calc.value || phase.value === 'counting'} onClick={play}>{playText}</button>
      <Seg label="Скорость показа" items={SHOW_SPEEDS} value={speed} pick={(x) => (speed.value = x)} />
      <Seg<CameraMode> label="Камера" items={CAMERAS} value={camera} pick={(x) => (camera.value = x)} />
      <button className="btn" id="fBroadcast" aria={{ ariaPressed: broadcast }} onClick={() => setBroadcast(!broadcast.peek())}>Трансляция</button>
    </>
  );
}

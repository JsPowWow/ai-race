// «Гонка», вызов другу ссылкой: твоя машина, эта трасса и машины на дороге — в адресе страницы.
// Друг открывает ссылку — и сразу дуэль: машина из ссылки против него за рулём (и его мозга).
// Упаковка и проверка — engine/course/challenge.ts; свой код мозга в ссылку не попадает.
import { signal, Show } from '@reely/dommy';
import { messageOf } from '@reely/basics';
import { packChallenge, unpackChallenge } from '../../engine/course/challenge.ts';
import { driveRecorded } from '../../engine/world/rally.ts';
import { withTraffic, type TrafficLevel } from '../../engine/world/traffic.ts';
import { state, emit } from '../state.ts';
import { toCarFile } from '../car-file.ts';
import { seedTrack } from '../tracks.ts';
import { secs } from '../format.ts';
import { showBanner } from '../stage.ts';
import { phone } from '../ui.ts';
import { element } from '../dom.ts';
import { ErrorNote } from '../components/error-note.tsx';
import { meetChallenger, type Entrant } from './race-entrants.tsx';
import { chooseTrack, DEFAULT_SEED } from './race-run.ts';

/** Ссылка вызова — это адрес сайта и #challenge=…; main.ts узнаёт её по этому началу */
export const CHALLENGE_HASH = 'challenge=';

/** Последняя собранная ссылка: показываем её полем — если буфер обмена не дался, её можно скопировать руками */
const link = signal('');
const error = signal('');

async function makeLink(): Promise<void> {
  error.value = '';
  const car = toCarFile();
  if (!car) {
    error.value = 'Сначала обучи мозг: на «Я учу» или «Учится само» — в ссылку едет он';
    return;
  }
  try {
    const packed = await packChallenge({ car, seed: state.race.seed || DEFAULT_SEED, traffic: state.race.traffic });
    link.value = `${location.origin}${location.pathname}#${CHALLENGE_HASH}${packed}`;
    await navigator.clipboard.writeText(link.value);
    showBanner('Отправь её другу: он откроет ту же трассу и поедет против твоей машины', 3200, 'Ссылка скопирована!');
    emit('did', 'race:challenge');
  } catch (e) {
    // буфер обмена не дали (старый браузер, нет разрешения) — ссылка всё равно в поле ниже
    if (!link.value) error.value = messageOf(e);
  }
}

export function ChallengeFriend(): Node {
  return (
    <div className="challenge">
      <button className="btn small" id="rChallenge" onClick={() => void makeLink()}>Вызвать друга ссылкой</button>
      <p className="hint">В ссылке — твой мозг, эта трасса и машины на дороге. Сервер не нужен: у друга заезд твоей машины будет ровно таким же.</p>
      <Show when={link}>
        {(text) => <input type="text" className="challenge-link" readOnly value={text} aria={{ ariaLabel: 'Ссылка для друга' }} onFocus={(e) => e.currentTarget.select()} />}
      </Show>
      <ErrorNote id="rChallengeError" text={error} />
    </div>
  );
}

/** Открыли сайт по ссылке вызова: трасса из ссылки, дуэль, и сразу сказать, кого надо обогнать */
export async function acceptChallenge(packed: string): Promise<void> {
  try {
    const { file, seed, traffic } = await unpackChallenge(packed);
    chooseTrack(seed, traffic);
    const rival = meetChallenger(file);
    showBanner(`${rivalTime(rival, seed, traffic)} Ты за рулём — жми «Старт гонки».`, 7000, `${rival.name} вызывает тебя!`);
    if (phone.peek()) element('#viewport').scrollIntoView({ block: 'center' }); // на телефоне трасса ниже урока — сразу к ней
  } catch (e) {
    showBanner(messageOf(e), 6000, 'Вызов не открылся.');
  }
}

/** Сколько едет машина из ссылки: заезд детерминирован — считаем заранее, за миллисекунды (так же, как гонка) */
function rivalTime(rival: Entrant, seed: string, traffic: TrafficLevel): string {
  const result = driveRecorded(withTraffic(seedTrack(seed), traffic), rival);
  return result.status === 'finished' ? `Её время — ${secs(result.finishTick ?? result.ticks)}: обгони!` : 'Она сама не доезжает до финиша — доедь первым!';
}

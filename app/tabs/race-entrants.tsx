// «Гонка», участники: боты, мой чемпион, ты сам за рулём, чужие файлы и гибриды. Добавить, убрать, проверить чужой код, скрестить двоих.
// Список участников — сигнал: заезд (race-run.ts) сам готовится заново, когда он меняется.
import { signal, untracked, For, Show } from '@reely/dommy';
import type { Think } from '../../engine/world/car.ts';
import { state, thinkVariant, emit, CAR_COLORS } from '../state.ts';
import { toCarFile, fromCarFile, approveCode, type Entrant as CarEntrant } from '../car-file.ts';
import { BOTS } from '../generated/bots.js';
import { showBanner, onTrackDrop } from '../stage.ts';
import { CarDot } from '../components/car-dot.tsx';
import { Review } from './race-review.tsx';
import { canCross, childFile, crossNote } from './race-cross.ts';
import { FileButton } from '../components/file-button.tsx';
import { ErrorNote } from '../components/error-note.tsx';
import { eachJsonFile, parseJson } from '../files.ts';
import { messageOf } from '@reely/basics';

/** Откуда участник */
export type Source = 'bot' | 'mine' | 'driver' | 'file' | 'cross' | 'friend';
const SOURCE_LABEL: Record<Source, string> = { bot: 'бот', mine: 'мой', driver: 'ты', file: 'файл', cross: 'гибрид', friend: 'вызов' };

/**
 * Участник гонки: проверенный файл машины (file — он же, как пришёл) и чем он думает.
 * think — null, пока свой код участника не разрешили: такая машина не едет.
 */
export type Entrant = CarEntrant & { id: number; source: Source };

let lastId = 0;

/** Проверить файл и сделать из него участника. Бросает Error с понятным текстом */
function makeEntrant(file: unknown, source: Source, fallbackColor: string): Entrant {
  return { ...fromCarFile(file, fallbackColor), id: ++lastId, source };
}

/** Все участники по порядку. Меняем только целиком (новым списком): так страница и заезд узнают о перемене */
export const entrants = signal<readonly Entrant[]>(BOTS.map((file) => makeEntrant(file, 'bot', CAR_COLORS[0])));
/** Отмеченные для скрещивания (id, не больше двух; первый — мама) */
const picks = signal<readonly number[]>([]);
/** Чей код сейчас читаем (id) */
const reviewingId = signal<number | null>(null);
/** Что не получилось при последнем добавлении — по строке на файл */
const errors = signal<readonly string[]>([]);

const byId = (id: number | null) => entrants.value.find((e) => e.id === id);

// ── добавить и убрать ──

/**
 * Добавить участника. Возвращает текст ошибки или null.
 * inheritThink — готовый think: гибрид берёт его у мамы, её код уже разрешили.
 */
function add(file: unknown, source: Source, inheritThink: Think | null = null): string | null {
  try {
    const now = untracked(entrants);
    const entrant = makeEntrant(file, source, CAR_COLORS[now.length % CAR_COLORS.length]);
    if (inheritThink) entrant.think = inheritThink;
    else if (entrant.code && source === 'mine') approveCode(entrant); // свой код — свой браузер
    const others = source === 'mine' ? now.filter((e) => e.source !== 'mine') : now; // мой чемпион — один, свежий
    entrants.value = [...others, entrant];
    return null;
  } catch (e) {
    return messageOf(e);
  }
}

/** Добавить файл или бросить ошибку: так его можно отдать в eachJsonFile */
function addFile(file: unknown): void {
  const error = add(file, 'file');
  if (error) throw new Error(error);
}

/** Файлы участников — все сразу и по порядку; ошибки — по каждому плохому файлу, хорошие всё равно добавятся */
async function addFiles(files: Iterable<File>): Promise<void> {
  errors.value = await eachJsonFile(files, addFile);
}

/** Показать ошибки последнего действия (null — это действие удалось) */
function showErrors(list: (string | null)[]): void {
  errors.value = list.filter((x): x is string => !!x);
}

/** Твой мозг — в гонку (кнопка в списке и у «Старта», пока его там нет) */
export function addMine(): void {
  const file = toCarFile();
  if (!file) return showBanner('Сначала обучи мозг: на «Я учу» или «Учится само»');
  showErrors([add(file, 'mine')]);
  emit('did', 'race:mine');
}

/**
 * Ты сам за рулём — против ботов и своего мозга. Мозга у этой машины нет: ею правят клавиши и пульт
 * (race-run.ts отдаёт её пульт в manual-drive.ts), а сенсоры — твоей сборки, чтобы было видно, что видит мозг
 */
export function addDriver(): void {
  const now = untracked(entrants);
  if (now.some((e) => e.source === 'driver')) return;
  const { color, body } = state.profile;
  // «Ты» — коротко, чтобы влезло в табло-флапы; твой мозг в той же гонке едет под именем машины
  const driver: Entrant = {
    name: 'Ты', color, body: body ?? null, sensors: { ...state.config.sensors },
    sizes: [], brain: { layers: [] }, thinkId: '', code: null, file: {}, think: null, id: ++lastId, source: 'driver',
  };
  entrants.value = [...now, driver];
}

/**
 * Вызов по ссылке: дуэль — машина друга, ты за рулём и твой мозг (если он есть). Боты уходят — не мешают.
 * Файл из ссылки уже проверен и своего кода в нём нет (engine/course/challenge.ts). Бросает Error
 */
export function meetChallenger(file: object): Entrant {
  entrants.value = [];
  const error = add(file, 'friend');
  if (error) throw new Error(error);
  addDriver();
  const mine = toCarFile();
  if (mine) add(mine, 'mine');
  return untracked(entrants)[0] as Entrant;
}

function remove(id: number): void {
  entrants.update((list) => list.filter((e) => e.id !== id));
  picks.update((list) => list.filter((x) => x !== id));
}

// ── проверка чужого кода: машина едет только после «Разрешить» ──

function allow(entrant: Entrant): void {
  reviewingId.value = null;
  try {
    const approved = { ...entrant };
    approveCode(approved);
    entrants.update((list) => list.map((e) => (e.id === entrant.id ? approved : e)));
    showErrors([]);
  } catch (e) {
    showErrors([`${entrant.name}: ${messageOf(e)}`]);
  }
}

function reject(entrant: Entrant): void {
  reviewingId.value = null;
  remove(entrant.id);
}

// ── скрещивание ──

const picked = () => picks.value.map(byId).filter((e): e is Entrant => !!e);

function togglePick(id: number, on: boolean): void {
  const rest = picks.peek().filter((x) => x !== id);
  picks.value = on ? [...rest, id].slice(-2) : rest; // третья галочка снимает самую первую
}

function cross(): void {
  const [mom, dad] = untracked(picked);
  if (!mom || !dad || !canCross(mom, dad)) return;
  let file: object;
  try {
    file = childFile(mom, dad);
  } catch (e) {
    return showErrors([`Ошибка в crossover(): ${messageOf(e)}`]);
  }
  picks.value = [];
  showErrors([add(file, 'cross', mom.think)]);
}

// ── перетащить файлы на трассу ──

onTrackDrop(() => state.tab === 'race', (data) => addFiles(data.files));

// ── вид ──

const describe = (e: Entrant) => e.source === 'driver' ? 'за рулём · стрелки или пульт'
  : `${SOURCE_LABEL[e.source]} · ${thinkVariant(e.thinkId)?.title ?? e.thinkId} · ${e.sizes.join('-')}`;

function EntrantRow({ entrant }: { entrant: () => Entrant }): Node {
  const id = untracked(entrant).id; // id — ключ строки, у неё он не меняется
  const name = () => entrant().name;
  return (
    <li>
      <CarDot look={entrant} />
      <span>
        {name} <span className="kind">{() => describe(entrant())}</span>
        <Show when={() => !entrant().think && entrant().source !== 'driver'}>
          {() => <button className="btn small review-btn" onClick={() => (reviewingId.value = id)}>Свой код — проверить</button>}
        </Show>
      </span>
      <input type="checkbox" disabled={() => entrant().source === 'driver'} checked={() => picks.value.includes(id)} aria={{ ariaLabel: () => `Выбрать ${name()} для скрещивания` }}
        onChange={(e) => togglePick(id, e.currentTarget.checked)} />
      <button className="remove" aria={{ ariaLabel: () => `Убрать ${name()}` }} onClick={() => remove(id)}>×</button>
    </li>
  );
}

function PasteJson(): Node {
  const text = signal('');
  const addPasted = () => {
    if (!text.value.trim()) return;
    try {
      addFile(parseJson(text.value.trim()));
      showErrors([]);
    } catch (e) {
      showErrors([messageOf(e)]);
    }
    text.value = '';
  };
  return (
    <details>
      <summary>Вставить JSON текстом</summary>
      <textarea id="rPaste" rows={5} placeholder='{"format":"ai-race/car@3", ...}' aria={{ ariaLabel: 'JSON участника' }}
        value={text} onInput={(e) => (text.value = e.currentTarget.value)} />
      <button className="btn small" id="rPasteAdd" onClick={addPasted}>Добавить</button>
    </details>
  );
}

export function Entrants(): Node {
  const crossable = () => {
    const [mom, dad] = picked();
    return !!mom && !!dad && canCross(mom, dad);
  };
  // чей код читаем — списком из одного: у нового участника и окно новое, прокрученное к нему
  const reviewing = () => {
    const entrant = byId(reviewingId.value);
    return entrant && !entrant.think && entrant.code ? [{ ...entrant, code: entrant.code }] : [];
  };
  return (
    <section className="block">
      <h2>Участники</h2>
      <ul className="entrants" id="rList">
        <For each={entrants} by={(e) => e.id}>{(entrant) => <EntrantRow entrant={entrant} />}</For>
        <Show when={() => !entrants.value.length}>{() => <li className="kind">Нет участников</li>}</Show>
      </ul>
      <div className="row">
        <button className="btn small" id="rAddMine" onClick={addMine}>+ Мой мозг</button>
        <button className="btn small" id="rAddDriver" disabled={() => entrants.value.some((e) => e.source === 'driver')} onClick={addDriver}>+ Я за рулём</button>
        <FileButton id="rFiles" multiple onFiles={addFiles}>Загрузить .json</FileButton>
        <button className="btn small" id="rCross" disabled={() => !crossable()} onClick={cross}>Скрестить</button>
      </div>
      <p className="hint" id="rCrossNote">{() => crossNote(picked()[0], picked()[1])}</p>
      <For each={reviewing} by={(e) => e.id}>
        {(entrant) => {
          const shown = untracked(entrant);
          return <Review entrant={shown} onAllow={() => allow(shown)} onReject={() => reject(shown)} />;
        }}
      </For>
      <PasteJson />
      <p className="hint">Файлы можно перетащить прямо на трассу.</p>
      <ErrorNote id="rError" text={errors} />
    </section>
  );
}

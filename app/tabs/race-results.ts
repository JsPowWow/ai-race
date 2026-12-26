// «Гонка», итоги: кто за кем, что писать в таблице и кому какая номинация.
// Только расчёт — без страницы: его легко читать и проверять отдельно.
import { carReport, kmh } from '../../engine/world/car.ts';
import type { Car, CarReport } from '../../engine/world/car.ts';
import type { Track } from '../../engine/world/track.ts';
import { secs, pct, num, bumpsText } from '../format.ts';

/** Машина в заезде и тот, кто её привёз */
export type Racer<Who extends { name: string } = { name: string }> = { entrant: Who; car: Car };

/** Карточка итогов: номинация, а you — твоё место и совет */
export type Award = { title: string; text: string; you?: boolean };

const finished = (car: Car) => car.status === 'finished';
/** Группа в таблице: доехал, ещё едет, сошёл */
const group = (car: Car) => (car.status === 'finished' ? 0 : car.status === 'driving' ? 1 : 2);

/**
 * Места: сначала доехавшие (кто быстрее), потом кто ещё едет, потом сошедшие (кто дальше уехал).
 * Сошедший не стоит над едущими, даже если разбился дальше их: посреди гонки «первый — в бордюре» только путает
 */
export function standings<R extends Racer>(racers: readonly R[]): R[] {
  return [...racers].sort((a, b) => {
    const g = group(a.car) - group(b.car);
    if (g) return g;
    return finished(a.car) ? (a.car.finishTick ?? 0) - (b.car.finishTick ?? 0) : b.car.bestS - a.car.bestS;
  });
}

/** Что писать в таблице: время финиша, сколько проехал или почему сошёл */
export function resultText(car: Car, track: Track): string {
  const done = pct(carReport(car, track).progressPct);
  if (car.status === 'finished') return car.bumps ? `${secs(car.finishTick ?? car.ticks)} · ${bumpsText(car.bumps)}` : secs(car.finishTick ?? car.ticks);
  if (car.status === 'driving') return done;
  const why = car.status === 'crashed' ? (car.crashedInto === 'car' ? 'авария' : 'бордюр') : 'сошёл';
  return `${why} · ${done}`;
}

/** Тот, у кого score больше всех (или null, если список пуст) */
function best<T>(list: T[], score: (x: T) => number): T | null {
  let top: T | null = null;
  for (const x of list) if (top === null || score(x) > score(top)) top = x;
  return top;
}

/** Номинации после финиша: победитель, самая эпичная авария, почти доехал, самый плавный ход */
export function nominations(racers: readonly Racer[], track: Track): Award[] {
  type Result = { name: string; car: Car; report: CarReport };
  const all: Result[] = racers.map(({ entrant, car }) => ({ name: entrant.name, car, report: carReport(car, track) }));
  const done = all.filter((x) => finished(x.car));
  const awards: Award[] = [];

  const winner = best(done, (x) => -(x.car.finishTick ?? Infinity));
  if (winner) awards.push({ title: 'Победитель', text: `${winner.name} — ${secs(winner.car.finishTick ?? winner.car.ticks)}` });

  const crash = best(all.filter((x) => x.car.status === 'crashed'), (x) => x.car.crashSpeed);
  if (crash) {
    const into = crash.car.crashedInto === 'car' ? 'в машину' : 'в бордюр';
    awards.push({ title: 'Самая эпичная авария', text: `${crash.name}: ${into} на ${kmh(crash.car.crashSpeed)} км/ч` });
  }

  const almost = best(all.filter((x) => !finished(x.car)), (x) => x.report.progressPct);
  if (almost && almost.report.progressPct > 50) awards.push({ title: 'Почти доехал', text: `${almost.name}: ${pct(almost.report.progressPct)} трассы` });

  // плавность — по тому, сколько дёргал руль за тик: сравнивать есть смысл, только если доехали двое и больше
  const smooth = best(done, (x) => -x.report.wiggle / x.report.ticks);
  if (smooth && done.length > 1) awards.push({ title: 'Самый плавный ход', text: `${smooth.name}: меньше всех дёргал руль` });
  return awards;
}

/**
 * Боты-примеры: как их учили и чему это учит. «Дедушка» сходит нарочно — он переобучен,
 * и без объяснения это выглядит как сломанный бот, а с ним — как урок
 */
const BOT_LESSONS: Record<string, { title: string; text: string }> = {
  Дедушка: {
    title: 'Почему сошёл Дедушка',
    text: 'Его учили только на «Разминке» и без машин: дорогу он запомнил, а ездить не научился. Это переобучение — подробнее на «Экзамене».',
  },
};

/** Карточка «почему сошёл» для бота-примера, если он не доехал; null — объяснять нечего */
export function botLesson(racers: readonly Racer<{ name: string; source: string }>[]): Award | null {
  const lost = racers.find((r) => r.entrant.source === 'bot' && BOT_LESSONS[r.entrant.name] && r.car.status !== 'finished' && r.car.status !== 'driving');
  return lost ? BOT_LESSONS[lost.entrant.name] : null;
}

/**
 * Итог для тебя — первая карточка после гонки: место и что делать дальше. Проигрыш без подсказки — тупик:
 * новичок видит номинации ботов и не знает, куда идти. null — твоего мозга в гонке не было.
 */
export function yourRace<R extends Racer<{ name: string; source: string }>>(
  racers: readonly R[], track: Track,
): Award | null {
  const order = standings(racers);
  const place = order.findIndex((r) => r.entrant.source === 'mine');
  if (place === -1) return null;
  const { car } = order[place];
  const title = `Ты — ${place + 1}-й из ${order.length}`;
  const done = pct(carReport(car, track).progressPct);
  if (car.status === 'finished') {
    const time = secs(car.finishTick ?? car.ticks);
    if (place === 0) return { title, text: `${time} — быстрее всех! Впиши другой seed и попробуй новую трассу: победа должна быть не случайной.` };
    const lead = order[0];
    const gap = ((car.finishTick ?? 0) - (lead.car.finishTick ?? 0)) / 60;
    return { title, text: `${time}, отстал от ${lead.entrant.name} на ${num(gap)} с. Мозг доезжает — научи его ехать смелее: поучи рой подольше.` };
  }
  if (car.status === 'crashed' && car.crashedInto === 'car') {
    return { title, text: `авария на ${done} — мозг не умеет объезжать машины. Поучи рой с «Попутные и встречные».` };
  }
  if (car.status === 'crashed') {
    return { title, text: `бордюр на ${done} — на этой дороге мозг теряется. Поучи рой подольше — или дай ему глаза дальше: «Профиль» → «Сборка», сенсоры длиннее и больше.` };
  }
  return { title, text: `не доехал, проехал ${done} — мозг ползёт или встал. Посмотри на «Экзамене», где он теряется.` };
}

/** Итог, когда ты ехал сам: место и мостик к уроку — «научи мозг ехать, как ты». null — ты не ехал */
export function driverRace<R extends Racer<{ name: string; source: string }>>(
  racers: readonly R[], track: Track,
): Award | null {
  const order = standings(racers);
  const place = order.findIndex((r) => r.entrant.source === 'driver');
  if (place === -1) return null;
  const { car } = order[place];
  const title = `За рулём — ${place + 1}-й из ${order.length}`;
  if (car.status === 'finished') {
    const time = secs(car.finishTick ?? car.ticks);
    if (place === 0) return { title, text: `${time} — ты быстрее всех! Теперь научи мозг ехать, как ты: на «Я учу» твои заезды станут его примерами.` };
    const lead = order[0];
    const gap = ((car.finishTick ?? 0) - (lead.car.finishTick ?? 0)) / 60;
    return { title, text: `${time}, ${lead.entrant.name} быстрее на ${num(gap)} с. Ещё попытка — «Заново»; или посмотри из его машины, где он срезает.` };
  }
  const done = pct(carReport(car, track).progressPct);
  if (car.status === 'crashed') return { title, text: `${car.crashedInto === 'car' ? 'авария' : 'бордюр'} на ${done}. На старт — «Заново». Совет: в повороте отпусти газ заранее.` };
  return { title, text: `не доехал, проехал ${done}. На старт — «Заново».` };
}

/**
 * Серия побед для цели урока 5: трассы (seed), на которых твой мозг обогнал всех ботов, подряд.
 * won: true — обогнал, false — кто-то из ботов впереди, null — твоего мозга в гонке не было (серия та же).
 * Та же трасса ещё раз не считается: «не перебирая» — победа должна быть на новой дороге.
 */
export function winStreak(seeds: readonly string[], seed: string, won: boolean | null): string[] {
  if (won === null) return [...seeds];
  if (!won) return [];
  return seeds.includes(seed) ? [...seeds] : [...seeds, seed];
}

/** Твой мозг обогнал всех ботов? null — его нет в гонке */
export function beatBots<R extends Racer<{ name: string; source: string }>>(racers: readonly R[]): boolean | null {
  const order = standings(racers);
  const mine = order.findIndex((r) => r.entrant.source === 'mine');
  if (mine === -1) return null;
  return finished(order[mine].car) && order.slice(0, mine).every((r) => r.entrant.source !== 'bot');
}

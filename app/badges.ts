/**
 * Значки за открытия (#14): маленькие награды за шаги игры — только в этом браузере, без сервера и рейтингов.
 * Значок приходит от шага урока (событие `did`, см. app/lessons.ts): вкладки про значки не знают.
 */

export type Badge = { id: string; title: string; text: string };

/** Все значки по порядку игры. text — за что дают: его видно и до того, как значок получен */
export const BADGES: readonly Badge[] = [
  { id: 'lap', title: 'Первый круг', text: 'Проехать круг самому на «Я учу»' },
  { id: 'clean', title: 'Ни царапины', text: 'Доехать заезд на «Я учу» без единого удара' },
  { id: 'grown', title: 'Мозг подрос', text: 'Новый вариант мозга обогнал прежний на контрольном заезде' },
  { id: 'maze', title: 'Память роя', text: 'Рой проехал две развилки «Развилки» подряд' },
  { id: 'code', title: 'Свой код', text: 'Применить свой файл на вкладке «Код»' },
  { id: 'overfit', title: 'Поймал переобучение', text: 'Экзамен: знакомые трассы — да, незнакомые — нет' },
  { id: 'exam', title: 'Экзамен без сходов', text: 'Мозг доехал все трассы «Экзамена»' },
  { id: 'bots', title: 'Быстрее ботов', text: 'Твой мозг первым на финише «Гонки»' },
  { id: 'hands', title: 'Сам быстрее всех', text: 'Обогнать ботов на «Гонке», когда ведёшь сам' },
  { id: 'challenge', title: 'Вызов брошен', text: 'Отправить другу ссылку-вызов' },
  { id: 'sealed', title: 'Работа запечатана', text: 'Скачать файл для сдачи на финал' },
];

/** Какой шаг какой значок приносит. `code:fitness`, `code:think`… — все файлы кода дают один значок */
const BY_STEP: Record<string, string> = {
  'teach:lap': 'lap',
  'teach:clean': 'clean',
  'brain:better': 'grown',
  'train:maze': 'maze',
  'exam:overfit': 'overfit',
  'exam:all': 'exam',
  'race:won': 'bots',
  'race:hands': 'hands',
  'race:challenge': 'challenge',
  sealed: 'sealed',
};
const badgeOf = (step: string): string | undefined => (step.startsWith('code:') ? 'code' : BY_STEP[step]);

/** Шаг сделан: какие значки теперь есть и какой из них новый (null — новых нет) */
export function earn(earned: readonly string[], step: string): { earned: string[]; fresh: Badge | null } {
  const id = badgeOf(step);
  if (!id || earned.includes(id)) return { earned: [...earned], fresh: null };
  return { earned: [...earned, id], fresh: BADGES.find((b) => b.id === id) ?? null };
}

// Рецепт роя одной строкой на поколение (#30): что поменяли с прошлого поколения — отметка на графике роста.
// Так видно, что помогло: включил «Штраф за виляние» — и линия пошла вверх (или нет).
import { FITNESS_PARTS, MUTATIONS } from '../../engine/learn/recipes.ts';
import { TRAFFIC_LEVELS, type TrafficLevel } from '../../engine/world/traffic.ts';
import { num } from '../format.ts';

/** Чем рой учился в этом поколении */
export type SwarmSetup = {
  track: string; traffic: TrafficLevel; parts: string[]; own: boolean;
  mutation: string; rate: number; population: number; parents: 1 | 2; think: string;
  /** Сколько раз правили файлы student/ с открытия страницы: { mutate: 2 } — mutate.js поправлен дважды */
  code: Record<string, number>;
};

const partTitle = (id: string) => `«${FITNESS_PARTS[id]?.title ?? id}»`;
const trafficTitle = (id: TrafficLevel) => (TRAFFIC_LEVELS.find((t) => t.id === id)?.title ?? id).toLowerCase();

/** Что поменялось — короткими строками («+ «Штраф за виляние»», «мутация 0,10 → 0,20»); первое поколение — пусто */
export function setupChanges(before: SwarmSetup | null, now: SwarmSetup): string[] {
  if (!before) return [];
  const out: string[] = [];
  if (before.track !== now.track) out.push(`трасса «${now.track}»`);
  if (before.traffic !== now.traffic) out.push(`машины: ${trafficTitle(now.traffic)}`);
  for (const id of now.parts) if (!before.parts.includes(id)) out.push(`+ ${partTitle(id)}`);
  for (const id of before.parts) if (!now.parts.includes(id)) out.push(`− ${partTitle(id)}`);
  if (before.own !== now.own) out.push(now.own ? 'свой fitness из fitness.js' : 'фитнес по галочкам');
  if (before.mutation !== now.mutation) out.push(now.mutation === 'own' ? 'дети: мой mutate.js и crossover.js' : `дети: «${MUTATIONS[now.mutation]?.title ?? now.mutation}»`);
  if (before.rate !== now.rate) out.push(`мутация ${num(before.rate, 2)} → ${num(now.rate, 2)}`);
  if (before.population !== now.population) out.push(`машин ${before.population} → ${now.population}`);
  if (before.parents !== now.parents) out.push(`родителей ${now.parents}`);
  if (before.think !== now.think) out.push(`думает «${now.think}»`);
  for (const [id, n] of Object.entries(now.code)) if (n !== (before.code[id] ?? 0)) out.push(`поправил ${id}.js`);
  return out;
}

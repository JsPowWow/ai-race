// Живая цель урока (#30): вкладка сообщает, далеко ли до цели, а карточка урока (app/lesson.tsx) рисует полоску.
// Вкладки друг друга не знают — общаются через этот маленький общий модуль, как через state.ts.
import { signal } from '@reely/dommy';

/** Далеко ли до цели: доля пути 0…1, что сказать и достигнута ли */
export type Goal = { share: number; text: string; reached: boolean };

const goals = signal<Readonly<Record<string, Goal>>>({});

/** Цель урока на вкладке tab (не сообщали — null) */
export const goalOf = (tab: string): Goal | null => goals.value[tab] ?? null;

/** Вкладка сообщает, где ты относительно цели её урока */
export function reportGoal(tab: string, goal: Goal): void {
  goals.update((all) => ({ ...all, [tab]: goal }));
}

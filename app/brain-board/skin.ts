// Вид «Табло мозга» (#17): встроенные палитры — та же схема, другая шкала жара. Только цвета, без кода:
// свой скин игрока был бы чужим кодом на странице. Выбор помнит браузер; все табло на странице меняются вместе.
import { effect } from '@reely/dommy';
import { stored } from '../storage.ts';
import { lookChanged } from '../look.ts';

export const SKINS = [
  { id: 'fire', title: 'Огонь' },
  { id: 'ice', title: 'Лёд' },
  { id: 'phosphor', title: 'Фосфор' },
] as const;
type SkinId = (typeof SKINS)[number]['id'];
const isSkin = (saved: unknown): saved is SkinId => SKINS.some((s) => s.id === saved);

export const brainSkin = stored<SkinId>('brainSkin', 'fire', isSkin);

/** Следующий вид по кругу */
export const nextSkin = (): void => {
  const at = SKINS.findIndex((s) => s.id === brainSkin.peek());
  brainSkin.value = SKINS[(at + 1) % SKINS.length].id;
};
export const skinTitle = (): string => SKINS.find((s) => s.id === brainSkin.value)?.title ?? '';

// токены --bb-* (tokens.css) переключает атрибут на <html>; холсты перечитывают цвета по lookChanged
let first = true;
effect(() => {
  document.documentElement.dataset.brainSkin = brainSkin.value;
  if (!first) lookChanged();
  first = false;
});

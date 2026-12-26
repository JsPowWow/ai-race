/**
 * Значки за открытия (#14): копятся в этом браузере, приходят от шагов игры (событие `did`).
 * Новый значок — короткая плашка внизу экрана; все — на полке в «Профиле».
 */
import { signal, mount, Show } from '@reely/dommy';
import { debounced } from '@reely/dommy-kit';
import { isString } from '@reely/basics';
import { on } from '../state.ts';
import { element } from '../dom.ts';
import { stored } from '../storage.ts';
import { BADGES, earn } from '../badges.ts';
import type { Badge } from '../badges.ts';

const isIds = (saved: unknown): saved is string[] => Array.isArray(saved) && saved.every(isString);
/** id полученных значков, по порядку получения */
const earned = stored<string[]>('badges', [], isIds);

/** Плашка «Новый значок»: держится несколько секунд */
const fresh = signal<Badge | null>(null);
const hideSoon = debounced(() => (fresh.value = null), 4500);

/** Слушать шаги игры и показывать плашку. Зовёт main.ts один раз */
export function startBadges(): void {
  on('did', (step) => {
    const now = earn(earned.peek(), step);
    if (!now.fresh) return;
    earned.value = now.earned;
    fresh.value = now.fresh;
    hideSoon();
  });
  mount(element('#badgeToast'), () => (
    <Show when={fresh}>{(b) => (
      <div className="badge-toast-card">
        <span className="badge-medal" aria={{ ariaHidden: true }}>★</span>
        <span><small>Новый значок</small><b>{() => b().title}</b></span>
      </div>
    )}</Show>
  ));
}

/** Полка значков: полученные — яркие, остальные — бледные, с подсказкой, за что их дают */
export function BadgeShelf(): Node {
  const has = (id: string) => earned.value.includes(id);
  return (
    <section className="block badges" aria-labelledby="badgesTitle">
      <h2 id="badgesTitle">Значки <small className="badges-count">{() => `${earned.value.length} из ${BADGES.length}`}</small></h2>
      <ul className="badge-list">
        {BADGES.map((b) => (
          <li className="badge-item" data-earned={() => String(has(b.id))}>
            <span className="badge-medal" aria={{ ariaHidden: true }}>{() => (has(b.id) ? '★' : '☆')}</span>
            <span><b>{b.title}</b><small>{b.text}</small></span>
            <span className="sr-only">{() => (has(b.id) ? 'получен' : 'ещё нет')}</span>
          </li>
        ))}
      </ul>
      <p className="hint">Значки живут только в этом браузере — это не рейтинг, а заметки на память.</p>
    </section>
  );
}

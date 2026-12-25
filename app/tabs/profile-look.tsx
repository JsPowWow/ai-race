// «Профиль», облик машины: имя, цвет и кузов. Их видно на всех трассах, в таблице гонки и на стриме финала.
import { state, persist, CAR_COLORS } from '../state.ts';
import { NAME_MAX } from '../../engine/course/car-file.ts';
import { fromEvents } from '../signals.ts';
import { Seg } from '../components/controls.tsx';
import type { BodyKind } from '../../engine/world/car.ts';
import { Showroom } from './profile-showroom.tsx';

/** Кузова — только облик: размер у всех один, в заезде ничего не меняется */
const BODY_TITLES: { id: BodyKind; title: string }[] = [
  { id: 'sedan', title: 'Седан' }, { id: 'sport', title: 'Спорткар' }, { id: 'hatch', title: 'Хэтчбек' },
  { id: 'pickup', title: 'Пикап' }, { id: 'minivan', title: 'Минивэн' },
];

/** Облик выбранной машины: пересели в другую (car) или поменяли этот (save) — перечитываем */
const profile = fromEvents(['car', 'save'], () => state.profile);

function setColor(color: string): void {
  state.profile.color = color;
  persist();
}

function setBody(body: BodyKind): void {
  state.profile.body = body;
  persist();
}

export function Look(): Node {
  const custom = () => !CAR_COLORS.includes(profile().color);
  return (
    <section className="block look">
      <h2>Облик</h2>
      <Showroom />
      <div className="field">
        <label htmlFor="pName">Имя машины</label>
        <input type="text" id="pName" maxLength={NAME_MAX} placeholder="Например, Торетто"
          value={() => profile().name}
          onInput={(e) => {
            state.profile.name = e.currentTarget.value;
            persist();
          }} />
      </div>
      <div className="colors" id="pColors" aria={{ role: 'radiogroup', ariaLabel: 'Цвет машины' }}>
        {CAR_COLORS.map((color) => (
          <button data-color={color} styles={{ background: color }} onClick={() => setColor(color)}
            aria={{ role: 'radio', ariaLabel: `Цвет ${color}`, ariaChecked: () => profile().color === color }} />
        ))}
        <label className={() => (custom() ? 'custom-color on' : 'custom-color')} title="Свой цвет"
          styles={{ background: () => (custom() ? profile().color : '') }}>
          <input type="color" id="pColorCustom" aria={{ ariaLabel: 'Свой цвет' }}
            value={() => profile().color} onChange={(e) => setColor(e.currentTarget.value)} />
        </label>
      </div>
      <div className="field stack">
        <span className="lbl">Кузов — только облик: размер у всех один</span>
        <Seg label="Кузов машины" items={BODY_TITLES} value={() => profile().body ?? 'sedan'} pick={setBody} />
      </div>
    </section>
  );
}

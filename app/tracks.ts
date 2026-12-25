// Трассы для страницы: по seed строятся один раз и дальше берутся из памяти;
// список для выбора — один на «Я учу» и «Учится само»: где ездишь сам, там может учиться и рой.
import { generateTrack, TRAINING_TRACKS, DRIVE_TRACKS, type Track, type TrainingTrack } from '../engine/world/track.ts';
import type { Choice } from './components/controls.tsx';

const cache = new Map<string, Track>();

export function seedTrack(seed: string): Track {
  let track = cache.get(seed);
  if (!track) cache.set(seed, (track = generateTrack(seed)));
  return track;
}

/** Длинные — покататься: у них в названии видно, чем они другие */
const longTitle = ({ name, lanes }: TrainingTrack) => `${name} · длинная${lanes ? `, ${lanes} полосы` : ''}`;

/** Сначала трассы уроков, потом длинные: «Шоссе», «Серпантин», «Горки» */
export const TRACK_CHOICES: Choice[] = [
  ...TRAINING_TRACKS.map(({ id, name }) => ({ id, title: name })),
  ...DRIVE_TRACKS.map((t) => ({ id: t.id, title: longTitle(t) })),
];

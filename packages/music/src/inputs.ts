// The music values this package gives, and their ranges. @genocode/core has the same list for the
// `music` input creatures read (docs/LANGUAGE.md section 16); inputs.test.ts checks they stay alike.

/** The names of the music values. */
export const MUSIC_FIELDS = [
  "bass",
  "mid",
  "high",
  "level",
  "hit",
  "bass_hit",
  "mid_hit",
  "high_hit",
  "tempo",
  "energy",
  "bright",
  "rough",
  "balance",
  "note",
  "clear",
  "key",
  "major",
  "pitch",
  "quiet",
  "build",
  "drop",
  "change",
  "words",
  "chorus",
  "position",
] as const;

/** Every music value by name. */
export type MusicInputs = Record<(typeof MUSIC_FIELDS)[number], number>;

/** The least and greatest value of the music values that don't run from 0 to 1. */
export const MUSIC_RANGES: Readonly<Partial<Record<keyof MusicInputs, readonly [number, number]>>> =
  { balance: [-1, 1], note: [0, 360], key: [0, 360], position: [0, 600] };

/** The least and greatest value a music value takes. */
export function musicRange(field: keyof MusicInputs): readonly [number, number] {
  return MUSIC_RANGES[field] ?? [0, 1];
}

/** Every music value at 0, as when no music is playing. */
export function silence(): MusicInputs {
  return Object.fromEntries(MUSIC_FIELDS.map((f) => [f, 0])) as MusicInputs;
}

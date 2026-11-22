/**
 * The one color scale for scores: list badges, map pins and the share card. Dependency-free (the
 * `sharePage` function compiles it too).
 *
 * The lines sit where the rating spectrum's gradient visibly turns from one color to the next
 * (halfway between its color anchors in `rankingEngine.ts`: pink 3.4, amber 5.0, cyan 6.5, teal 7.7,
 * green 8.8), so a score looks like the spot on the bar where you'd tap it.
 */
export type ScoreTone = 'rose' | 'amber' | 'cyan' | 'teal' | 'jade';

/** Lowest score of each tone above red, in order */
export const SCORE_TONE_LINES: ReadonlyArray<readonly [number, ScoreTone]> = [
  [8.3, 'jade'],
  [7.1, 'teal'],
  [5.8, 'cyan'],
  [4.2, 'amber'],
];

export function scoreTone(score: number): ScoreTone {
  // One decimal is what's shown, so a 4.15 that reads "4.2" gets 4.2's color
  const shown = Math.round(score * 10) / 10;
  return SCORE_TONE_LINES.find(([from]) => shown >= from)?.[1] ?? 'rose';
}

/** Solid fills (Tailwind 600s) for pins and the share card, with white text on top */
export const SCORE_TONE_HEX: Record<ScoreTone, string> = {
  jade: '#059669',
  teal: '#0d9488',
  cyan: '#0891b2',
  amber: '#d97706',
  rose: '#e11d48',
};

/** Light rings (Tailwind 300s) around a solid fill */
export const SCORE_TONE_RING_HEX: Record<ScoreTone, string> = {
  jade: '#6ee7b7',
  teal: '#5eead4',
  cyan: '#67e8f9',
  amber: '#fcd34d',
  rose: '#fda4af',
};

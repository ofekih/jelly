import { describe, expect, it } from 'vitest';
import { scoreTone } from './scoreColors';
import { spectrumGradient } from './rankingEngine';

describe('scoreTone', () => {
  it('follows where the rating bar changes color', () => {
    expect([2.4, 4.1, 4.2, 5.1, 5.7, 5.8, 7.0, 7.1, 8.2, 8.3, 9.6].map(scoreTone)).toEqual([
      'rose', 'rose', 'amber', 'amber', 'amber', 'cyan', 'cyan', 'teal', 'teal', 'jade', 'jade',
    ]);
  });

  it('colors a score by the number shown', () => {
    expect(scoreTone(4.16)).toBe('amber'); // shows 4.2
    expect(scoreTone(4.14)).toBe('rose'); // shows 4.1
  });

  it('keeps the gradient anchors the lines are halfway between', () => {
    // If these anchors move, move SCORE_TONE_LINES with them
    const g = spectrumGradient(true);
    for (const [color, pct] of [['#fb7185', 26.7], ['#f59e0b', 44.4], ['#06b6d4', 61.1], ['#14b8a6', 74.4], ['#10b981', 86.7]] as const) {
      expect(g).toContain(`${color} ${pct}%`);
    }
  });
});

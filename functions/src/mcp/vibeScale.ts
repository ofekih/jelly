import {
  CATEGORY_GROUP,
  CATEGORY_LABEL,
  GROUP_LABEL,
  type RestaurantEntry,
  type SpotCategory,
} from '../../../src/types';
import { GROUP_COPY } from '../../../src/lib/groups';
import { RATING_TIERS, getRatingTier, getVibeLabel } from '../../../src/lib/ratingTiers';

export const VIBE_IDS = [
  'disaster',
  'terrible',
  'bad',
  'subpar',
  'underwhelming',
  'meh',
  'passable',
  'decent',
  'pleasant',
  'good',
  'very_good',
  'really_liked_it',
  'great',
  'really_great',
  'loved_it',
  'really_loved_it',
  'incredible',
  'unforgettable',
  'near_perfect',
  'flawless',
] as const;

export type VibeId = (typeof VIBE_IDS)[number];
export type VibeLean = 'lower' | 'middle' | 'upper';

interface InternalVibeBand {
  id: VibeId;
  tier: string;
  head: string;
  from: number;
  to: number;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function slugifyHead(head: string): VibeId {
  return head
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') as VibeId;
}

const RAW_BANDS = RATING_TIERS.flatMap((tier) =>
  tier.bands.map((band) => ({
    id: slugifyHead(band.head),
    tier: tier.name,
    head: band.head,
    from: band.from,
  }))
);

const INTERNAL_BANDS: InternalVibeBand[] = RAW_BANDS.map((band, idx) => ({
  ...band,
  to: idx + 1 < RAW_BANDS.length ? round1(RAW_BANDS[idx + 1].from - 0.1) : 10.0,
}));

const BAND_BY_ID = new Map<VibeId, InternalVibeBand>(INTERNAL_BANDS.map((b) => [b.id, b]));

const NUMERIC_RATING_RE = /^\s*\d+(?:\.\d+)?(?:\s*(?:\/\s*10|out\s+of\s+10))?\s*$/i;

/**
 * Resolves a verbal vibe identifier (slug, head, or full "Head · Tail" description) to a canonical
 * `VibeId`. Explicitly rejects numeric ratings so callers never pass raw human 1-10 numbers.
 */
export function resolveVibe(input: string): VibeId {
  const trimmed = input.trim();
  if (!trimmed || NUMERIC_RATING_RE.test(trimmed)) {
    throw new Error(
      'Do not pass a numeric score. Match the user’s qualitative reaction to one of the 20 verbal vibe labels from get_vibe_scale (e.g. "good", "very_good", "great", "loved_it").'
    );
  }

  const headPart = trimmed.split('·')[0].trim();
  const normalizedSlug = headPart
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  if (BAND_BY_ID.has(normalizedSlug as VibeId)) {
    return normalizedSlug as VibeId;
  }

  for (const band of INTERNAL_BANDS) {
    if (band.head.toLowerCase() === headPart.toLowerCase()) {
      return band.id;
    }
  }

  throw new Error(
    `Unknown vibe "${input}". Call get_vibe_scale first and pick one of: ${VIBE_IDS.join(', ')}.`
  );
}

/**
 * Server-side conversion from a qualitative `(vibe, lean)` pair to jelly's calibrated 1.0–10.0
 * spectrum rating. Never expose the returned number in MCP responses.
 */
export function vibeToRating(vibe: VibeId, lean: VibeLean = 'middle'): number {
  const band = BAND_BY_ID.get(vibe);
  if (!band) {
    throw new Error(`Unknown vibe "${vibe}".`);
  }
  const { from, to } = band;
  const steps = Math.round((to - from) * 10);
  if (lean === 'lower') {
    return steps <= 4 ? from : round1(from + (to - from) * 0.2);
  }
  if (lean === 'upper') {
    return steps <= 4 ? to : round1(from + (to - from) * 0.8);
  }
  return round1((from + to) / 2);
}

/**
 * Returns jelly's ordered 20-band verbal vibe ladder tailored to a specific category (plus
 * qualitative user anchor examples without numeric scores) for LLM sentiment calibration.
 */
export function getVibeScaleForCategory(
  category: SpotCategory,
  rankedInCategory: RestaurantEntry[]
) {
  const group = CATEGORY_GROUP[category];
  const copy = GROUP_COPY[group];

  const vibes = INTERNAL_BANDS.map((band) => ({
    id: band.id,
    tier: band.tier,
    head: band.head,
    description: getVibeLabel(band.from, group, category),
  }));

  // Pick up to 1 representative user spot per tier (no numeric scores or ranks exposed)
  const tierOrder = ['Incredible', 'Great', 'Good', 'Mid', 'Skip'];
  const userAnchors: Array<{ name: string; tier: string; vibe: string }> = [];
  for (const tierName of tierOrder) {
    const tierDef = RATING_TIERS.find((t) => t.name === tierName);
    if (!tierDef) continue;
    const inTier = rankedInCategory.filter((r) => getRatingTier(r.magicScore).name === tierName);
    if (inTier.length === 0) continue;
    const target = tierDef.zoneRating;
    const best = [...inTier].sort(
      (a, b) => Math.abs(a.magicScore - target) - Math.abs(b.magicScore - target)
    )[0];
    userAnchors.push({
      name: best.name,
      tier: tierName,
      vibe: getVibeLabel(best.magicScore, group, category),
    });
  }

  return {
    category,
    categoryLabel: CATEGORY_LABEL[category],
    group,
    groupLabel: GROUP_LABEL[group],
    conversationPrompts: {
      doneVerb: copy.done,
      tagLabel: copy.tagLabel,
      notePrompt: copy.notePlaceholder,
    },
    calibrationGuidance: [
      'Match the user’s real qualitative sentiment and caveats to one of the 20 ordered vibes below (lowest = disaster, highest = flawless).',
      'Never ask the user for a 1–10 number. If the user casually mentions a number ("9/10", "10/10"), do NOT map it literally—people use 8–10 for ordinary good experiences. Weigh what they actually liked, what fell short, and whether they would go out of their way for it.',
      'Any real flaw or reservation rules out near_perfect and flawless. Reserve incredible..flawless only for true all-time favorites.',
      'If the user’s reaction could sit across 2–3 adjacent vibes, ask 1 brief natural follow-up grounded in the descriptions (e.g. whether it felt worth going out of their way for vs just solid) before starting comparisons.',
      'Use vibe_lean ("lower", "middle", or "upper") to nudge within a band when the user feels slightly cooler or warmer than the band description.',
    ],
    vibes,
    userAnchors,
  };
}

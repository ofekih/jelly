import {
  CATEGORY_GROUP,
  CATEGORY_LABEL,
  GROUP_LABEL,
  type AiNoteVisibility,
  type RestaurantEntry,
  type SpotCategory,
  type SpotGroup,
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

const LEADING_QUESTIONS_BY_GROUP: Record<SpotGroup, string[]> = {
  eat: [
    'What did you order, and did any dish or drink stand out (or disappoint)?',
    'Did it feel like a casual weekly go-to, a nice treat, or somewhere worth going out of your way for?',
  ],
  explore: [
    'What stood out most—specific exhibits, trails, views, or pacing—and was anything underwhelming?',
    'Would you tell friends visiting town to go out of their way for it?',
  ],
  travel: [
    'What made the trip memorable (or frustrating)—neighborhoods, food, vibe, or where you stayed?',
    'Would you want to go back, or was once enough?',
  ],
  watch: [
    'What grabbed you most—acting, writing, atmosphere, or pacing—and did the ending land for you?',
    'Was it fun in the moment, or something you’ll be thinking about and rewatching?',
  ],
  read: [
    'What worked best—voice, characters, pacing, or big ideas—and did any part drag?',
    'How eager are you to recommend it or pick up something else by the author?',
  ],
  play: [
    'What made it fun (or fell flat)—rules, tension, player count, or replayability?',
    'Is it something you want on the table every game night, or only once in a while?',
  ],
};

/**
 * Returns jelly's ordered 20-band verbal vibe ladder tailored to a specific category (plus
 * qualitative user anchor examples without numeric scores) for LLM sentiment calibration.
 */
export function getVibeScaleForCategory(
  category: SpotCategory,
  rankedInCategory: RestaurantEntry[],
  aiNoteVisibility?: AiNoteVisibility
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

  const noteSaving = aiNoteVisibility
    ? {
        defaultVisibility: aiNoteVisibility,
        targetField: aiNoteVisibility === 'friends' ? ('notes' as const) : ('private_notes' as const),
        rule:
          aiNoteVisibility === 'friends'
            ? 'Auto-save a concise summary of what the user shared into `notes` (list notes visible to friends) during `start_ranking` without asking—unless the user explicitly asks to keep something private (use `private_notes`). Mention briefly what you saved after placement.'
            : 'Auto-save a concise summary of what the user shared into `private_notes` (only visible to them) during `start_ranking` without asking—unless the user explicitly asks to share a note with friends (use `notes`). Mention briefly what you saved after placement.',
      }
    : {
        defaultVisibility: null,
        targetField: 'private_notes' as const,
        rule:
          'The user has not chosen a default yet. Auto-save a concise summary of what they shared into `private_notes` during `start_ranking` (safe private-first default so nothing is exposed to friends unexpectedly). After placement, ask ONCE whether they want future chat notes kept private (only you) or saved as list notes (visible to friends you share with), and save their choice via `update_spot` with `set_default_note_visibility` (moving this spot’s note to `notes` and clearing `private_notes: ""` in the same call if they choose "friends").',
      };

  return {
    category,
    categoryLabel: CATEGORY_LABEL[category],
    group,
    groupLabel: GROUP_LABEL[group],
    interviewRules: [
      'NEVER read the vibe labels below aloud as a multiple-choice list (do NOT ask "was it good, really liked it, or loved it?"). Keep the 20-vibe ladder strictly internal.',
      'NEVER accept a bare generic reaction ("good", "great", "loved it", "pretty solid") and jump straight to `start_ranking`. Ask 1–2 short, natural leading questions first to learn what they ordered/experienced, any standouts or caveats, and how enthusiastic they genuinely feel.',
      'Keep each turn tight and voice-friendly (1–2 natural questions at a time, never an interrogation checklist).',
      'Contrast naturally against 1–2 of `userAnchors` when sentiment could sit across adjacent bands (e.g. "more of a reliable weekly go-to like <Good anchor>, or worth going out of your way like <Great anchor>?")—never mention numeric scores.',
      'Never ask for a 1–10 number. Ignore casual "9/10" or "10/10" inflation; reserve `incredible..flawless` only for true all-time favorites with no real flaws.',
    ],
    noteSaving,
    conversationPrompts: {
      doneVerb: copy.done,
      tagLabel: copy.tagLabel,
      notePrompt: copy.notePlaceholder,
      leadingQuestions: LEADING_QUESTIONS_BY_GROUP[group],
    },
    calibrationGuidance: [
      'Match the user’s real qualitative sentiment and caveats to one of the 20 ordered vibes below (lowest = disaster, highest = flawless).',
      'Weigh what they actually liked, what fell short, and whether they would go out of their way for it.',
      'Any real flaw or reservation rules out near_perfect and flawless. Reserve incredible..flawless only for true all-time favorites.',
      'If the user’s reaction could sit across 2–3 adjacent vibes, ask 1 brief natural follow-up grounded in the descriptions before starting comparisons.',
      'Use vibe_lean ("lower", "middle", or "upper") to nudge within a band when the user feels slightly cooler or warmer than the band description.',
    ],
    vibes,
    userAnchors,
  };
}

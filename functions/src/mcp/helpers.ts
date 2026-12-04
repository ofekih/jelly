import {
  ALL_CATEGORIES,
  ALL_GROUPS,
  BookmarkEntry,
  CATEGORY_GROUP,
  CATEGORY_LABEL,
  GROUP_LABEL,
  RestaurantEntry,
  SpotCategory,
  SpotGroup,
} from '../../../src/types';
import { getCategoryList } from '../../../src/lib/categoryLists';
import { GROUP_COPY, spotPrice } from '../../../src/lib/groups';
import { gameFacts, playersLabel, spotLink, spotPlaceLabel, timeLabel } from '../../../src/lib/media';
import type { StoredPrediction } from '../../../src/lib/predictions';
import { reviewKeyForEntry } from '../../../src/lib/reviewKeys';

export function toJsonContent(data: unknown, meta?: Record<string, unknown>) {
  const payload = meta ? { ...meta, data } : data;
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
  };
}

export function toErrorContent(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

const CATEGORY_ALIASES: Record<string, SpotCategory> = {
  restaurant: 'restaurants',
  food: 'restaurants',
  dining: 'restaurants',
  dinner: 'restaurants',
  lunch: 'restaurants',
  breakfast: 'brunch',
  desserts: 'dessert',
  sweets: 'dessert',
  bakery: 'bakeries',
  coffee: 'coffee_tea',
  tea: 'coffee_tea',
  cafe: 'coffee_tea',
  cafes: 'coffee_tea',
  bar: 'bars',
  drinks: 'bars',
  cocktails: 'bars',
  museum: 'museums',
  galleries: 'museums',
  gallery: 'museums',
  'museums & galleries': 'museums',
  'theme park': 'theme_parks',
  'theme parks': 'theme_parks',
  themeparks: 'theme_parks',
  zoo: 'zoos',
  aquarium: 'zoos',
  aquariums: 'zoos',
  'zoos & aquariums': 'zoos',
  park: 'nature',
  parks: 'nature',
  'parks & nature': 'nature',
  city: 'cities',
  getaway: 'getaways',
  country: 'countries',
  stay: 'stays',
  hotel: 'stays',
  hotels: 'stays',
  'hotels & stays': 'stays',
  movie: 'movies',
  film: 'movies',
  films: 'movies',
  tv: 'tv_shows',
  show: 'tv_shows',
  shows: 'tv_shows',
  'tv show': 'tv_shows',
  'tv shows': 'tv_shows',
  'non-fiction': 'nonfiction',
  'non fiction': 'nonfiction',
  'board game': 'board_games',
  'board games': 'board_games',
  boardgames: 'board_games',
  tabletop: 'board_games',
  'tabletop games': 'board_games',
  'video game': 'video_games',
  'video games': 'video_games',
  videogames: 'video_games',
  games: 'video_games',
};

const VALID_CATEGORY_LIST = ALL_CATEGORIES.map((c) => `${c} (${CATEGORY_LABEL[c]})`).join(', ');

/** Resolves a category slug, label, or common alias; throws a clear list on mismatch. */
export function resolveCategory(input: string): SpotCategory {
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase().replace(/[_]+/g, ' ').replace(/\s+/g, ' ');
  const exactSlug = trimmed.toLowerCase().replace(/[\s-]+/g, '_') as SpotCategory;
  if ((ALL_CATEGORIES as string[]).includes(exactSlug)) {
    return exactSlug;
  }
  for (const cat of ALL_CATEGORIES) {
    if (CATEGORY_LABEL[cat].toLowerCase() === lower) return cat;
  }
  const alias = CATEGORY_ALIASES[lower];
  if (alias) return alias;
  throw new Error(`Unknown category "${input}". Valid categories: ${VALID_CATEGORY_LIST}.`);
}

/** Resolves a group slug or label; throws a clear list on mismatch. */
export function resolveGroup(input: string): SpotGroup {
  const lower = input.trim().toLowerCase();
  if ((ALL_GROUPS as string[]).includes(lower)) {
    return lower as SpotGroup;
  }
  for (const g of ALL_GROUPS) {
    if (GROUP_LABEL[g].toLowerCase() === lower) return g;
  }
  throw new Error(
    `Unknown group "${input}". Valid groups: ${ALL_GROUPS.map((g) => `${g} (${GROUP_LABEL[g]})`).join(', ')}.`
  );
}

export function formatSpotSummary(entry: RestaurantEntry, includePrivate = false) {
  const group = CATEGORY_GROUP[entry.category];
  const price = spotPrice(entry, entry.category);
  return {
    id: entry.id,
    placeId: entry.placeId,
    name: entry.name,
    category: entry.category,
    categoryLabel: CATEGORY_LABEL[entry.category],
    group,
    groupLabel: GROUP_LABEL[group],
    rank: entry.rankIndex + 1,
    score: entry.magicScore,
    tags: entry.cuisines || [],
    subtitle: spotPlaceLabel(entry),
    city: entry.city,
    neighborhood: entry.neighborhood,
    formattedAddress: entry.formattedAddress,
    ...(price ? { price } : {}),
    ...(entry.priceLevel !== undefined ? { priceLevel: entry.priceLevel } : {}),
    ...(entry.media
      ? {
          media: {
            year: entry.media.year,
            creator: entry.media.creator,
            ...(entry.media.players ? { players: playersLabel(entry.media) } : {}),
            ...(entry.media.time ? { playtime: timeLabel(entry.media) } : {}),
            ...(entry.media.players ? { gameFacts: gameFacts(entry.media) } : {}),
          },
        }
      : {}),
    notes: entry.notes,
    favoriteDishes: entry.favoriteDishes,
    ...(includePrivate && entry.privateNotes ? { privateNotes: entry.privateNotes } : {}),
    link: spotLink(entry).href,
    updatedAt: entry.updatedAt,
  };
}

export function formatBookmarkSummary(
  bookmark: BookmarkEntry,
  prediction?: StoredPrediction,
  includePrivate = false
) {
  const group = CATEGORY_GROUP[bookmark.category];
  const price = spotPrice(bookmark, bookmark.category);
  return {
    id: bookmark.id,
    placeId: bookmark.placeId,
    name: bookmark.name,
    category: bookmark.category,
    categoryLabel: CATEGORY_LABEL[bookmark.category],
    group,
    groupLabel: GROUP_LABEL[group],
    wantLabel: GROUP_COPY[group].want,
    tags: bookmark.cuisines || [],
    subtitle: spotPlaceLabel(bookmark),
    city: bookmark.city,
    neighborhood: bookmark.neighborhood,
    formattedAddress: bookmark.formattedAddress,
    ...(price ? { price } : {}),
    ...(bookmark.priceLevel !== undefined ? { priceLevel: bookmark.priceLevel } : {}),
    ...(bookmark.media
      ? {
          media: {
            year: bookmark.media.year,
            creator: bookmark.media.creator,
            ...(bookmark.media.players ? { players: playersLabel(bookmark.media) } : {}),
            ...(bookmark.media.time ? { playtime: timeLabel(bookmark.media) } : {}),
            ...(bookmark.media.players ? { gameFacts: gameFacts(bookmark.media) } : {}),
          },
        }
      : {}),
    notes: bookmark.notes,
    ...(includePrivate && bookmark.privateNotes ? { privateNotes: bookmark.privateNotes } : {}),
    recommendedBy: bookmark.recommendedBy,
    ...(prediction
      ? {
          predictedScore: Math.round(prediction.score * 10) / 10,
          predictionConfidence: prediction.confidence,
          predictionBasis: prediction.basis,
        }
      : {}),
    link: spotLink(bookmark).href,
    updatedAt: bookmark.updatedAt,
  };
}

export interface SpotLookupQuery {
  spotId?: string;
  placeId?: string;
  name?: string;
  category?: SpotCategory;
  city?: string;
}

/**
 * Resolves a single item from a user's list by ID, placeId, exact name, or unambiguous substring.
 * Throws a helpful error listing candidate matches if none or multiple match.
 */
export function resolveSpotMatch<
  T extends { id: string; placeId?: string; name: string; category: SpotCategory; city?: string }
>(items: T[], query: SpotLookupQuery, kindLabel = 'spot'): T {
  const scoped = query.category ? items.filter((i) => i.category === query.category) : items;

  if (query.spotId) {
    const byId = scoped.find((i) => i.id === query.spotId) ?? items.find((i) => i.id === query.spotId);
    if (!byId) {
      throw new Error(`No ${kindLabel} found with id "${query.spotId}".`);
    }
    return byId;
  }

  let pool = scoped;
  if (query.city) {
    const cityLower = query.city.trim().toLowerCase();
    const inCity = pool.filter((i) => (i.city || '').toLowerCase() === cityLower);
    if (inCity.length > 0) pool = inCity;
  }

  if (query.placeId) {
    const byPlace = pool.filter((i) => i.placeId === query.placeId);
    if (byPlace.length === 1) return byPlace[0];
    if (byPlace.length > 1) {
      throw new Error(
        `Multiple ${kindLabel}s match placeId "${query.placeId}". Specify category or spot_id: ${byPlace
          .map((m) => `${m.name} [${m.category}, id="${m.id}"]`)
          .join('; ')}.`
      );
    }
    throw new Error(`No ${kindLabel} found with placeId "${query.placeId}"${query.category ? ` in ${query.category}` : ''}.`);
  }

  if (!query.name || !query.name.trim()) {
    throw new Error(`Provide spot_id, place_id, or name to identify the ${kindLabel}.`);
  }

  const target = query.name.trim().toLowerCase();
  const exact = pool.filter((i) => i.name.trim().toLowerCase() === target);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new Error(
      `Multiple ${kindLabel}s named "${query.name}" found. Disambiguate with category, city, or spot_id: ${exact
        .map((m) => `${m.name} (${m.category}${m.city ? `, ${m.city}` : ''}, id="${m.id}")`)
        .join('; ')}.`
    );
  }

  const partial = pool.filter((i) => i.name.toLowerCase().includes(target));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new Error(
      `Multiple ${kindLabel}s match "${query.name}": ${partial
        .slice(0, 8)
        .map((m) => `${m.name} (${m.category}${m.city ? `, ${m.city}` : ''}, id="${m.id}")`)
        .join('; ')}. Pass a more specific name, category, or spot_id.`
    );
  }

  throw new Error(
    `No ${kindLabel} matching "${query.name}" found${query.category ? ` in ${CATEGORY_LABEL[query.category]}` : ''}.`
  );
}

/** Filters items matching an optional free-text query + optional city + optional tag + game filters. */
export function filterTextAndTags<
  T extends {
    name: string;
    city?: string;
    neighborhood?: string;
    formattedAddress?: string;
    cuisines?: string[];
    notes?: string;
    favoriteDishes?: string;
  }
>(
  items: T[],
  opts: { query?: string; city?: string; tag?: string }
): T[] {
  let out = items;
  if (opts.city) {
    const c = opts.city.trim().toLowerCase();
    out = out.filter((i) => (i.city || '').toLowerCase() === c || (i.city || '').toLowerCase().includes(c));
  }
  if (opts.tag) {
    const t = opts.tag.trim().toLowerCase();
    out = out.filter((i) => (i.cuisines || []).some((x) => x.toLowerCase() === t || x.toLowerCase().includes(t)));
  }
  if (opts.query) {
    const q = opts.query.trim().toLowerCase();
    out = out.filter((i) =>
      [i.name, i.city, i.neighborhood, i.formattedAddress, ...(i.cuisines || []), i.notes, i.favoriteDishes]
        .filter(Boolean)
        .some((s) => s!.toLowerCase().includes(q))
    );
  }
  return out;
}

export function formatSxSOpponent(entry: RestaurantEntry) {
  const price = spotPrice(entry, entry.category);
  return {
    id: entry.id,
    name: entry.name,
    category: entry.category,
    categoryLabel: CATEGORY_LABEL[entry.category],
    subtitle: spotPlaceLabel(entry),
    city: entry.city,
    neighborhood: entry.neighborhood,
    tags: entry.cuisines || [],
    ...(price ? { price } : {}),
    ...(entry.media
      ? {
          media: {
            year: entry.media.year,
            creator: entry.media.creator,
            ...(entry.media.players ? { players: playersLabel(entry.media) } : {}),
            ...(entry.media.time ? { playtime: timeLabel(entry.media) } : {}),
          },
        }
      : {}),
    notes: entry.notes,
    favoriteDishes: entry.favoriteDishes,
  };
}

export function buildPlacementSummary(
  allRestaurants: RestaurantEntry[],
  placedEntry: RestaurantEntry
) {
  const list = getCategoryList(allRestaurants, placedEntry.category);
  const idx = list.findIndex((r) => r.id === placedEntry.id);
  const rank = idx >= 0 ? idx + 1 : placedEntry.rankIndex + 1;
  const above = idx > 0 ? list[idx - 1] : null;
  const below = idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;

  return {
    rank,
    totalInList: list.length,
    score: placedEntry.magicScore,
    above: above ? { rank: idx, name: above.name, score: above.magicScore } : null,
    below: below ? { rank: idx + 2, name: below.name, score: below.magicScore } : null,
    canPostPublicReview: Boolean(reviewKeyForEntry(placedEntry)),
  };
}

export function clampLimit(limit: number | undefined, defaultLimit = 25, max = 100): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return defaultLimit;
  return Math.max(1, Math.min(max, Math.floor(limit)));
}

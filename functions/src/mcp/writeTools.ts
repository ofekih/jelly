import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CATEGORY_LABEL,
  type BookmarkEntry,
  type MediaInfo,
  type PlaceCandidate,
  type RestaurantEntry,
  type SpotCategory,
} from '../../../src/types';
import { buildEntryId, getCategoryList, replaceCategoryList } from '../../../src/lib/categoryLists';
import { mediaFields } from '../../../src/lib/media';
import {
  FIRST_IN_LIST,
  placeSpot,
  placementPool,
  reorderSpot,
  type PendingPlacement,
  type PlacedSpot,
} from '../../../src/lib/rankingActions';
import {
  getBestInsertionIndex,
  getSearchProgress,
  initSxSSearch,
  pickNextOpponent,
  recordSxSComparison,
  undoLastSxSStep,
} from '../../../src/lib/rankingEngine';
import { cleanReviewText, reviewKeyForEntry } from '../../../src/lib/reviewKeys';
import { parsePriceRange } from '../../../src/lib/price';
import { isSameSpot } from '../../../src/lib/tasteModel';
import {
  WRITE_DESTRUCTIVE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
  WRITE_NON_IDEMPOTENT_ANNOTATIONS,
} from './annotations';
import {
  buildPlacementSummary,
  formatBookmarkSummary,
  formatSpotSummary,
  formatSxSOpponent,
  resolveCategory,
  resolveSpotMatch,
  toErrorContent,
  toJsonContent,
} from './helpers';
import type { JellyMcpBackend, JellyMcpContext, RankingSessionState } from './types';
import { resolveVibe, vibeToRating } from './vibeScale';

const RANKING_SESSION_TTL_MS = 30 * 60 * 1000;

const SXS_OUTCOME_GUIDANCE =
  'Map natural-language replies to `outcome`: "new_wins" or "opponent_wins" when the user leans toward one; "tie" for "maybe / about the same / too close to call"; "skip" if they cannot remember or compare; "undo" to revise the previous pick.';

const POST_RANKING_GUIDANCE =
  'Tell the user their rank (`placement.rank` out of `placement.totalInList`), the spots directly above and below (`placement.above`, `placement.below`), and their jelly score (`placement.score`). Then offer to save personal notes or favorite dishes (`update_spot`) and—when `placement.canPostPublicReview` is true—ask if they would like you to post a drafted public review (`save_review`).';

const vibeInputSchema = {
  vibe: z
    .string()
    .describe(
      'Qualitative vibe label matching the user’s real sentiment—call `get_vibe_scale` first. One of: disaster, terrible, bad, subpar, underwhelming, meh, passable, decent, pleasant, good, very_good, really_liked_it, great, really_great, loved_it, really_loved_it, incredible, unforgettable, near_perfect, flawless. NEVER pass a numeric score.'
    ),
  vibe_lean: z
    .enum(['lower', 'middle', 'upper'])
    .optional()
    .describe(
      'Optional fine lean within the chosen vibe band when the user sits slightly cooler ("lower"), right on ("middle", default), or warmer ("upper") than the band description.'
    ),
};

const placeMetaInputSchema = {
  lat: z.number().min(-90).max(90).optional().describe('Optional latitude from `search_catalog`.'),
  lng: z.number().min(-180).max(180).optional().describe('Optional longitude from `search_catalog`.'),
  google_maps_uri: z.string().max(1000).optional().describe('Optional Google Maps link from `search_catalog`.'),
  primary_type_display: z.string().max(200).optional().describe('Optional display type (e.g. "Ramen restaurant") from `search_catalog`.'),
  price_range: z
    .object({
      currency: z.string().regex(/^[A-Z]{3}$/),
      start: z.number().min(0).optional(),
      end: z.number().min(0).optional(),
    })
    .optional()
    .describe('Optional per-person spend range from `search_catalog`.'),
};

const mediaInputSchema = z
  .object({
    year: z.number().int().min(1800).max(2100).optional().describe('Release/publication year.'),
    creator: z.string().max(200).optional().describe('Director, author, designer, or developer.'),
    poster: z.string().max(500).optional().describe('TMDB poster path ("/abc.jpg") or https cover URL.'),
    players: z.array(z.number().int().positive()).length(2).optional().describe('Board games: [min, max] players.'),
    best: z.array(z.number().int().positive()).length(2).optional().describe('Board games: [min, max] best player count.'),
    time: z.array(z.number().int().positive()).length(2).optional().describe('Board games: [min, max] minutes.'),
    weight: z.number().min(1).max(5).optional().describe('Board games: complexity 1.0–5.0.'),
  })
  .optional()
  .describe('Optional media metadata (from search_catalog for Watch/Read/Play items).');

function normalizeStringList(values?: string[]): string[] | undefined {
  if (!values) return undefined;
  return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean))).slice(0, 50);
}

function buildCandidate(args: {
  category: SpotCategory;
  name: string;
  place_id?: string;
  tags?: string[];
  city?: string;
  neighborhood?: string;
  formatted_address?: string;
  price_level?: number;
  lat?: number;
  lng?: number;
  google_maps_uri?: string;
  primary_type_display?: string;
  price_range?: RestaurantEntry['priceRange'];
  media?: MediaInfo;
  existing?: {
    placeId?: string;
    formattedAddress?: string;
    city?: string;
    neighborhood?: string;
    lat?: number;
    lng?: number;
    googleMapsUri?: string;
    priceLevel?: number;
    priceRange?: RestaurantEntry['priceRange'];
    cuisines?: string[];
    primaryTypeDisplay?: string;
    media?: MediaInfo;
    categories?: SpotCategory[];
  };
}): PlaceCandidate {
  const placeId =
    args.place_id?.trim() ||
    args.existing?.placeId ||
    `manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const media = args.media ?? args.existing?.media;
  const derivedAddress = media ? mediaFields(media).formattedAddress : '';
  const formattedAddress =
    args.formatted_address?.trim() ??
    (args.existing?.formattedAddress ||
      derivedAddress ||
      [args.neighborhood?.trim() ?? args.existing?.neighborhood, args.city?.trim() ?? args.existing?.city]
        .filter(Boolean)
        .join(', '));
  const tags = normalizeStringList(args.tags) ?? args.existing?.cuisines ?? [];
  const source: PlaceCandidate['source'] = placeId.startsWith('tmdb:')
    ? 'tmdb'
    : placeId.startsWith('book:')
    ? 'google_books'
    : placeId.startsWith('bgg:')
    ? 'bgg'
    : placeId.startsWith('igdb:')
    ? 'igdb'
    : placeId.startsWith('manual_')
    ? 'manual'
    : 'google_places';

  const parsedPriceRange = parsePriceRange(args.price_range);
  const priceLevel = args.price_level ?? args.existing?.priceLevel;
  const priceRange =
    parsedPriceRange ??
    (args.price_level !== undefined && args.price_level !== args.existing?.priceLevel
      ? undefined
      : args.existing?.priceRange);

  return {
    placeId,
    name: args.name.trim(),
    formattedAddress,
    city: args.city?.trim() ?? args.existing?.city,
    neighborhood: args.neighborhood?.trim() ?? args.existing?.neighborhood,
    lat: args.lat ?? args.existing?.lat,
    lng: args.lng ?? args.existing?.lng,
    googleMapsUri: args.google_maps_uri?.trim() ?? args.existing?.googleMapsUri,
    priceLevel,
    priceRange,
    categories: args.existing?.categories?.length ? args.existing.categories : [args.category],
    cuisines: tags,
    primaryTypeDisplay: args.primary_type_display?.trim() ?? args.existing?.primaryTypeDisplay,
    media,
    source,
  };
}

function applyNotesToPlaced(
  placed: PlacedSpot,
  notesArgs: { notes?: string; favorite_dishes?: string; private_notes?: string; tags?: string[] }
): PlacedSpot {
  const patch: Partial<RestaurantEntry> = {};
  if (notesArgs.notes !== undefined) patch.notes = notesArgs.notes.trim() || undefined;
  if (notesArgs.favorite_dishes !== undefined) patch.favoriteDishes = notesArgs.favorite_dishes.trim() || undefined;
  if (notesArgs.private_notes !== undefined) patch.privateNotes = notesArgs.private_notes.trim() || undefined;
  if (notesArgs.tags !== undefined) patch.cuisines = normalizeStringList(notesArgs.tags) ?? [];

  if (Object.keys(patch).length === 0) return placed;
  const updatedEntry: RestaurantEntry = { ...placed.entry, ...patch };
  return {
    ...placed,
    entry: updatedEntry,
    restaurants: placed.restaurants.map((r) => (r.id === updatedEntry.id ? updatedEntry : r)),
  };
}

export function registerWriteTools(server: McpServer, backend: JellyMcpBackend, context: JellyMcpContext) {
  server.registerTool(
    'save_bookmark',
    {
      title: 'Save or update a bookmark',
      description:
        'Add a spot or title to your Want to Try / Want to Go / Want to Watch / Want to Read / Want to Play list (or update an existing bookmark in that category). For movies, TV, books, and games, call `search_catalog` first to pass the canonical `place_id` and `media`.',
      inputSchema: {
        category: z.string().describe('Category slug or label (e.g. "restaurants", "movies", "board_games").'),
        name: z.string().min(1).max(200).describe('Spot or title name.'),
        place_id: z.string().max(300).optional().describe('Canonical placeId from `search_catalog` when available.'),
        tags: z.array(z.string().max(60)).max(50).optional().describe('Cuisine, genre, vibe, or game type tags.'),
        notes: z.string().max(5000).optional().describe('Public/shared bookmark notes (why you want to try it).'),
        private_notes: z.string().max(5000).optional().describe('Private notes (only visible to you).'),
        city: z.string().max(200).optional().describe('City name for places.'),
        neighborhood: z.string().max(200).optional().describe('Neighborhood name for places.'),
        formatted_address: z.string().max(500).optional().describe('Address or subtitle line.'),
        price_level: z.number().int().min(0).max(4).optional().describe('Price tier: 0 = free, 1 = $, 2 = $$, 3 = $$$, 4 = $$$$.'),
        ...placeMetaInputSchema,
        recommended_by: z.string().max(120).optional().describe('Who recommended this spot (e.g. "Sarah (9.1)").'),
        media: mediaInputSchema,
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const category = resolveCategory(args.category);
        const state = await backend.getUserState(context.uid);
        const now = Date.now();

        const existing = state.bookmarks.find(
          (b) =>
            b.category === category &&
            ((args.place_id && b.placeId === args.place_id) ||
              isSameSpot(b, { placeId: args.place_id, name: args.name, city: args.city }))
        );

        const candidate = buildCandidate({
          category,
          name: args.name,
          place_id: args.place_id,
          tags: args.tags,
          city: args.city,
          neighborhood: args.neighborhood,
          formatted_address: args.formatted_address,
          price_level: args.price_level,
          lat: args.lat,
          lng: args.lng,
          google_maps_uri: args.google_maps_uri,
          primary_type_display: args.primary_type_display,
          price_range: args.price_range,
          media: args.media,
          existing,
        });

        const bookmark: BookmarkEntry = {
          id: existing?.id ?? buildEntryId(candidate.placeId, category),
          placeId: candidate.placeId,
          name: candidate.name,
          formattedAddress: candidate.formattedAddress,
          neighborhood: candidate.neighborhood,
          city: candidate.city,
          lat: candidate.lat,
          lng: candidate.lng,
          googleMapsUri: candidate.googleMapsUri,
          priceLevel: candidate.priceLevel,
          priceRange: candidate.priceRange,
          category,
          categories: candidate.categories,
          cuisines: candidate.cuisines,
          primaryTypeDisplay: candidate.primaryTypeDisplay,
          media: candidate.media,
          notes: args.notes !== undefined ? args.notes.trim() || undefined : existing?.notes,
          privateNotes:
            args.private_notes !== undefined ? args.private_notes.trim() || undefined : existing?.privateNotes,
          recommendedBy: args.recommended_by?.trim() ?? existing?.recommendedBy,
          recommendedByUid: existing?.recommendedByUid,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };

        const saved = await backend.saveBookmark(context.uid, bookmark, state.restaurants, state.bookmarks);
        return toJsonContent({
          created: !existing,
          usedManualPlaceId: candidate.placeId.startsWith('manual_'),
          bookmark: formatBookmarkSummary(saved, undefined, true),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'remove_bookmark',
    {
      title: 'Remove a bookmark',
      description: 'Remove a saved item from your Want to Try / Watch / Read / Play list.',
      inputSchema: {
        bookmark_id: z.string().optional().describe('Exact bookmark ID.'),
        place_id: z.string().optional().describe('Bookmark placeId.'),
        name: z.string().optional().describe('Bookmark name.'),
        category: z.string().optional().describe('Category slug or label to disambiguate.'),
        city: z.string().optional().describe('Optional city to disambiguate.'),
      },
      annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const state = await backend.getUserState(context.uid);
        const category = args.category ? resolveCategory(args.category) : undefined;
        const target = resolveSpotMatch(
          state.bookmarks,
          { spotId: args.bookmark_id, placeId: args.place_id, name: args.name, category, city: args.city },
          'bookmark'
        );
        await backend.removeBookmark(context.uid, target.id, state.restaurants, state.bookmarks);
        return toJsonContent({
          removed: true,
          bookmark: formatBookmarkSummary(target, undefined, true),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'update_spot',
    {
      title: 'Update spot notes or metadata',
      description:
        'Update notes, favorite dishes, private notes, tags, price tier, city, or neighborhood on an existing ranked spot or bookmark without changing its rank.',
      inputSchema: {
        target: z
          .enum(['auto', 'ranked', 'bookmark'])
          .optional()
          .describe('Which list to update: "auto" (default), "ranked", or "bookmark".'),
        spot_id: z.string().optional().describe('Exact ranked entry or bookmark ID.'),
        place_id: z.string().optional().describe('Spot placeId.'),
        name: z.string().optional().describe('Spot or title name.'),
        category: z.string().optional().describe('Category slug or label to disambiguate.'),
        city: z.string().optional().describe('City to help disambiguate lookup.'),
        notes: z.string().max(5000).optional().describe('Updated public notes (pass "" to clear).'),
        favorite_dishes: z.string().max(2000).optional().describe('Ranked spots only: favorite dishes or highlights ("" to clear).'),
        private_notes: z.string().max(5000).optional().describe('Private notes only you see ("" to clear).'),
        tags: z.array(z.string().max(60)).max(50).optional().describe('Replacement list of tags/cuisines/genres.'),
        price_level: z.number().int().min(0).max(4).optional().describe('Updated price tier (0 = free, 1–4 = $..$$$$).'),
        set_city: z.string().max(200).optional().describe('Update the spot’s city.'),
        set_neighborhood: z.string().max(200).optional().describe('Update the spot’s neighborhood.'),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const hasUpdate =
          args.notes !== undefined ||
          args.favorite_dishes !== undefined ||
          args.private_notes !== undefined ||
          args.tags !== undefined ||
          args.price_level !== undefined ||
          args.set_city !== undefined ||
          args.set_neighborhood !== undefined;
        if (!hasUpdate) {
          throw new Error(
            'Provide at least one field to update: notes, favorite_dishes, private_notes, tags, price_level, set_city, or set_neighborhood.'
          );
        }

        const state = await backend.getUserState(context.uid);
        const category = args.category ? resolveCategory(args.category) : undefined;
        const targetMode = args.target ?? 'auto';
        const lookup = { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city };

        let kind: 'ranked' | 'bookmark';
        let rankedMatch: RestaurantEntry | undefined;
        let bookmarkMatch: BookmarkEntry | undefined;

        if (targetMode === 'ranked') {
          rankedMatch = resolveSpotMatch(state.restaurants, lookup, 'ranked spot');
          kind = 'ranked';
        } else if (targetMode === 'bookmark') {
          bookmarkMatch = resolveSpotMatch(state.bookmarks, lookup, 'bookmark');
          kind = 'bookmark';
        } else {
          try {
            rankedMatch = resolveSpotMatch(state.restaurants, lookup, 'ranked spot');
            kind = 'ranked';
          } catch (rankedErr) {
            try {
              bookmarkMatch = resolveSpotMatch(state.bookmarks, lookup, 'bookmark');
              kind = 'bookmark';
            } catch {
              throw rankedErr;
            }
          }
        }

        const now = Date.now();
        if (kind === 'ranked' && rankedMatch) {
          const before = formatSpotSummary(rankedMatch, true);
          const updated: RestaurantEntry = {
            ...rankedMatch,
            ...(args.notes !== undefined ? { notes: args.notes.trim() || undefined } : {}),
            ...(args.favorite_dishes !== undefined
              ? { favoriteDishes: args.favorite_dishes.trim() || undefined }
              : {}),
            ...(args.private_notes !== undefined
              ? { privateNotes: args.private_notes.trim() || undefined }
              : {}),
            ...(args.tags !== undefined ? { cuisines: normalizeStringList(args.tags) ?? [] } : {}),
            ...(args.price_level !== undefined
              ? {
                  priceLevel: args.price_level,
                  priceRange: args.price_level === rankedMatch.priceLevel ? rankedMatch.priceRange : undefined,
                }
              : {}),
            ...(args.set_city !== undefined ? { city: args.set_city.trim() || undefined } : {}),
            ...(args.set_neighborhood !== undefined
              ? { neighborhood: args.set_neighborhood.trim() || undefined }
              : {}),
            updatedAt: now,
          };
          const saved = await backend.updateRankedSpot(context.uid, updated, state.restaurants, state.bookmarks);
          return toJsonContent({ kind: 'ranked', before, spot: formatSpotSummary(saved, true) });
        }

        const bm = bookmarkMatch!;
        if (args.favorite_dishes !== undefined) {
          throw new Error('favorite_dishes is only supported on ranked spots, not bookmarks.');
        }
        const before = formatBookmarkSummary(bm, undefined, true);
        const updated: BookmarkEntry = {
          ...bm,
          ...(args.notes !== undefined ? { notes: args.notes.trim() || undefined } : {}),
          ...(args.private_notes !== undefined
            ? { privateNotes: args.private_notes.trim() || undefined }
            : {}),
          ...(args.tags !== undefined ? { cuisines: normalizeStringList(args.tags) ?? [] } : {}),
          ...(args.price_level !== undefined
            ? {
                priceLevel: args.price_level,
                priceRange: args.price_level === bm.priceLevel ? bm.priceRange : undefined,
              }
            : {}),
          ...(args.set_city !== undefined ? { city: args.set_city.trim() || undefined } : {}),
          ...(args.set_neighborhood !== undefined
            ? { neighborhood: args.set_neighborhood.trim() || undefined }
            : {}),
          updatedAt: now,
        };
        const saved = await backend.updateBookmarkSpot(context.uid, updated, state.restaurants, state.bookmarks);
        return toJsonContent({ kind: 'bookmark', before, bookmark: formatBookmarkSummary(saved, undefined, true) });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'save_review',
    {
      title: 'Post or edit a public review',
      description:
        'Create or update your public jelly review for a spot you have already ranked (visible to everyone on jelly, paired with your current score).',
      inputSchema: {
        spot_id: z.string().optional().describe('Ranked entry ID.'),
        place_id: z.string().optional().describe('Spot placeId.'),
        name: z.string().optional().describe('Ranked spot name.'),
        category: z.string().optional().describe('Category slug or label to disambiguate.'),
        city: z.string().optional().describe('Optional city to disambiguate.'),
        text: z.string().min(1).max(2000).describe('Review text (1–2000 characters).'),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const clean = cleanReviewText(args.text);
        if (!clean) {
          throw new Error('Review text must be between 1 and 2000 non-whitespace characters.');
        }
        const state = await backend.getUserState(context.uid);
        const category = args.category ? resolveCategory(args.category) : undefined;
        const entry = resolveSpotMatch(
          state.restaurants,
          { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city },
          'ranked spot'
        );
        const key = reviewKeyForEntry(entry);
        if (!key) {
          throw new Error(
            `"${entry.name}" cannot have a public review because it uses a manual place ID or mismatched entry ID.`
          );
        }
        const review = await backend.saveReview(context.uid, key, clean, entry.magicScore);
        return toJsonContent({
          placeKey: key,
          spotName: entry.name,
          category: entry.category,
          review,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'delete_review',
    {
      title: 'Delete a public review',
      description: 'Delete your public jelly review for a ranked spot.',
      inputSchema: {
        spot_id: z.string().optional().describe('Ranked entry ID.'),
        place_id: z.string().optional().describe('Spot placeId.'),
        name: z.string().optional().describe('Ranked spot name.'),
        category: z.string().optional().describe('Category slug or label to disambiguate.'),
        city: z.string().optional().describe('Optional city to disambiguate.'),
      },
      annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const state = await backend.getUserState(context.uid);
        const category = args.category ? resolveCategory(args.category) : undefined;
        let key: string | null = null;
        if (args.place_id && category && !args.spot_id && !args.name) {
          key = args.place_id.startsWith('manual_') ? null : `${args.place_id}__${category}`;
        } else {
          const entry = resolveSpotMatch(
            state.restaurants,
            { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city },
            'ranked spot'
          );
          key = reviewKeyForEntry(entry);
        }
        if (!key) throw new Error('Manual spots do not have public reviews.');
        const deleted = await backend.deleteReview(context.uid, key);
        return toJsonContent({ placeKey: key, deleted });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'start_ranking',
    {
      title: 'Start interactive Side-by-Side ranking',
      description:
        'Start ranking a new spot (or re-ranking an existing one) in a category using jelly’s interactive Side-by-Side comparison flow. Call `get_vibe_scale` first and pass a qualitative `vibe` (+ optional `vibe_lean`); never pass a numeric score. If the list already has spots, returns the first comparison opponent (without its score) and a session_id for `answer_ranking_comparison`.',
      inputSchema: {
        category: z.string().describe('Category slug or label (e.g. "restaurants", "movies", "board_games").'),
        name: z.string().min(1).max(200).describe('Spot or title name.'),
        ...vibeInputSchema,
        place_id: z.string().max(300).optional().describe('Canonical placeId from `search_catalog` when available.'),
        tags: z.array(z.string().max(60)).max(50).optional().describe('Cuisine, genre, vibe, or game type tags.'),
        notes: z.string().max(5000).optional().describe('Optional public notes.'),
        favorite_dishes: z.string().max(2000).optional().describe('Optional favorite dishes or highlights.'),
        private_notes: z.string().max(5000).optional().describe('Optional private notes.'),
        city: z.string().max(200).optional().describe('Optional city.'),
        neighborhood: z.string().max(200).optional().describe('Optional neighborhood.'),
        formatted_address: z.string().max(500).optional().describe('Optional address or subtitle.'),
        price_level: z.number().int().min(0).max(4).optional().describe('Optional price tier 0–4.'),
        ...placeMetaInputSchema,
        media: mediaInputSchema,
        remove_bookmark: z.boolean().optional().describe('Remove matching bookmark once placed (default true).'),
      },
      annotations: WRITE_NON_IDEMPOTENT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const category = resolveCategory(args.category);
        const vibeId = resolveVibe(args.vibe);
        const gutRating = vibeToRating(vibeId, args.vibe_lean ?? 'middle');
        const state = await backend.getUserState(context.uid);
        const now = Date.now();

        const existingRanked = state.restaurants.find(
          (r) =>
            r.category === category &&
            ((args.place_id && r.placeId === args.place_id) ||
              isSameSpot(r, { placeId: args.place_id, name: args.name, city: args.city }))
        );
        const matchingBookmark = state.bookmarks.find(
          (b) =>
            b.category === category &&
            ((args.place_id && b.placeId === args.place_id) ||
              isSameSpot(b, { placeId: args.place_id, name: args.name, city: args.city }))
        );

        const candidate = buildCandidate({
          category,
          name: args.name,
          place_id: args.place_id,
          tags: args.tags,
          city: args.city,
          neighborhood: args.neighborhood,
          formatted_address: args.formatted_address,
          price_level: args.price_level,
          lat: args.lat,
          lng: args.lng,
          google_maps_uri: args.google_maps_uri,
          primary_type_display: args.primary_type_display,
          price_range: args.price_range,
          media: args.media,
          existing: existingRanked ?? matchingBookmark,
        });

        const placement: PendingPlacement = {
          candidate,
          initialRating: gutRating,
          category,
          cuisines: candidate.cuisines,
          ...(existingRanked ? { existingIdToReplace: existingRanked.id } : {}),
        };
        const removeBookmarkId = args.remove_bookmark !== false ? matchingBookmark?.id : undefined;
        const pool = placementPool(state.restaurants, placement);

        if (pool.length === 0) {
          let placed = placeSpot(state.restaurants, placement, FIRST_IN_LIST, now);
          placed = applyNotesToPlaced(placed, args);
          const committed = await backend.commitPlacedSpot(
            context.uid,
            state.restaurants,
            placed,
            state.bookmarks,
            removeBookmarkId
          );
          return toJsonContent({
            status: 'placed',
            reranked: Boolean(existingRanked),
            rank: committed.position,
            comparisonsDone: 0,
            bookmarkRemoved: Boolean(removeBookmarkId),
            placement: buildPlacementSummary(committed.restaurants, committed.entry),
            spot: formatSpotSummary(committed.entry, true),
            postRankingGuidance: POST_RANKING_GUIDANCE,
          });
        }

        const searchState = initSxSSearch(pool, gutRating, placement.cuisines);
        const next = pickNextOpponent(searchState, pool);
        if (!next) {
          const { insertIndex } = getBestInsertionIndex(searchState);
          let placed = placeSpot(state.restaurants, placement, { insertIndex, comparisonsDone: 0, answers: [] }, now);
          placed = applyNotesToPlaced(placed, args);
          const committed = await backend.commitPlacedSpot(
            context.uid,
            state.restaurants,
            placed,
            state.bookmarks,
            removeBookmarkId
          );
          return toJsonContent({
            status: 'placed',
            reranked: Boolean(existingRanked),
            rank: committed.position,
            comparisonsDone: 0,
            bookmarkRemoved: Boolean(removeBookmarkId),
            placement: buildPlacementSummary(committed.restaurants, committed.entry),
            spot: formatSpotSummary(committed.entry, true),
            postRankingGuidance: POST_RANKING_GUIDANCE,
          });
        }

        const noteOverrides =
          args.notes !== undefined || args.favorite_dishes !== undefined || args.private_notes !== undefined
            ? {
                ...(args.notes !== undefined ? { notes: args.notes.trim() || undefined } : {}),
                ...(args.favorite_dishes !== undefined ? { favoriteDishes: args.favorite_dishes.trim() || undefined } : {}),
                ...(args.private_notes !== undefined ? { privateNotes: args.private_notes.trim() || undefined } : {}),
              }
            : undefined;

        const session: RankingSessionState = {
          id: randomUUID(),
          uid: context.uid,
          category,
          placement,
          poolIds: pool.map((p) => p.id),
          searchState,
          removeBookmarkId,
          ...(noteOverrides ? { noteOverrides } : {}),
          createdAt: now,
          expiresAt: now + RANKING_SESSION_TTL_MS,
        };
        await backend.createRankingSession(session);

        return toJsonContent({
          status: 'comparing',
          sessionId: session.id,
          category,
          categoryLabel: CATEGORY_LABEL[category],
          reranking: Boolean(existingRanked),
          candidate: { name: candidate.name, vibe: vibeId, tags: candidate.cuisines },
          poolCount: pool.length,
          step: 1,
          maxComparisons: searchState.maxComparisons,
          progressPct: Math.round(getSearchProgress(searchState) * 100),
          opponent: formatSxSOpponent(next.opponent),
          question: `Which did you prefer: "${candidate.name}" or "${next.opponent.name}"?`,
          outcomeGuidance: SXS_OUTCOME_GUIDANCE,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'answer_ranking_comparison',
    {
      title: 'Answer Side-by-Side comparison',
      description:
        'Submit a Side-by-Side comparison choice ("new_wins", "opponent_wins", "tie", "skip", or "undo") for an active `start_ranking` session. Map "maybe / about the same / too close to call" to "tie", and "not sure / don\'t remember" to "skip". Returns either the next opponent (without its score) or the final placed spot with neighbors.',
      inputSchema: {
        session_id: z.string().min(1).describe('The sessionId returned by `start_ranking`.'),
        outcome: z
          .enum(['new_wins', 'opponent_wins', 'tie', 'skip', 'undo'])
          .describe('Comparison outcome: "new_wins", "opponent_wins", "tie", "skip", or "undo".'),
      },
      annotations: WRITE_NON_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ session_id, outcome }) => {
      try {
        const session = await backend.getRankingSession(context.uid, session_id);
        if (!session) {
          throw new Error(`Ranking session "${session_id}" was not found or has already finished.`);
        }
        const now = Date.now();
        if (session.expiresAt <= now) {
          await backend.deleteRankingSession(context.uid, session_id);
          throw new Error(`Ranking session "${session_id}" expired. Start a new one with start_ranking.`);
        }

        const state = await backend.getUserState(context.uid);
        const byId = new Map(getCategoryList(state.restaurants, session.category).map((r) => [r.id, r]));
        const pool = session.poolIds.map((id) => byId.get(id)).filter((r): r is RestaurantEntry => Boolean(r));
        if (pool.length !== session.poolIds.length) {
          await backend.deleteRankingSession(context.uid, session_id);
          throw new Error('Your category list changed while comparing. Please call start_ranking again.');
        }

        let nextState = session.searchState;
        if (outcome === 'undo') {
          nextState = undoLastSxSStep(nextState);
        } else {
          const current = pickNextOpponent(nextState, pool);
          if (current) {
            nextState = recordSxSComparison(nextState, current.opponentIndex, current.opponent, outcome);
          }
        }

        const upcoming = pickNextOpponent(nextState, pool);
        if (upcoming) {
          const updatedSession: RankingSessionState = {
            ...session,
            searchState: nextState,
            expiresAt: now + RANKING_SESSION_TTL_MS,
          };
          await backend.updateRankingSession(updatedSession);
          return toJsonContent({
            status: 'comparing',
            sessionId: session.id,
            category: session.category,
            categoryLabel: CATEGORY_LABEL[session.category],
            step: nextState.completedComparisons + 1,
            maxComparisons: nextState.maxComparisons,
            canUndo: nextState.history.length > 0,
            progressPct: Math.round(getSearchProgress(nextState) * 100),
            opponent: formatSxSOpponent(upcoming.opponent),
            question: `Which did you prefer: "${session.placement.candidate.name}" or "${upcoming.opponent.name}"?`,
            outcomeGuidance: SXS_OUTCOME_GUIDANCE,
          });
        }

        const { insertIndex, confidence } = getBestInsertionIndex(nextState);
        const answers = nextState.history
          .filter((h) => h.outcome !== 'skip')
          .map((h) => ({
            opponentId: h.opponentId,
            result: (h.outcome === 'new_wins' ? 1 : h.outcome === 'opponent_wins' ? 0 : 0.5) as 0 | 0.5 | 1,
          }));

        let placed = placeSpot(
          state.restaurants,
          session.placement,
          { insertIndex, comparisonsDone: nextState.completedComparisons, answers },
          now
        );
        if (session.noteOverrides) {
          placed = applyNotesToPlaced(placed, {
            notes: session.noteOverrides.notes,
            favorite_dishes: session.noteOverrides.favoriteDishes,
            private_notes: session.noteOverrides.privateNotes,
          });
        }

        const committed = await backend.commitPlacedSpot(
          context.uid,
          state.restaurants,
          placed,
          state.bookmarks,
          session.removeBookmarkId
        );
        await backend.deleteRankingSession(context.uid, session.id);

        return toJsonContent({
          status: 'placed',
          rank: committed.position,
          confidencePct: confidence,
          comparisonsDone: nextState.completedComparisons,
          bookmarkRemoved: Boolean(session.removeBookmarkId),
          placement: buildPlacementSummary(committed.restaurants, committed.entry),
          spot: formatSpotSummary(committed.entry, true),
          postRankingGuidance: POST_RANKING_GUIDANCE,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'rank_spot_direct',
    {
      title: 'Rank or re-rank a spot directly',
      description:
        'Place a new spot (or re-rank an existing one) directly into a category list at a specified 1-based `rank`, right above/below an anchor spot, or placed by qualitative `vibe` (+ optional `vibe_lean`) without interactive comparisons.',
      inputSchema: {
        category: z.string().describe('Category slug or label (e.g. "restaurants", "movies").'),
        name: z.string().min(1).max(200).describe('Spot or title name.'),
        ...vibeInputSchema,
        place_id: z.string().max(300).optional().describe('Canonical placeId from `search_catalog` when available.'),
        rank: z.number().int().min(1).optional().describe('Optional 1-based target rank position (#1 = top).'),
        above_spot: z.string().optional().describe('Optional existing spot name or ID in this category to place immediately above.'),
        below_spot: z.string().optional().describe('Optional existing spot name or ID in this category to place immediately below.'),
        tags: z.array(z.string().max(60)).max(50).optional().describe('Optional cuisine/genre/type tags.'),
        notes: z.string().max(5000).optional().describe('Optional public notes.'),
        favorite_dishes: z.string().max(2000).optional().describe('Optional favorite dishes or highlights.'),
        private_notes: z.string().max(5000).optional().describe('Optional private notes.'),
        city: z.string().max(200).optional().describe('Optional city.'),
        neighborhood: z.string().max(200).optional().describe('Optional neighborhood.'),
        formatted_address: z.string().max(500).optional().describe('Optional address or subtitle.'),
        price_level: z.number().int().min(0).max(4).optional().describe('Optional price tier 0–4.'),
        ...placeMetaInputSchema,
        media: mediaInputSchema,
        remove_bookmark: z.boolean().optional().describe('Remove matching bookmark once placed (default true).'),
      },
      annotations: WRITE_NON_IDEMPOTENT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const positionFlags = [args.rank !== undefined, args.above_spot !== undefined, args.below_spot !== undefined].filter(
          Boolean
        ).length;
        if (positionFlags > 1) {
          throw new Error('Specify at most one of rank, above_spot, or below_spot.');
        }

        const category = resolveCategory(args.category);
        const vibeId = resolveVibe(args.vibe);
        const gutRating = vibeToRating(vibeId, args.vibe_lean ?? 'middle');
        const state = await backend.getUserState(context.uid);
        const now = Date.now();

        const existingRanked = state.restaurants.find(
          (r) =>
            r.category === category &&
            ((args.place_id && r.placeId === args.place_id) ||
              isSameSpot(r, { placeId: args.place_id, name: args.name, city: args.city }))
        );
        const matchingBookmark = state.bookmarks.find(
          (b) =>
            b.category === category &&
            ((args.place_id && b.placeId === args.place_id) ||
              isSameSpot(b, { placeId: args.place_id, name: args.name, city: args.city }))
        );

        const candidate = buildCandidate({
          category,
          name: args.name,
          place_id: args.place_id,
          tags: args.tags,
          city: args.city,
          neighborhood: args.neighborhood,
          formatted_address: args.formatted_address,
          price_level: args.price_level,
          lat: args.lat,
          lng: args.lng,
          google_maps_uri: args.google_maps_uri,
          primary_type_display: args.primary_type_display,
          price_range: args.price_range,
          media: args.media,
          existing: existingRanked ?? matchingBookmark,
        });

        const placement: PendingPlacement = {
          candidate,
          initialRating: gutRating,
          category,
          cuisines: candidate.cuisines,
          ...(existingRanked ? { existingIdToReplace: existingRanked.id } : {}),
        };
        const pool = placementPool(state.restaurants, placement);

        let insertIndex = 0;
        if (pool.length > 0) {
          if (args.rank !== undefined) {
            insertIndex = Math.max(0, Math.min(pool.length, args.rank - 1));
          } else if (args.above_spot !== undefined) {
            const anchor = resolveSpotMatch(
              pool,
              { spotId: args.above_spot, name: args.above_spot, category },
              'anchor spot'
            );
            insertIndex = pool.findIndex((p) => p.id === anchor.id);
          } else if (args.below_spot !== undefined) {
            const anchor = resolveSpotMatch(
              pool,
              { spotId: args.below_spot, name: args.below_spot, category },
              'anchor spot'
            );
            insertIndex = pool.findIndex((p) => p.id === anchor.id) + 1;
          } else {
            insertIndex = getBestInsertionIndex(initSxSSearch(pool, gutRating, placement.cuisines)).insertIndex;
          }
        }

        const answers: Array<{ opponentId: string; result: 0 | 0.5 | 1 }> = [];
        if (pool[insertIndex - 1]) answers.push({ opponentId: pool[insertIndex - 1].id, result: 0 });
        if (pool[insertIndex]) answers.push({ opponentId: pool[insertIndex].id, result: 1 });

        let placed = placeSpot(
          state.restaurants,
          placement,
          { insertIndex, comparisonsDone: 0, answers },
          now
        );
        placed = applyNotesToPlaced(placed, args);

        const removeBookmarkId = args.remove_bookmark !== false ? matchingBookmark?.id : undefined;
        const committed = await backend.commitPlacedSpot(
          context.uid,
          state.restaurants,
          placed,
          state.bookmarks,
          removeBookmarkId
        );

        return toJsonContent({
          status: 'placed',
          reranked: Boolean(existingRanked),
          rank: committed.position,
          bookmarkRemoved: Boolean(removeBookmarkId),
          placement: buildPlacementSummary(committed.restaurants, committed.entry),
          spot: formatSpotSummary(committed.entry, true),
          postRankingGuidance: POST_RANKING_GUIDANCE,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'reorder_spot',
    {
      title: 'Reorder a ranked spot',
      description:
        'Move an existing ranked spot within its category list to a new 1-based rank, or immediately above/below another spot in the same category, refitting scores automatically.',
      inputSchema: {
        spot_id: z.string().optional().describe('Ranked entry ID.'),
        place_id: z.string().optional().describe('Spot placeId.'),
        name: z.string().optional().describe('Spot name.'),
        category: z.string().optional().describe('Category slug or label to disambiguate.'),
        city: z.string().optional().describe('City to disambiguate.'),
        new_rank: z.number().int().min(1).optional().describe('1-based target rank (#1 = top).'),
        above_spot: z.string().optional().describe('Name or ID of an existing spot in the same list to place immediately above.'),
        below_spot: z.string().optional().describe('Name or ID of an existing spot in the same list to place immediately below.'),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const targets = [args.new_rank !== undefined, args.above_spot !== undefined, args.below_spot !== undefined].filter(
          Boolean
        ).length;
        if (targets !== 1) {
          throw new Error('Provide exactly one of new_rank, above_spot, or below_spot.');
        }

        const state = await backend.getUserState(context.uid);
        const category = args.category ? resolveCategory(args.category) : undefined;
        const active = resolveSpotMatch(
          state.restaurants,
          { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city },
          'ranked spot'
        );

        const list = getCategoryList(state.restaurants, active.category);
        const others = list.filter((r) => r.id !== active.id);
        let targetIndex: number;
        if (args.new_rank !== undefined) {
          targetIndex = Math.max(0, Math.min(others.length, args.new_rank - 1));
        } else if (args.above_spot !== undefined) {
          const anchor = resolveSpotMatch(
            others,
            { spotId: args.above_spot, name: args.above_spot, category: active.category },
            'anchor spot'
          );
          targetIndex = others.findIndex((r) => r.id === anchor.id);
        } else {
          const anchor = resolveSpotMatch(
            others,
            { spotId: args.below_spot, name: args.below_spot, category: active.category },
            'anchor spot'
          );
          targetIndex = others.findIndex((r) => r.id === anchor.id) + 1;
        }

        const overSpot = list[targetIndex];
        if (!overSpot) throw new Error('Target rank is out of range.');

        const result = reorderSpot(state.restaurants, active.id, overSpot.id, Date.now());
        if (!result) {
          return toJsonContent({
            moved: false,
            reason: `"${active.name}" is already at rank #${active.rankIndex + 1}.`,
            spot: formatSpotSummary(active, true),
          });
        }

        await backend.commitReorderedCategory(
          context.uid,
          state.restaurants,
          result.restaurants,
          active.category,
          state.bookmarks
        );
        const updated = result.restaurants.find((r) => r.id === active.id) ?? result.entry;
        return toJsonContent({
          moved: true,
          fromRank: result.from + 1,
          toRank: result.to + 1,
          oldScore: active.magicScore,
          newScore: updated.magicScore,
          placement: buildPlacementSummary(result.restaurants, updated),
          spot: formatSpotSummary(updated, true),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'delete_spot',
    {
      title: 'Delete a ranked spot',
      description:
        'Remove a ranked spot from its category list (and any attached public review), refitting remaining scores. Supports `dry_run: true` to preview affected rank/score shifts first.',
      inputSchema: {
        spot_id: z.string().optional().describe('Ranked entry ID.'),
        place_id: z.string().optional().describe('Spot placeId.'),
        name: z.string().optional().describe('Ranked spot name.'),
        category: z.string().optional().describe('Category slug or label to disambiguate.'),
        city: z.string().optional().describe('Optional city to disambiguate.'),
        dry_run: z.boolean().optional().describe('If true, previews the deletion and rank/score changes without mutating.'),
      },
      annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const state = await backend.getUserState(context.uid);
        const category = args.category ? resolveCategory(args.category) : undefined;
        const target = resolveSpotMatch(
          state.restaurants,
          { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city },
          'ranked spot'
        );

        const oldList = getCategoryList(state.restaurants, target.category);
        const remaining = oldList.filter((r) => r.id !== target.id);
        const nextRestaurants = replaceCategoryList(
          state.restaurants.filter((r) => r.id !== target.id),
          target.category,
          remaining
        );
        const newList = getCategoryList(nextRestaurants, target.category);
        const oldById = new Map(oldList.map((r) => [r.id, r]));
        const affectedShifts = newList
          .map((n) => {
            const o = oldById.get(n.id)!;
            return {
              id: n.id,
              name: n.name,
              oldRank: o.rankIndex + 1,
              newRank: n.rankIndex + 1,
              oldScore: o.magicScore,
              newScore: n.magicScore,
            };
          })
          .filter((s) => s.oldRank !== s.newRank || s.oldScore !== s.newScore);

        if (args.dry_run) {
          return toJsonContent({
            dryRun: true,
            wouldDelete: formatSpotSummary(target, true),
            remainingCount: newList.length,
            affectedShiftsCount: affectedShifts.length,
            affectedShifts: affectedShifts.slice(0, 25),
          });
        }

        const { deletedReview } = await backend.commitDeletedSpot(
          context.uid,
          target,
          nextRestaurants,
          state.bookmarks
        );
        return toJsonContent({
          dryRun: false,
          deleted: formatSpotSummary(target, true),
          deletedPublicReview: deletedReview,
          remainingCount: newList.length,
          affectedShiftsCount: affectedShifts.length,
          affectedShifts: affectedShifts.slice(0, 25),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );
}

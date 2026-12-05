import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ALL_CATEGORIES,
  ALL_GROUPS,
  CATEGORY_LABEL,
  GROUP_CATEGORIES,
  GROUP_LABEL,
  type BookmarkEntry,
  type RestaurantEntry,
  type SpotCategory,
  type SpotGroup,
} from '../../../src/types';
import { buildEntryId, getCategoryList } from '../../../src/lib/categoryLists';
import { getFriendMatchesForSpot, getSpotSocialMetrics } from '../../../src/lib/friendsService';
import { priceParts } from '../../../src/lib/itemPrices';
import { buildForYouSpots } from '../../../src/lib/predictions';
import { fitsGameNight } from '../../../src/lib/spotFilters';
import { isSameSpot } from '../../../src/lib/tasteModel';
import { READ_EXTERNAL_ANNOTATIONS, READ_ONLY_ANNOTATIONS, withAnnotationTitle } from './annotations';
import {
  clampLimit,
  filterTextAndTags,
  formatBookmarkSummary,
  formatSpotSummary,
  resolveCategory,
  resolveGroup,
  resolveSpotMatch,
  toErrorContent,
  toJsonContent,
} from './helpers';
import type { JellyMcpBackend, JellyMcpContext } from './types';
import { getVibeScaleForCategory } from './vibeScale';

function statKeyFor(placeId: string | undefined, category: SpotCategory): string | null {
  if (!placeId || placeId.startsWith('manual_') || placeId.includes('/')) return null;
  return `${placeId}__${category}`;
}

function predictionKeyFor(placeId: string | undefined, category: SpotCategory): string | null {
  return statKeyFor(placeId, category);
}

export function registerReadTools(server: McpServer, backend: JellyMcpBackend, context: JellyMcpContext) {
  server.registerTool(
    'get_overview',
    {
      title: 'Get jelly overview',
      description:
        'Summarize your jelly profile, ranked counts and bookmark counts across all 6 groups and 20 categories, top cities, top tags, and followed friends count.',
      inputSchema: {
        group: z
          .string()
          .optional()
          .describe('Optional group filter (eat, explore, travel, watch, read, play). Omit for all groups.'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'Get jelly overview'),
    },
    async ({ group }) => {
      try {
        const state = await backend.getUserState(context.uid);
        const targetGroups: SpotGroup[] = group ? [resolveGroup(group)] : ALL_GROUPS;
        const targetCats = new Set(targetGroups.flatMap((g) => GROUP_CATEGORIES[g]));

        const rankedFiltered = state.restaurants.filter((r) => targetCats.has(r.category));
        const bookmarksFiltered = state.bookmarks.filter((b) => targetCats.has(b.category));

        const cityCounts = new Map<string, number>();
        const tagCounts = new Map<string, number>();
        for (const item of [...rankedFiltered, ...bookmarksFiltered]) {
          if (item.city) cityCounts.set(item.city, (cityCounts.get(item.city) ?? 0) + 1);
          for (const tag of item.cuisines || []) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        }

        const groups = targetGroups.map((g) => {
          const cats = GROUP_CATEGORIES[g].map((c) => {
            const ranked = getCategoryList(state.restaurants, c);
            const saved = state.bookmarks.filter((b) => b.category === c);
            return {
              category: c,
              label: CATEGORY_LABEL[c],
              rankedCount: ranked.length,
              bookmarkCount: saved.length,
              topSpot: ranked[0] ? { name: ranked[0].name, score: ranked[0].magicScore } : null,
            };
          });
          return {
            group: g,
            label: GROUP_LABEL[g],
            rankedCount: cats.reduce((s, c) => s + c.rankedCount, 0),
            bookmarkCount: cats.reduce((s, c) => s + c.bookmarkCount, 0),
            categories: cats,
          };
        });

        return toJsonContent({
          profile: {
            uid: state.profile.uid,
            displayName: state.profile.displayName ?? context.displayName,
            handle: state.profile.handle,
            defaultCity: state.profile.defaultCity,
            aiNoteVisibility: state.profile.aiNoteVisibility ?? null,
            followingCount: state.profile.followingIds.length,
          },
          totals: {
            ranked: rankedFiltered.length,
            bookmarks: bookmarksFiltered.length,
          },
          groups,
          topCities: [...cityCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 15)
            .map(([city, count]) => ({ city, count })),
          topTags: [...tagCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 20)
            .map(([tag, count]) => ({ tag, count })),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'list_ranked_spots',
    {
      title: 'List ranked spots',
      description:
        'List your ranked spots with optional filters for category, group, city, tag/cuisine/genre, free-text search, score range, price level, or board-game player count & playtime.',
      inputSchema: {
        category: z
          .string()
          .optional()
          .describe('Category slug or name (e.g. "restaurants", "movies", "board_games", "Coffee & Tea").'),
        group: z
          .string()
          .optional()
          .describe('Group filter (eat, explore, travel, watch, read, play) when category is omitted.'),
        city: z.string().optional().describe('City filter (case-insensitive, e.g. "San Francisco").'),
        tag: z.string().optional().describe('Cuisine, genre, vibe, or game type tag (e.g. "Ramen", "Sci-Fi", "Co-op").'),
        query: z.string().optional().describe('Free-text search across name, address, tags, notes, and favorite dishes.'),
        min_score: z.number().min(1).max(10).optional().describe('Minimum score on the 1.0–10.0 scale.'),
        max_score: z.number().min(1).max(10).optional().describe('Maximum score on the 1.0–10.0 scale.'),
        max_price_level: z.number().int().min(0).max(4).optional().describe('Max price tier (0 = free, 1 = $, ..., 4 = $$$$).'),
        players: z.number().int().min(1).max(20).optional().describe('Board games only: exact player count that must be supported.'),
        max_minutes: z.number().int().min(5).max(600).optional().describe('Board games only: maximum minimum playtime in minutes.'),
        sort: z
          .enum(['rank', 'score_desc', 'score_asc', 'recent'])
          .optional()
          .describe('Sort order: "rank" (default, #1 first within each category), "score_desc", "score_asc", or "recent".'),
        include_private: z
          .boolean()
          .optional()
          .describe('Include privateNotes in output (default true, since you are reading your own list).'),
        limit: z.number().int().min(1).max(100).optional().describe('Max items to return (default 25, max 100).'),
        offset: z.number().int().min(0).optional().describe('Pagination offset (default 0).'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'List ranked spots'),
    },
    async (args) => {
      try {
        const state = await backend.getUserState(context.uid);
        const cat = args.category ? resolveCategory(args.category) : undefined;
        const grp = !cat && args.group ? resolveGroup(args.group) : undefined;
        const allowedCats = cat ? new Set([cat]) : grp ? new Set(GROUP_CATEGORIES[grp]) : null;

        let items = state.restaurants.filter((r) => !allowedCats || allowedCats.has(r.category));
        items = filterTextAndTags(items, { query: args.query, city: args.city, tag: args.tag });
        if (args.min_score !== undefined) items = items.filter((r) => r.magicScore >= args.min_score!);
        if (args.max_score !== undefined) items = items.filter((r) => r.magicScore <= args.max_score!);
        if (args.max_price_level !== undefined) {
          items = items.filter((r) => r.priceLevel === undefined || r.priceLevel <= args.max_price_level!);
        }
        if (args.players !== undefined || args.max_minutes !== undefined) {
          items = items.filter((r) =>
            fitsGameNight(r.media, {
              category: r.category,
              players: args.players ?? 'ALL',
              maxMinutes: args.max_minutes ?? 'ALL',
            })
          );
        }

        const catOrder = new Map(ALL_CATEGORIES.map((c, idx) => [c, idx]));
        const sortMode = args.sort ?? 'rank';
        items = [...items].sort((a, b) => {
          if (sortMode === 'score_desc') return b.magicScore - a.magicScore || a.rankIndex - b.rankIndex;
          if (sortMode === 'score_asc') return a.magicScore - b.magicScore || a.rankIndex - b.rankIndex;
          if (sortMode === 'recent') return (b.updatedAt || 0) - (a.updatedAt || 0);
          return (catOrder.get(a.category) ?? 0) - (catOrder.get(b.category) ?? 0) || a.rankIndex - b.rankIndex;
        });

        const total = items.length;
        const offset = Math.max(0, args.offset ?? 0);
        const limit = clampLimit(args.limit, 25, 100);
        const includePrivate = args.include_private !== false;
        const page = items.slice(offset, offset + limit).map((r) => formatSpotSummary(r, includePrivate));

        return toJsonContent({
          total,
          offset,
          limit,
          hasMore: offset + page.length < total,
          spots: page,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'list_bookmarks',
    {
      title: 'List want-to-try bookmarks',
      description:
        'List your saved Want to Try / Want to Go / Want to Watch / Want to Read / Want to Play bookmarks with optional filters and personalized score predictions.',
      inputSchema: {
        category: z.string().optional().describe('Category slug or label (e.g. "restaurants", "board_games").'),
        group: z.string().optional().describe('Group filter (eat, explore, travel, watch, read, play) when category is omitted.'),
        city: z.string().optional().describe('City filter (case-insensitive).'),
        tag: z.string().optional().describe('Tag / cuisine / genre filter.'),
        query: z.string().optional().describe('Free-text search across name, address, tags, and notes.'),
        recommended_by: z.string().optional().describe('Filter to spots recommended by a friend name.'),
        players: z.number().int().min(1).max(20).optional().describe('Board games only: exact player count.'),
        max_minutes: z.number().int().min(5).max(600).optional().describe('Board games only: max playtime in minutes.'),
        include_predictions: z.boolean().optional().describe('Include predicted taste scores when available (default true).'),
        limit: z.number().int().min(1).max(100).optional().describe('Max items to return (default 25, max 100).'),
        offset: z.number().int().min(0).optional().describe('Pagination offset (default 0).'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'List want-to-try bookmarks'),
    },
    async (args) => {
      try {
        const state = await backend.getUserState(context.uid);
        const cat = args.category ? resolveCategory(args.category) : undefined;
        const grp = !cat && args.group ? resolveGroup(args.group) : undefined;
        const allowedCats = cat ? new Set([cat]) : grp ? new Set(GROUP_CATEGORIES[grp]) : null;

        let items = state.bookmarks.filter((b) => !allowedCats || allowedCats.has(b.category));
        items = filterTextAndTags(items, { query: args.query, city: args.city, tag: args.tag });
        if (args.recommended_by) {
          const rec = args.recommended_by.trim().toLowerCase();
          items = items.filter((b) => (b.recommendedBy || '').toLowerCase().includes(rec));
        }
        if (args.players !== undefined || args.max_minutes !== undefined) {
          items = items.filter((b) =>
            fitsGameNight(b.media, {
              category: b.category,
              players: args.players ?? 'ALL',
              maxMinutes: args.max_minutes ?? 'ALL',
            })
          );
        }

        const includePreds = args.include_predictions !== false;
        const withPred = items.map((b) => {
          const key = predictionKeyFor(b.placeId, b.category);
          const pred = includePreds && key ? state.predictions.get(key) : undefined;
          return { bookmark: b, prediction: pred };
        });

        withPred.sort((a, b) => {
          const pa = a.prediction?.score ?? -1;
          const pb = b.prediction?.score ?? -1;
          if (pa !== pb) return pb - pa;
          return (b.bookmark.updatedAt || 0) - (a.bookmark.updatedAt || 0);
        });

        const total = withPred.length;
        const offset = Math.max(0, args.offset ?? 0);
        const limit = clampLimit(args.limit, 25, 100);
        const page = withPred
          .slice(offset, offset + limit)
          .map(({ bookmark, prediction }) => formatBookmarkSummary(bookmark, prediction, true));

        return toJsonContent({
          total,
          offset,
          limit,
          hasMore: offset + page.length < total,
          bookmarks: page,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'get_spot_details',
    {
      title: 'Get spot details',
      description:
        'Get complete details for a spot (from your ranked list or bookmarks, or by placeId): your rank/score/notes/history, friends’ scores & notes, community average, personalized taste prediction, public reviews, and title retail/used price if available.',
      inputSchema: {
        spot_id: z.string().optional().describe('Entry or bookmark document ID (e.g. "ChIJ...__restaurants").'),
        place_id: z.string().optional().describe('External place or media ID (e.g. "tmdb:movie:438631", "bgg:266192", Google Place ID).'),
        name: z.string().optional().describe('Spot or title name (case-insensitive).'),
        category: z.string().optional().describe('Category slug or label to disambiguate.'),
        city: z.string().optional().describe('Optional city to disambiguate places with the same name.'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'Get spot details'),
    },
    async (args) => {
      try {
        const state = await backend.getUserState(context.uid);
        const category = args.category ? resolveCategory(args.category) : undefined;

        let ranked: RestaurantEntry | undefined;
        let bookmark: BookmarkEntry | undefined;

        const matchesQuery = (x: { id: string; placeId?: string; name: string }) =>
          args.spot_id
            ? x.id === args.spot_id
            : args.place_id
            ? x.placeId === args.place_id
            : args.name
            ? x.name.toLowerCase().includes(args.name.trim().toLowerCase())
            : false;

        const rankedCandidates = state.restaurants.filter((r) => !category || r.category === category);
        const bookmarkCandidates = state.bookmarks.filter((b) => !category || b.category === category);
        const hasRanked = rankedCandidates.some(matchesQuery);
        const hasBookmark = bookmarkCandidates.some(matchesQuery);

        if (hasRanked) {
          ranked = resolveSpotMatch(
            rankedCandidates,
            { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city },
            'ranked spot'
          );
          bookmark = state.bookmarks.find((b) => b.category === ranked!.category && isSameSpot(b, ranked!));
        } else if (hasBookmark) {
          bookmark = resolveSpotMatch(
            bookmarkCandidates,
            { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city },
            'bookmark'
          );
        } else if (!args.place_id && !args.name) {
          throw new Error('Provide spot_id, place_id, or name to inspect a spot.');
        }

        const primary = ranked ?? bookmark;
        const resolvedPlaceId = primary?.placeId ?? args.place_id;
        const resolvedCategory = primary?.category ?? category;
        const resolvedName = primary?.name ?? args.name ?? args.place_id ?? 'Spot';

        const { friends, lists: friendLists } = await backend.getFriends(context.uid, state.restaurants);
        const friendUids = new Set(friends.map((f) => f.uid));

        const key = resolvedPlaceId && resolvedCategory ? statKeyFor(resolvedPlaceId, resolvedCategory) : null;
        const [statsMap, reviews, itemPrice] = await Promise.all([
          key ? backend.getPlaceStats([key]) : Promise.resolve({} as Record<string, null>),
          key ? backend.getSpotReviews(key, context.uid, friendUids) : Promise.resolve([]),
          resolvedPlaceId ? backend.getItemPrice(resolvedPlaceId) : Promise.resolve(null),
        ]);

        const spotLike = primary ?? {
          placeId: resolvedPlaceId,
          name: resolvedName,
          city: args.city,
          formattedAddress: '',
          category: resolvedCategory,
          categories: resolvedCategory ? [resolvedCategory] : [],
          cuisines: [],
        };

        const friendMatches = getFriendMatchesForSpot(spotLike, friendLists);
        const serverPrediction = key ? state.predictions.get(key) : undefined;
        const social = getSpotSocialMetrics(spotLike, {
          myUid: context.uid,
          myRestaurants: state.restaurants,
          friendLists,
          communityStat: key ? statsMap[key] : null,
          serverPrediction,
        });

        const formattedPriceParts = itemPrice ? priceParts(itemPrice) : [];

        return toJsonContent({
          foundInPersonalLists: Boolean(primary),
          ranked: ranked ? formatSpotSummary(ranked, true) : null,
          rankedHistory: ranked?.rankedHistory ?? null,
          bookmark: bookmark ? formatBookmarkSummary(bookmark, serverPrediction, true) : null,
          socialMetrics: social,
          friends: friendMatches,
          publicReviews: reviews,
          titlePrice: formattedPriceParts.length > 0 ? formattedPriceParts : null,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'get_recommendations',
    {
      title: 'Get personalized recommendations',
      description:
        'Get personalized "For you" recommendations for a category or group, combining taste-matched jelly predictions (`users/{uid}/private/predictions`) and optionally your own Want to Try bookmarks.',
      inputSchema: {
        category: z.string().optional().describe('Category slug or label (e.g. "restaurants", "movies", "board_games").'),
        group: z.string().optional().describe('Group (eat, explore, travel, watch, read, play) when category is omitted.'),
        city: z.string().optional().describe('Optional city filter.'),
        tag: z.string().optional().describe('Optional cuisine, genre, or game type filter.'),
        players: z.number().int().min(1).max(20).optional().describe('Board games only: exact player count.'),
        max_minutes: z.number().int().min(5).max(600).optional().describe('Board games only: max playtime in minutes.'),
        min_predicted_score: z.number().min(1).max(10).optional().describe('Minimum predicted score (1.0–10.0).'),
        include_bookmarks: z.boolean().optional().describe('Also include predicted bookmarks in the results (default true).'),
        limit: z.number().int().min(1).max(50).optional().describe('Max recommendations to return (default 15, max 50).'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'Get personalized recommendations'),
    },
    async (args) => {
      try {
        if (!args.category && !args.group) {
          throw new Error('Provide either category or group.');
        }
        const state = await backend.getUserState(context.uid);
        const categories: SpotCategory[] = args.category
          ? [resolveCategory(args.category)]
          : GROUP_CATEGORIES[resolveGroup(args.group!)];

        const bookmarkKeys = new Set(
          state.bookmarks.map((b) => (b.placeId ? buildEntryId(b.placeId, b.category) : b.id))
        );

        let spots = categories.flatMap((c) => buildForYouSpots(state.predictions, c, state.restaurants));
        const includeBookmarks = args.include_bookmarks !== false;
        if (!includeBookmarks) {
          spots = spots.filter((s) => !bookmarkKeys.has(s.id));
        }
        spots = filterTextAndTags(spots, { city: args.city, tag: args.tag });
        if (args.players !== undefined || args.max_minutes !== undefined) {
          spots = spots.filter((s) =>
            fitsGameNight(s.media, {
              category: s.category,
              players: args.players ?? 'ALL',
              maxMinutes: args.max_minutes ?? 'ALL',
            })
          );
        }
        if (args.min_predicted_score !== undefined) {
          spots = spots.filter((s) => s.prediction.score >= args.min_predicted_score!);
        }

        spots.sort((a, b) => b.prediction.score - a.prediction.score || b.prediction.raters - a.prediction.raters);

        const limit = clampLimit(args.limit, 15, 50);
        const items = spots.slice(0, limit).map((s) => ({
          ...formatBookmarkSummary(s, s.prediction, false),
          isBookmarked: bookmarkKeys.has(s.id),
        }));

        return toJsonContent({
          categories,
          totalMatches: spots.length,
          recommendations: items,
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'get_vibe_scale',
    {
      title: 'Get verbal vibe scale for a category',
      description:
        'Get jelly’s 20 ordered verbal vibe descriptions for a category, conversation prompts, note-saving defaults, and qualitative anchor spots from the user’s list.',
      inputSchema: {
        category: z
          .string()
          .describe('Category slug or label (e.g. "restaurants", "stays", "movies", "board_games").'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'Get verbal vibe scale for a category'),
    },
    async ({ category: rawCat }) => {
      try {
        const category = resolveCategory(rawCat);
        const state = await backend.getUserState(context.uid);
        const rankedInCategory = getCategoryList(state.restaurants, category);
        return toJsonContent(getVibeScaleForCategory(category, rankedInCategory, state.profile.aiNoteVisibility));
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'search_catalog',
    {
      title: 'Search external catalogs and nearby places',
      description:
        'Search external catalogs (TMDB for movies/TV, Google Books for books, BoardGameGeek for tabletop games, IGDB for video games, or places with optional lat/lng/city location bias) and annotate whether each result is already in your lists, predicted for you, or community-rated.',
      inputSchema: {
        query: z.string().min(1).describe('Title, author, or place name to search for.'),
        category: z
          .string()
          .optional()
          .describe('Optional target category (e.g. "movies", "board_games", "restaurants"). Omit for auto-detected place categories.'),
        group: z
          .string()
          .optional()
          .describe('Optional group (eat, explore, travel, watch, read, play) when category is omitted.'),
        city: z.string().optional().describe('Optional city bias for place searches (Eat, Explore, Travel).'),
        lat: z.number().min(-90).max(90).optional().describe('Optional user latitude for location-biased place search and distance calculation.'),
        lng: z.number().min(-180).max(180).optional().describe('Optional user longitude for location-biased place search and distance calculation.'),
      },
      annotations: withAnnotationTitle(READ_EXTERNAL_ANNOTATIONS, 'Search external catalogs and nearby places'),
    },
    async ({ query, category: rawCat, group: rawGroup, city, lat, lng }) => {
      try {
        const q = query.trim();
        if (!q) throw new Error('query must not be empty.');
        if ((lat === undefined) !== (lng === undefined)) {
          throw new Error('Provide both lat and lng together for location-biased search.');
        }
        const category = rawCat ? resolveCategory(rawCat) : undefined;
        const group = !category && rawGroup ? resolveGroup(rawGroup) : undefined;
        const response = await backend.searchCatalog(context.uid, q, {
          category,
          group,
          city,
          lat,
          lng,
        });
        return toJsonContent(response);
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );
}

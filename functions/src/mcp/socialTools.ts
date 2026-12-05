import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CATEGORY_LABEL, GROUP_CATEGORIES } from '../../../src/types';
import { computeGroupBlend, getFriendMatchesForSpot } from '../../../src/lib/friendsService';
import { fitsGameNight } from '../../../src/lib/spotFilters';
import { READ_ONLY_ANNOTATIONS, withAnnotationTitle } from './annotations';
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

export function registerSocialTools(server: McpServer, backend: JellyMcpBackend, context: JellyMcpContext) {
  server.registerTool(
    'list_friends',
    {
      title: 'List followed friends',
      description:
        'List the friends you follow on jelly along with their handles, total ranked count, and pairwise taste similarity %.',
      inputSchema: {},
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'List followed friends'),
    },
    async () => {
      try {
        const state = await backend.getUserState(context.uid);
        const { friends } = await backend.getFriends(context.uid, state.restaurants);
        return toJsonContent({
          count: friends.length,
          friends: [...friends].sort(
            (a, b) => (b.tasteMatchPct ?? -1) - (a.tasteMatchPct ?? -1) || a.name.localeCompare(b.name)
          ),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'get_friend_list',
    {
      title: 'Get a friend’s list',
      description:
        'Inspect a followed friend’s public rankings and bookmarks, filtered by category, group, city, tag, query, or minimum score.',
      inputSchema: {
        friend: z.string().min(1).describe('Friend’s name, @handle, or UID.'),
        category: z.string().optional().describe('Optional category filter (e.g. "restaurants", "movies").'),
        group: z.string().optional().describe('Optional group filter (eat, explore, travel, watch, read, play).'),
        city: z.string().optional().describe('Optional city filter.'),
        tag: z.string().optional().describe('Optional cuisine, genre, or game type filter.'),
        query: z.string().optional().describe('Optional text filter across name, address, tags, and notes.'),
        min_score: z.number().min(1).max(10).optional().describe('Minimum score on the 1.0–10.0 scale.'),
        include_bookmarks: z.boolean().optional().describe('Also return their Want to Try bookmarks (default true).'),
        limit: z.number().int().min(1).max(100).optional().describe('Max ranked spots to return (default 25, max 100).'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'Get a friend’s list'),
    },
    async (args) => {
      try {
        const { friend, list } = await backend.getFriendList(context.uid, args.friend);
        const cat = args.category ? resolveCategory(args.category) : undefined;
        const grp = !cat && args.group ? resolveGroup(args.group) : undefined;
        const allowedCats = cat ? new Set([cat]) : grp ? new Set(GROUP_CATEGORIES[grp]) : null;

        let ranked = (list.restaurants || []).filter((r) => !allowedCats || allowedCats.has(r.category));
        ranked = filterTextAndTags(ranked, { query: args.query, city: args.city, tag: args.tag });
        if (args.min_score !== undefined) {
          ranked = ranked.filter((r) => r.magicScore >= args.min_score!);
        }
        ranked.sort((a, b) => a.rankIndex - b.rankIndex);

        const limit = clampLimit(args.limit, 25, 100);
        const includeBookmarks = args.include_bookmarks !== false;
        let bookmarks = includeBookmarks
          ? (list.bookmarks || []).filter((b) => !allowedCats || allowedCats.has(b.category))
          : [];
        if (includeBookmarks) {
          bookmarks = filterTextAndTags(bookmarks, { query: args.query, city: args.city, tag: args.tag });
        }

        return toJsonContent({
          friend,
          totalRankedMatches: ranked.length,
          ranked: ranked.slice(0, limit).map((r) => formatSpotSummary(r, false)),
          totalBookmarkMatches: bookmarks.length,
          bookmarks: includeBookmarks
            ? bookmarks.slice(0, limit).map((b) => formatBookmarkSummary(b, undefined, false))
            : [],
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'plan_together',
    {
      title: 'Blend lists with friends',
      description:
        'Blend your list with 1 or more friends in a single category (Eat/Visit/Travel/Watch/Read/Play Together) to find shared Want to Try picks, shared favorites, and friends’ top picks for you.',
      inputSchema: {
        friends: z
          .array(z.string().min(1))
          .min(1)
          .describe('One or more friends’ names, @handles, or UIDs (e.g. ["Sarah"] or ["sarah", "mike"]).'),
        category: z.string().describe('Category to blend in (e.g. "restaurants", "board_games", "movies").'),
        city: z.string().optional().describe('Optional city filter.'),
        tag: z.string().optional().describe('Optional cuisine, genre, or tag filter.'),
        players: z.number().int().min(1).max(20).optional().describe('Board games only: exact player count.'),
        max_minutes: z.number().int().min(5).max(600).optional().describe('Board games only: max playtime in minutes.'),
        limit: z.number().int().min(1).max(50).optional().describe('Max spots per bucket (default 10, max 50).'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'Blend lists with friends'),
    },
    async (args) => {
      try {
        const category = resolveCategory(args.category);
        const state = await backend.getUserState(context.uid);

        const selected = await Promise.all(args.friends.map((q) => backend.getFriendList(context.uid, q)));
        const uniqueLists = new Map(selected.map((s) => [s.friend.uid, s.list]));
        const uniqueFriends = new Map(selected.map((s) => [s.friend.uid, s.friend]));

        const myRestaurants = state.restaurants.filter((r) => r.category === category);
        const myBookmarks = state.bookmarks.filter((b) => b.category === category);
        const friendLists = [...uniqueLists.values()].map((fl) => ({
          ...fl,
          restaurants: (fl.restaurants || []).filter((r) => r.category === category),
          bookmarks: (fl.bookmarks || []).filter((b) => b.category === category),
        }));

        const blend = computeGroupBlend(myRestaurants, myBookmarks, friendLists);
        const filterBucket = <T extends typeof blend.bothWantToTry>(items: T) => {
          let out = filterTextAndTags(items, { city: args.city, tag: args.tag });
          if (args.players !== undefined || args.max_minutes !== undefined) {
            out = out.filter((item) =>
              fitsGameNight(item.media, {
                category,
                players: args.players ?? 'ALL',
                maxMinutes: args.max_minutes ?? 'ALL',
              })
            );
          }
          return out.slice(0, clampLimit(args.limit, 10, 50));
        };

        return toJsonContent({
          category,
          categoryLabel: CATEGORY_LABEL[category],
          friends: [...uniqueFriends.values()],
          tasteMatchPct: blend.tasteMatchPct,
          bothWantToTry: filterBucket(blend.bothWantToTry),
          sharedFavorites: filterBucket(blend.sharedFavorites),
          forYouFromFriends: filterBucket(blend.forYouFromFriends),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );

  server.registerTool(
    'list_reviews',
    {
      title: 'List public reviews for a spot',
      description:
        'Read public jelly reviews for a spot (your own first, followed friends next, community after) along with author names, scores, and helpfulness votes.',
      inputSchema: {
        spot_id: z.string().optional().describe('Entry/bookmark ID if you have the spot in your list.'),
        place_id: z.string().optional().describe('Canonical placeId (non-manual) paired with category.'),
        name: z.string().optional().describe('Spot name from your lists when place_id is unknown.'),
        category: z.string().optional().describe('Category slug or label (required when passing place_id without spot_id).'),
        city: z.string().optional().describe('Optional city to disambiguate spot name.'),
      },
      annotations: withAnnotationTitle(READ_ONLY_ANNOTATIONS, 'List public reviews for a spot'),
    },
    async (args) => {
      try {
        const state = await backend.getUserState(context.uid);
        let category = args.category ? resolveCategory(args.category) : undefined;
        let placeId = args.place_id;
        let spotName = args.name;

        if (args.spot_id || (!placeId && args.name)) {
          const allPersonal = [...state.restaurants, ...state.bookmarks];
          const match = resolveSpotMatch(
            allPersonal,
            { spotId: args.spot_id, placeId: args.place_id, name: args.name, category, city: args.city },
            'spot'
          );
          placeId = match.placeId;
          category = match.category;
          spotName = match.name;
        }

        if (!placeId || placeId.startsWith('manual_') || !category) {
          throw new Error(
            'Public reviews require a non-manual place_id and category (or a spot in your lists with a canonical place_id).'
          );
        }

        const placeKey = `${placeId}__${category}`;
        const { friends, lists } = await backend.getFriends(context.uid, state.restaurants);
        const friendUids = new Set(friends.map((f) => f.uid));
        const reviews = await backend.getSpotReviews(placeKey, context.uid, friendUids);
        const friendMatches = getFriendMatchesForSpot(
          { placeId, name: spotName ?? placeId, city: args.city },
          lists
        );

        return toJsonContent({
          placeKey,
          name: spotName,
          category,
          categoryLabel: CATEGORY_LABEL[category],
          reviewsCount: reviews.length,
          reviews,
          friendListNotes: friendMatches.filter((f) => f.notes || f.favoriteDishes),
        });
      } catch (err) {
        return toErrorContent(err);
      }
    }
  );
}

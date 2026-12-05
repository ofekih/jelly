import { beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { RestaurantEntry, SharedListPayload } from '../../src/types';
import type { StoredPrediction } from '../../src/lib/predictions';
import { haversineDistanceMiles } from '../../src/lib/geo';
import { createJellyMcpServer } from '../src/mcp/server';
import type {
  CatalogSearchResponse,
  FriendSummary,
  JellyMcpBackend,
  RankingSessionState,
  SpotReviewItem,
  UserState,
} from '../src/mcp/types';

function makeRestaurant(overrides: Partial<RestaurantEntry> & Pick<RestaurantEntry, 'id' | 'name' | 'category' | 'rankIndex' | 'magicScore'>): RestaurantEntry {
  return {
    placeId: overrides.placeId ?? overrides.id.split('__')[0],
    formattedAddress: '123 Main St, San Francisco, CA',
    city: 'San Francisco',
    neighborhood: 'Mission',
    categories: [overrides.category],
    cuisines: ['Japanese'],
    initialRating: overrides.magicScore,
    comparisonsCount: 2,
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

function createFakeBackend(): {
  backend: JellyMcpBackend;
  state: UserState;
  reviews: Map<string, SpotReviewItem[]>;
} {
  const state: UserState = {
    profile: {
      uid: 'u_me',
      displayName: 'Ofek',
      handle: 'ofek',
      defaultCity: 'San Francisco',
      followingIds: ['u_sarah'],
    },
    restaurants: [
      makeRestaurant({
        id: 'p_nopa__restaurants',
        placeId: 'p_nopa',
        name: 'Nopa',
        category: 'restaurants',
        rankIndex: 0,
        magicScore: 9.2,
        cuisines: ['American', 'Californian'],
        notes: 'Pork chop is unbeatable',
        favoriteDishes: 'Wood-grilled pork chop',
        privateNotes: 'Sit at the counter',
        priceLevel: 3,
      }),
      makeRestaurant({
        id: 'p_marufuku__restaurants',
        placeId: 'p_marufuku',
        name: 'Marufuku Ramen',
        category: 'restaurants',
        rankIndex: 1,
        magicScore: 8.4,
        cuisines: ['Japanese', 'Ramen'],
        priceLevel: 2,
      }),
      makeRestaurant({
        id: 'p_statebird__restaurants',
        placeId: 'p_statebird',
        name: 'State Bird Provisions',
        category: 'restaurants',
        rankIndex: 2,
        magicScore: 7.7,
        cuisines: ['American'],
        priceLevel: 3,
      }),
      makeRestaurant({
        id: 'bgg:266192__board_games',
        placeId: 'bgg:266192',
        name: 'Wingspan',
        category: 'board_games',
        rankIndex: 0,
        magicScore: 8.5,
        city: undefined,
        neighborhood: undefined,
        formattedAddress: '2019 · 1–5 players · 40–70 min',
        cuisines: ['Strategy', 'Card Game'],
        media: { year: 2019, creator: 'Elizabeth Hargrave', players: [1, 5], best: [3, 4], time: [40, 70], weight: 2.5 },
      }),
    ],
    bookmarks: [
      {
        id: 'p_burma__restaurants',
        placeId: 'p_burma',
        name: 'Burma Superstar',
        formattedAddress: '309 Clement St, San Francisco, CA',
        city: 'San Francisco',
        neighborhood: 'Inner Richmond',
        category: 'restaurants',
        categories: ['restaurants'],
        cuisines: ['Burmese'],
        notes: 'Tea leaf salad',
        recommendedBy: 'Sarah (8.9)',
        createdAt: 1500,
        updatedAt: 2500,
      },
      {
        id: 'bgg:167791__board_games',
        placeId: 'bgg:167791',
        name: 'Terraforming Mars',
        formattedAddress: '2016 · 1–5 players · 120 min',
        category: 'board_games',
        categories: ['board_games'],
        cuisines: ['Strategy'],
        media: { year: 2016, creator: 'Jacob Fryxelius', players: [1, 5], time: [120, 120], weight: 3.3 },
        createdAt: 1500,
        updatedAt: 2500,
      },
    ],
    predictions: new Map<string, StoredPrediction>([
      [
        'p_tartine__restaurants',
        {
          score: 9.0,
          confidence: 'high',
          basis: 'Sarah and 3 taste matches loved it',
          raters: 4,
          place: {
            name: 'Tartine Manufactory',
            city: 'San Francisco',
            neighborhood: 'Mission',
            cuisines: ['Bakery', 'American'],
          },
        },
      ],
      [
        'p_burma__restaurants',
        {
          score: 8.6,
          confidence: 'medium',
          basis: 'Sarah rated it 8.9',
          raters: 2,
          place: {
            name: 'Burma Superstar',
            city: 'San Francisco',
            neighborhood: 'Inner Richmond',
            cuisines: ['Burmese'],
          },
        },
      ],
    ]),
  };

  const friendList: SharedListPayload = {
    id: 'u_sarah',
    ownerUid: 'u_sarah',
    ownerName: 'Sarah',
    displayName: 'Sarah Chen',
    handle: 'sarah',
    restaurants: [
      makeRestaurant({
        id: 'p_nopa__restaurants',
        placeId: 'p_nopa',
        name: 'Nopa',
        category: 'restaurants',
        rankIndex: 0,
        magicScore: 9.1,
        cuisines: ['American'],
      }),
      makeRestaurant({
        id: 'p_marufuku__restaurants',
        placeId: 'p_marufuku',
        name: 'Marufuku Ramen',
        category: 'restaurants',
        rankIndex: 1,
        magicScore: 8.6,
        cuisines: ['Ramen'],
      }),
      makeRestaurant({
        id: 'p_statebird__restaurants',
        placeId: 'p_statebird',
        name: 'State Bird Provisions',
        category: 'restaurants',
        rankIndex: 2,
        magicScore: 7.9,
        cuisines: ['American'],
      }),
      makeRestaurant({
        id: 'p_tartine__restaurants',
        placeId: 'p_tartine',
        name: 'Tartine Manufactory',
        category: 'restaurants',
        rankIndex: 3,
        magicScore: 8.9,
        cuisines: ['Bakery'],
        notes: 'Country bread',
      }),
    ],
    bookmarks: [
      {
        id: 'p_burma__restaurants',
        placeId: 'p_burma',
        name: 'Burma Superstar',
        formattedAddress: '309 Clement St, San Francisco, CA',
        city: 'San Francisco',
        category: 'restaurants',
        categories: ['restaurants'],
        cuisines: ['Burmese'],
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    createdAt: 1000,
    updatedAt: 2000,
  };

  const friends: FriendSummary[] = [
    { uid: 'u_sarah', name: 'Sarah Chen', handle: 'sarah', rankedCount: 4, tasteMatchPct: 96, sharedCount: 3 },
  ];

  const reviews = new Map<string, SpotReviewItem[]>([
    [
      'p_nopa__restaurants',
      [
        {
          uid: 'u_sarah',
          authorName: 'Sarah Chen',
          authorHandle: 'sarah',
          text: 'Late night burger is a classic.',
          score: 9.1,
          createdAt: 1000,
          updatedAt: 2000,
          up: 3,
          down: 0,
          isOwn: false,
          isFriend: true,
        },
      ],
    ],
  ]);

  const sessions = new Map<string, RankingSessionState>();

  const backend: JellyMcpBackend = {
    async getUserState() {
      return {
        ...state,
        restaurants: [...state.restaurants],
        bookmarks: [...state.bookmarks],
      };
    },
    async getFriends() {
      return { friends, lists: [friendList] };
    },
    async getFriendList(_uid, friendQuery) {
      if (friendQuery.toLowerCase().includes('sarah') || friendQuery === 'u_sarah') {
        return { friend: friends[0], list: friendList };
      }
      throw new Error(`Friend "${friendQuery}" not found.`);
    },
    async getPlaceStats(keys) {
      const out: Record<string, { sum: number; count: number } | null> = {};
      for (const k of keys) {
        out[k] = k === 'p_nopa__restaurants' ? { sum: 27.3, count: 3 } : null;
      }
      return out;
    },
    async getItemPrice(placeId) {
      if (placeId === 'bgg:266192') {
        return { source: 'amazon', new: { amount: 48, currency: 'USD' }, used: { low: 30, high: 38, count: 4, currency: 'USD' } };
      }
      return null;
    },
    async getSpotReviews(placeKey) {
      return [...(reviews.get(placeKey) ?? [])];
    },
    async searchCatalog(_uid, query, options): Promise<CatalogSearchResponse> {
      const category = options?.category;
      if (category === 'movies' || options?.group === 'watch') {
        return {
          attribution: { provider: 'TMDB', url: 'https://www.themoviedb.org/' },
          results: [
            {
              placeId: 'tmdb:movie:438631',
              name: `${query} (2021)`,
              subtitle: '2021 · Denis Villeneuve',
              category: 'movies',
              categories: ['movies'],
              suggestedCategories: ['movies'],
              tags: ['Sci-Fi', 'Adventure'],
              formattedAddress: '2021 · Denis Villeneuve',
              media: { year: 2021, creator: 'Denis Villeneuve' },
              source: 'tmdb',
            },
          ],
        };
      }
      const targetCat = category ?? 'restaurants';
      const lat = 37.7749;
      const lng = -122.4376;
      const distanceMiles =
        options?.lat !== undefined && options?.lng !== undefined
          ? Math.round(haversineDistanceMiles(options.lat, options.lng, lat, lng) * 10) / 10
          : undefined;
      return {
        results: [
          {
            placeId: 'p_nopa',
            name: 'Nopa',
            subtitle: 'Mission',
            category: targetCat,
            categories: [targetCat, 'bars'],
            suggestedCategories: [targetCat, 'bars'],
            tags: ['American'],
            city: 'San Francisco',
            formattedAddress: '560 Divisadero St, San Francisco, CA',
            lat,
            lng,
            ...(distanceMiles !== undefined ? { distanceMiles } : {}),
            source: 'google_places',
            alreadyRanked: { rank: 1, score: 9.2, category: 'restaurants' },
            communityAvg: 9.1,
            communityCount: 3,
          },
        ],
      };
    },
    async saveBookmark(_uid, bookmark) {
      const idx = state.bookmarks.findIndex((b) => b.id === bookmark.id);
      if (idx >= 0) state.bookmarks[idx] = bookmark;
      else state.bookmarks.unshift(bookmark);
      return bookmark;
    },
    async removeBookmark(_uid, bookmarkId) {
      state.bookmarks = state.bookmarks.filter((b) => b.id !== bookmarkId);
    },
    async updateRankedSpot(_uid, updated) {
      state.restaurants = state.restaurants.map((r) => (r.id === updated.id ? updated : r));
      return updated;
    },
    async updateBookmarkSpot(_uid, updated) {
      state.bookmarks = state.bookmarks.map((b) => (b.id === updated.id ? updated : b));
      return updated;
    },
    async setAiNoteVisibility(_uid, visibility) {
      state.profile.aiNoteVisibility = visibility;
    },
    async saveReview(uid, placeKey, text, score) {
      const list = reviews.get(placeKey) ?? [];
      const existing = list.find((r) => r.uid === uid);
      const item: SpotReviewItem = {
        uid,
        authorName: 'Ofek',
        authorHandle: 'ofek',
        text,
        score,
        createdAt: existing?.createdAt ?? 3000,
        updatedAt: 4000,
        up: existing?.up ?? 0,
        down: existing?.down ?? 0,
        isOwn: true,
        isFriend: false,
      };
      reviews.set(placeKey, [item, ...list.filter((r) => r.uid !== uid)]);
      return item;
    },
    async deleteReview(uid, placeKey) {
      const list = reviews.get(placeKey) ?? [];
      const had = list.some((r) => r.uid === uid);
      reviews.set(
        placeKey,
        list.filter((r) => r.uid !== uid)
      );
      return had;
    },
    async commitPlacedSpot(_uid, _prev, placed, _bms, removeBookmarkId) {
      state.restaurants = placed.restaurants;
      if (removeBookmarkId) state.bookmarks = state.bookmarks.filter((b) => b.id !== removeBookmarkId);
      return placed;
    },
    async commitReorderedCategory(_uid, _prev, next) {
      state.restaurants = next;
    },
    async commitDeletedSpot(uid, deletedEntry, nextRestaurants) {
      state.restaurants = nextRestaurants;
      const list = reviews.get(deletedEntry.id) ?? [];
      const had = list.some((r) => r.uid === uid);
      reviews.set(
        deletedEntry.id,
        list.filter((r) => r.uid !== uid)
      );
      return { deletedReview: had };
    },
    async createRankingSession(session) {
      sessions.set(session.id, session);
    },
    async getRankingSession(uid, sessionId) {
      const s = sessions.get(sessionId);
      return s && s.uid === uid ? s : null;
    },
    async updateRankingSession(session) {
      sessions.set(session.id, session);
    },
    async deleteRankingSession(_uid, sessionId) {
      sessions.delete(sessionId);
    },
  };

  return { backend, state, reviews };
}

async function connectClient(backend: JellyMcpBackend, enableWrite: boolean) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createJellyMcpServer(backend, {
    uid: 'u_me',
    displayName: 'Ofek',
    enableWrite,
    scopes: enableWrite ? ['mcp:read', 'mcp:write'] : ['mcp:read'],
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
}

function parseToolJson(result: Awaited<ReturnType<Client['callTool']>>): any {
  expect(result.isError).not.toBe(true);
  const first = (result.content as Array<{ type: string; text?: string }>)[0];
  expect(first?.type).toBe('text');
  return JSON.parse(first.text!);
}

describe('jelly MCP server tools & prompts', () => {
  let fake: ReturnType<typeof createFakeBackend>;

  beforeEach(() => {
    fake = createFakeBackend();
  });

  it('gates write tools by enableWrite and sets annotations on every tool', async () => {
    const readOnly = await connectClient(fake.backend, false);
    const readTools = await readOnly.client.listTools();
    expect(readTools.tools.map((t) => t.name).sort()).toEqual([
      'get_friend_list',
      'get_overview',
      'get_recommendations',
      'get_spot_details',
      'get_vibe_scale',
      'list_bookmarks',
      'list_friends',
      'list_ranked_spots',
      'list_reviews',
      'plan_together',
      'search_catalog',
    ]);
    for (const tool of readTools.tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }

    const readWrite = await connectClient(fake.backend, true);
    const allTools = await readWrite.client.listTools();
    expect(allTools.tools).toHaveLength(20);
    expect(allTools.tools.some((t) => t.name === 'rank_spot_direct')).toBe(false);
    const allToolNames = allTools.tools.map((t) => t.name);
    for (const tool of allTools.tools) {
      expect(tool.annotations).toBeDefined();
      expect(tool.annotations?.title).toBe(tool.title);
      expect(tool.description ?? '').not.toMatch(/\b(ALWAYS|NEVER)\b/);
      for (const otherName of allToolNames) {
        expect(tool.description ?? '').not.toContain(otherName);
      }
      const props = ((tool.inputSchema as any)?.properties ?? {}) as Record<string, { description?: string }>;
      for (const prop of Object.values(props)) {
        const desc = prop?.description ?? '';
        expect(desc).not.toMatch(/\b(ALWAYS|NEVER)\b/);
        for (const otherName of allToolNames) {
          expect(desc).not.toContain(otherName);
        }
      }
    }
  });

  it('registers all 4 MCP prompts', async () => {
    const { client } = await connectClient(fake.backend, false);
    const list = await client.listPrompts();
    expect(list.prompts.map((p) => p.name).sort()).toEqual([
      'plan_group_outing',
      'rank_new_spot',
      'recommend_tonight',
      'taste_profile',
    ]);
    const prompt = await client.getPrompt({
      name: 'recommend_tonight',
      arguments: { group_or_category: 'board_games', vibe_or_constraints: '4 players' },
    });
    expect(prompt.messages[0].content).toMatchObject({ type: 'text' });
  });

  it('executes all read and social tools accurately', async () => {
    const { client } = await connectClient(fake.backend, false);

    const overview = parseToolJson(await client.callTool({ name: 'get_overview', arguments: {} }));
    expect(overview.totals).toEqual({ ranked: 4, bookmarks: 2 });
    expect(overview.profile.followingCount).toBe(1);

    const ramen = parseToolJson(
      await client.callTool({
        name: 'list_ranked_spots',
        arguments: { category: 'Restaurants', tag: 'Ramen', city: 'San Francisco' },
      })
    );
    expect(ramen.total).toBe(1);
    expect(ramen.spots[0].name).toBe('Marufuku Ramen');

    const games = parseToolJson(
      await client.callTool({
        name: 'list_ranked_spots',
        arguments: { category: 'board_games', players: 4, max_minutes: 60 },
      })
    );
    expect(games.total).toBe(1);
    expect(games.spots[0].name).toBe('Wingspan');

    const bookmarks = parseToolJson(
      await client.callTool({ name: 'list_bookmarks', arguments: { category: 'restaurants' } })
    );
    expect(bookmarks.bookmarks[0].name).toBe('Burma Superstar');
    expect(bookmarks.bookmarks[0].predictedScore).toBe(8.6);

    const details = parseToolJson(
      await client.callTool({ name: 'get_spot_details', arguments: { name: 'Nopa' } })
    );
    expect(details.ranked.privateNotes).toBe('Sit at the counter');
    expect(details.socialMetrics.communityAvg).toBe(9.1);
    expect(details.publicReviews).toHaveLength(1);

    const gameDetails = parseToolJson(
      await client.callTool({ name: 'get_spot_details', arguments: { name: 'Wingspan' } })
    );
    expect(gameDetails.titlePrice[0].text).toBe('$48');

    const recs = parseToolJson(
      await client.callTool({
        name: 'get_recommendations',
        arguments: { category: 'restaurants', include_bookmarks: false },
      })
    );
    expect(recs.recommendations.map((r: any) => r.name)).toEqual(['Tartine Manufactory']);

    const vibeScale = parseToolJson(
      await client.callTool({ name: 'get_vibe_scale', arguments: { category: 'restaurants' } })
    );
    expect(vibeScale.vibes).toHaveLength(20);
    expect(vibeScale.userAnchors.length).toBeGreaterThan(0);
    expect(vibeScale.userAnchors[0]).not.toHaveProperty('score');
    expect(vibeScale.userAnchors[0]).not.toHaveProperty('rank');
    expect(vibeScale.interviewRules.length).toBeGreaterThan(0);
    expect(vibeScale.conversationPrompts.leadingQuestions.length).toBeGreaterThan(0);
    expect(vibeScale.noteSaving).toMatchObject({ defaultVisibility: null, targetField: 'private_notes' });

    const catalog = parseToolJson(
      await client.callTool({ name: 'search_catalog', arguments: { category: 'movies', query: 'Dune' } })
    );
    expect(catalog.attribution.provider).toBe('TMDB');
    expect(catalog.results[0].placeId).toBe('tmdb:movie:438631');

    const nearbyPlace = parseToolJson(
      await client.callTool({
        name: 'search_catalog',
        arguments: { query: 'Nopa', lat: 37.78, lng: -122.44 },
      })
    );
    expect(nearbyPlace.results[0].distanceMiles).toBeTypeOf('number');
    expect(nearbyPlace.results[0].suggestedCategories).toContain('restaurants');

    const friends = parseToolJson(await client.callTool({ name: 'list_friends', arguments: {} }));
    expect(friends.friends[0].name).toBe('Sarah Chen');

    const friendList = parseToolJson(
      await client.callTool({ name: 'get_friend_list', arguments: { friend: '@sarah', category: 'restaurants' } })
    );
    expect(friendList.ranked.length).toBe(4);

    const blend = parseToolJson(
      await client.callTool({
        name: 'plan_together',
        arguments: { friends: ['Sarah'], category: 'restaurants' },
      })
    );
    expect(blend.bothWantToTry[0].name).toBe('Burma Superstar');
    expect(blend.forYouFromFriends[0].name).toBe('Tartine Manufactory');

    const revList = parseToolJson(
      await client.callTool({ name: 'list_reviews', arguments: { name: 'Nopa', category: 'restaurants' } })
    );
    expect(revList.reviewsCount).toBe(1);
  });

  it('executes bookmark, update, review, ranking, reorder, and delete write tools', async () => {
    const { client } = await connectClient(fake.backend, true);

    const toolsList = await client.listTools();
    const startTool = toolsList.tools.find((t) => t.name === 'start_ranking');
    const vibeDesc = (startTool?.inputSchema as any)?.properties?.vibe?.description ?? '';
    expect(vibeDesc).not.toContain('really_liked_it');
    expect(vibeDesc).toContain('verbal vibe identifier');

    // Save bookmark & idempotent update
    const bm1 = parseToolJson(
      await client.callTool({
        name: 'save_bookmark',
        arguments: { category: 'movies', name: 'Dune', place_id: 'tmdb:movie:438631', tags: ['Sci-Fi'] },
      })
    );
    expect(bm1.created).toBe(true);
    const bm2 = parseToolJson(
      await client.callTool({
        name: 'save_bookmark',
        arguments: { category: 'movies', name: 'Dune', place_id: 'tmdb:movie:438631', notes: 'Watch in IMAX' },
      })
    );
    expect(bm2.created).toBe(false);
    expect(bm2.bookmark.notes).toBe('Watch in IMAX');

    // Update spot notes
    const upd = parseToolJson(
      await client.callTool({
        name: 'update_spot',
        arguments: { name: 'Marufuku', category: 'restaurants', notes: 'Great broth', price_level: 1 },
      })
    );
    expect(upd.spot.notes).toBe('Great broth');
    expect(upd.spot.price).toBe('$');

    // Public review create + delete
    const rev = parseToolJson(
      await client.callTool({
        name: 'save_review',
        arguments: { name: 'Nopa', category: 'restaurants', text: 'Always great!' },
      })
    );
    expect(rev.review.text).toBe('Always great!');

    // Interactive SxS ranking + undo + completion (removes matching Burma Superstar bookmark)
    const start = parseToolJson(
      await client.callTool({
        name: 'start_ranking',
        arguments: {
          category: 'restaurants',
          name: 'Burma Superstar',
          place_id: 'p_burma',
          vibe: 'really_loved_it',
          vibe_lean: 'middle',
        },
      })
    );
    expect(start.status).toBe('comparing');
    expect(start.opponent).not.toHaveProperty('score');
    expect(start.opponent).not.toHaveProperty('rank');
    expect(start.question).not.toContain('score');
    const step1 = parseToolJson(
      await client.callTool({
        name: 'answer_ranking_comparison',
        arguments: { session_id: start.sessionId, outcome: 'new_wins' },
      })
    );
    expect(step1.status).toBe('comparing');
    expect(step1.opponent).not.toHaveProperty('score');
    const undone = parseToolJson(
      await client.callTool({
        name: 'answer_ranking_comparison',
        arguments: { session_id: start.sessionId, outcome: 'undo' },
      })
    );
    expect(undone.status).toBe('comparing');
    expect(undone.step).toBe(1);

    let final = undone;
    let safety = 0;
    while (final.status === 'comparing' && safety++ < 12) {
      final = parseToolJson(
        await client.callTool({
          name: 'answer_ranking_comparison',
          arguments: { session_id: start.sessionId, outcome: 'new_wins' },
        })
      );
    }
    expect(final.status).toBe('placed');
    expect(final.rank).toBe(1);
    expect(final.bookmarkRemoved).toBe(true);
    expect(final.placement).toMatchObject({
      rank: 1,
      totalInList: 4,
      above: null,
      canPostPublicReview: true,
    });
    expect(final.placement.below?.name).toBe('Nopa');

    // Start ranking in empty category (movies) -> #1 immediately, auto-saves private notes & quotes draft guidance
    const firstMovie = parseToolJson(
      await client.callTool({
        name: 'start_ranking',
        arguments: {
          category: 'movies',
          name: 'Dune',
          place_id: 'tmdb:movie:438631',
          vibe: 'incredible',
          private_notes: 'Stunning sound design on IMAX',
        },
      })
    );
    expect(firstMovie.status).toBe('placed');
    expect(firstMovie.comparisonsDone).toBe(0);
    expect(firstMovie.rank).toBe(1);
    expect(firstMovie.bookmarkRemoved).toBe(true);
    expect(firstMovie.placement.totalInList).toBe(1);
    expect(firstMovie.spot.privateNotes).toBe('Stunning sound design on IMAX');
    expect(firstMovie.noteVisibilityDefault).toBeNull();
    expect(firstMovie.postRankingGuidance).toContain('Ask ONCE');
    expect(firstMovie.postRankingGuidance).toContain('QUOTE it in full');

    // Ask-once default persisted via update_spot alone and moved on next spot
    const setDefaultOnly = parseToolJson(
      await client.callTool({
        name: 'update_spot',
        arguments: { set_default_note_visibility: 'friends' },
      })
    );
    expect(setDefaultOnly).toMatchObject({ saved: true, defaultNoteVisibility: 'friends' });

    const vibeAfterDefault = parseToolJson(
      await client.callTool({ name: 'get_vibe_scale', arguments: { category: 'restaurants' } })
    );
    expect(vibeAfterDefault.noteSaving).toMatchObject({ defaultVisibility: 'friends', targetField: 'notes' });

    // Reorder spot
    const reordered = parseToolJson(
      await client.callTool({
        name: 'reorder_spot',
        arguments: { name: 'State Bird Provisions', category: 'restaurants', new_rank: 2 },
      })
    );
    expect(reordered.moved).toBe(true);
    expect(reordered.toRank).toBe(2);

    // Delete dry run & real delete
    const dry = parseToolJson(
      await client.callTool({
        name: 'delete_spot',
        arguments: { name: 'Nopa', category: 'restaurants', dry_run: true },
      })
    );
    expect(dry.dryRun).toBe(true);
    expect(fake.state.restaurants.some((r) => r.name === 'Nopa')).toBe(true);

    const realDel = parseToolJson(
      await client.callTool({
        name: 'delete_spot',
        arguments: { name: 'Nopa', category: 'restaurants' },
      })
    );
    expect(realDel.dryRun).toBe(false);
    expect(realDel.deletedPublicReview).toBe(true);
    expect(fake.state.restaurants.some((r) => r.name === 'Nopa')).toBe(false);

    // Remove remaining bookmark
    const rmBm = parseToolJson(
      await client.callTool({
        name: 'remove_bookmark',
        arguments: { name: 'Terraforming Mars', category: 'board_games' },
      })
    );
    expect(rmBm.removed).toBe(true);
  });

  it('returns helpful isError payloads on bad inputs instead of throwing', async () => {
    const { client } = await connectClient(fake.backend, true);

    const badCat = await client.callTool({
      name: 'list_ranked_spots',
      arguments: { category: 'podcasts' },
    });
    expect(badCat.isError).toBe(true);
    expect((badCat.content as any)[0].text).toContain('Valid categories');

    const emptyUpd = await client.callTool({
      name: 'update_spot',
      arguments: { name: 'Nopa' },
    });
    expect(emptyUpd.isError).toBe(true);

    await client.callTool({
      name: 'start_ranking',
      arguments: { category: 'bars', name: 'Home Kitchen', vibe: 'very_good' },
    });
    const numericVibeRejected = await client.callTool({
      name: 'start_ranking',
      arguments: { category: 'restaurants', name: 'Numeric Test', vibe: '9/10' },
    });
    expect(numericVibeRejected.isError).toBe(true);
    expect((numericVibeRejected.content as any)[0].text).toContain('Do not pass a numeric score');
    const manualReview = await client.callTool({
      name: 'save_review',
      arguments: { name: 'Home Kitchen', category: 'bars', text: 'Great!' },
    });
    expect(manualReview.isError).toBe(true);
    expect((manualReview.content as any)[0].text).toContain('manual place ID');
  });
});

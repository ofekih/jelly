import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CATEGORY_GROUP, type BookmarkEntry, type RestaurantEntry, type SharedListPayload, type SpotCategory } from '../../src/types';
import { haversineDistanceMiles } from '../../src/lib/geo';
import { getVibeLabel } from '../../src/lib/ratingTiers';
import { recomputeMagicScores } from '../../src/lib/rankingEngine';
import { buildServerInstructions } from '../src/mcp/instructions';
import { createJellyMcpServer } from '../src/mcp/server';
import type {
  CatalogSearchResponse,
  JellyMcpBackend,
  RankingSessionState,
  SpotReviewItem,
  UserState,
} from '../src/mcp/types';
import {
  VIBE_IDS,
  getVibeScaleForCategory,
  resolveVibe,
  vibeToRating,
  type VibeId,
  type VibeLean,
} from '../src/mcp/vibeScale';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const ALL_VIBE_POINTS: Array<{ vibe: VibeId; lean: VibeLean; rating: number }> = VIBE_IDS.flatMap((vibe) =>
  (['lower', 'middle', 'upper'] as const).map((lean) => ({
    vibe,
    lean,
    rating: vibeToRating(vibe, lean),
  }))
);

function closestVibeForScore(score: number): { vibe: VibeId; lean: VibeLean } {
  const clamped = Math.max(1.0, Math.min(10.0, score));
  let best = ALL_VIBE_POINTS[0];
  let bestDist = Infinity;
  for (const pt of ALL_VIBE_POINTS) {
    const d = Math.abs(pt.rating - clamped);
    if (d < bestDist) {
      bestDist = d;
      best = pt;
    }
  }
  return { vibe: best.vibe, lean: best.lean };
}

function makeSimBackend(initialList: RestaurantEntry[]): {
  backend: JellyMcpBackend;
  state: UserState;
  reviews: Map<string, SpotReviewItem[]>;
} {
  const state: UserState = {
    profile: { uid: 'u_sim', displayName: 'Ofek', handle: 'ofek', defaultCity: 'San Francisco', followingIds: [] },
    restaurants: recomputeMagicScores([...initialList].sort((a, b) => b.initialRating! - a.initialRating!)),
    bookmarks: [],
    predictions: new Map(),
  };
  const reviews = new Map<string, SpotReviewItem[]>();
  const sessions = new Map<string, RankingSessionState>();

  const backend: JellyMcpBackend = {
    async getUserState() {
      return { ...state, restaurants: [...state.restaurants], bookmarks: [...state.bookmarks] };
    },
    async getFriends() {
      return { friends: [], lists: [] as SharedListPayload[] };
    },
    async getFriendList() {
      throw new Error('none');
    },
    async getPlaceStats() {
      return {};
    },
    async getItemPrice() {
      return null;
    },
    async getSpotReviews(placeKey) {
      return [...(reviews.get(placeKey) ?? [])];
    },
    async searchCatalog(_uid, query, options): Promise<CatalogSearchResponse> {
      const candidates = [
        {
          placeId: 'p_burma_richmond',
          name: 'Burma Superstar',
          neighborhood: 'Inner Richmond',
          city: 'San Francisco',
          formattedAddress: '309 Clement St, San Francisco, CA',
          lat: 37.7829,
          lng: -122.4625,
          tags: ['Burmese'],
        },
        {
          placeId: 'p_burma_alameda',
          name: 'Burma Superstar',
          neighborhood: 'Alameda',
          city: 'Alameda',
          formattedAddress: '1345 Park St, Alameda, CA',
          lat: 37.7634,
          lng: -122.2439,
          tags: ['Burmese'],
        },
      ].filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));

      const withDist = candidates.map((c) => ({
        ...c,
        subtitle: c.neighborhood,
        category: (options?.category ?? 'restaurants') as SpotCategory,
        categories: ['restaurants', 'brunch'] as SpotCategory[],
        suggestedCategories: ['restaurants', 'brunch'] as SpotCategory[],
        source: 'google_places' as const,
        ...(options?.lat !== undefined && options?.lng !== undefined
          ? {
              distanceMiles: Math.round(haversineDistanceMiles(options.lat, options.lng, c.lat, c.lng) * 10) / 10,
            }
          : {}),
      }));
      if (options?.lat !== undefined) {
        withDist.sort((a, b) => (a.distanceMiles ?? 999) - (b.distanceMiles ?? 999));
      }
      return { results: withDist };
    },
    async saveBookmark(_uid, bm: BookmarkEntry) {
      state.bookmarks.push(bm);
      return bm;
    },
    async removeBookmark(_uid, id) {
      state.bookmarks = state.bookmarks.filter((b) => b.id !== id);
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
      const item: SpotReviewItem = {
        uid,
        authorName: 'Ofek',
        authorHandle: 'ofek',
        text,
        score,
        createdAt: 1000,
        updatedAt: 2000,
        up: 0,
        down: 0,
        isOwn: true,
        isFriend: false,
      };
      reviews.set(placeKey, [item]);
      return item;
    },
    async deleteReview(_uid, placeKey) {
      return reviews.delete(placeKey);
    },
    async commitPlacedSpot(_uid, _prev, placed, _bms, removeBookmarkId) {
      state.restaurants = placed.restaurants;
      if (removeBookmarkId) state.bookmarks = state.bookmarks.filter((b) => b.id !== removeBookmarkId);
      return placed;
    },
    async commitReorderedCategory(_uid, _prev, next) {
      state.restaurants = next;
    },
    async commitDeletedSpot(_uid, deletedEntry, next) {
      state.restaurants = next;
      return { deletedReview: reviews.delete(deletedEntry.id) };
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

async function connectSimClient(backend: JellyMcpBackend, enableWrite = true) {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createJellyMcpServer(backend, {
    uid: 'u_sim',
    displayName: 'Ofek',
    enableWrite,
    scopes: enableWrite ? ['mcp:read', 'mcp:write'] : ['mcp:read'],
  });
  const client = new Client({ name: 'voice-sim', version: '1.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  return client;
}

function parseJson(res: Awaited<ReturnType<Client['callTool']>>): any {
  expect(res.isError).not.toBe(true);
  return JSON.parse((res.content as Array<{ text: string }>)[0].text);
}

describe('verbal vibe calibration & voice-chat ranking simulation', () => {
  it('maps all 60 (vibe, lean) points strictly monotonically and round-trips to getVibeLabel', () => {
    let prev = 0;
    for (const pt of ALL_VIBE_POINTS) {
      expect(pt.rating).toBeGreaterThanOrEqual(1.0);
      expect(pt.rating).toBeLessThanOrEqual(10.0);
      expect(pt.rating).toBeGreaterThan(prev);
      prev = pt.rating;
    }

    const categoriesToCheck: SpotCategory[] = ['restaurants', 'cities', 'stays', 'movies', 'fiction', 'board_games'];
    for (const cat of categoriesToCheck) {
      const scale = getVibeScaleForCategory(cat, []);
      expect(scale.vibes).toHaveLength(20);
      const group = CATEGORY_GROUP[cat];
      for (const vibeEntry of scale.vibes) {
        for (const lean of ['lower', 'middle', 'upper'] as const) {
          const rating = vibeToRating(vibeEntry.id, lean);
          expect(getVibeLabel(rating, group, cat)).toBe(vibeEntry.description);
        }
      }
    }
  });

  it('never leaks numeric score-to-label boundaries and rejects numeric vibe inputs', async () => {
    const seededList: RestaurantEntry[] = [
      {
        id: 'p_1__restaurants',
        placeId: 'p_1',
        name: 'Anchor Best',
        formattedAddress: 'SF',
        category: 'restaurants',
        categories: ['restaurants'],
        cuisines: ['Japanese'],
        initialRating: 9.2,
        rankIndex: 0,
        magicScore: 9.2,
        comparisonsCount: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'p_2__restaurants',
        placeId: 'p_2',
        name: 'Anchor Good',
        formattedAddress: 'SF',
        category: 'restaurants',
        categories: ['restaurants'],
        cuisines: ['Mexican'],
        initialRating: 6.8,
        rankIndex: 1,
        magicScore: 6.8,
        comparisonsCount: 0,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const { backend } = makeSimBackend(seededList);
    const client = await connectSimClient(backend, true);

    const instructionsWrite = buildServerInstructions({
      uid: 'u_sim',
      enableWrite: true,
      scopes: ['mcp:read', 'mcp:write'],
    });
    const instructionsRead = buildServerInstructions({
      uid: 'u_sim',
      enableWrite: false,
      scopes: ['mcp:read'],
    });
    const tierBoundaryRe = /\b(3\.9|5\.9|7\.4|7\.5|8\.7|8\.8|9\.8)\b|\d\.\d\s*[–-]\s*\d\.\d/;
    // Check that neither instructions nor tools nor get_vibe_scale leak tier boundaries (ignore "1.0–10.0" scale & "1.0–5.0" BGG weight range)
    const stripFullScale = (s: string) => s.replace(/1\.0[–-](?:10|5)\.0/g, '');
    expect(stripFullScale(instructionsWrite)).not.toMatch(tierBoundaryRe);
    expect(stripFullScale(instructionsRead)).not.toMatch(tierBoundaryRe);

    const tools = await client.listTools();
    for (const tool of tools.tools) {
      const serialized = stripFullScale(JSON.stringify(tool));
      expect(serialized).not.toMatch(tierBoundaryRe);
      expect(serialized).not.toContain('gut_rating');
    }

    for (const cat of ['restaurants', 'stays', 'movies', 'fiction', 'board_games'] as const) {
      const scale = parseJson(await client.callTool({ name: 'get_vibe_scale', arguments: { category: cat } }));
      const serialized = stripFullScale(JSON.stringify(scale));
      expect(serialized).not.toMatch(tierBoundaryRe);
      for (const anchor of scale.userAnchors) {
        expect(anchor).not.toHaveProperty('score');
        expect(anchor).not.toHaveProperty('rank');
      }
    }

    for (const bad of ['9', '9/10', '8.5', '10 out of 10', '7.2 / 10']) {
      expect(() => resolveVibe(bad)).toThrow(/Do not pass a numeric score/);
    }
    expect(resolveVibe('really_liked_it')).toBe('really_liked_it');
    expect(resolveVibe('Really liked it')).toBe('really_liked_it');
    expect(resolveVibe('Loved it · Would rave about it')).toBe('loved_it');
  });

  it('completes a realistic end-to-end voice ranking flow with location disambiguation, tie/skip/undo, placement summary, notes, and review', async () => {
    const existing: RestaurantEntry[] = [
      { id: 'p_a__restaurants', placeId: 'p_a', name: 'Nopa', formattedAddress: 'SF', city: 'San Francisco', neighborhood: 'Alamo Square', category: 'restaurants', categories: ['restaurants'], cuisines: ['American'], initialRating: 9.2, rankIndex: 0, magicScore: 9.2, comparisonsCount: 3, createdAt: 1, updatedAt: 1 },
      { id: 'p_b__restaurants', placeId: 'p_b', name: 'Marufuku Ramen', formattedAddress: 'SF', city: 'San Francisco', neighborhood: 'Japantown', category: 'restaurants', categories: ['restaurants'], cuisines: ['Ramen'], initialRating: 8.5, rankIndex: 1, magicScore: 8.5, comparisonsCount: 3, createdAt: 1, updatedAt: 1 },
      { id: 'p_c__restaurants', placeId: 'p_c', name: 'Liholiho Yacht Club', formattedAddress: 'SF', city: 'San Francisco', neighborhood: 'Lower Nob Hill', category: 'restaurants', categories: ['restaurants'], cuisines: ['Hawaiian'], initialRating: 7.9, rankIndex: 2, magicScore: 7.9, comparisonsCount: 3, createdAt: 1, updatedAt: 1 },
      { id: 'p_d__restaurants', placeId: 'p_d', name: 'Tacko', formattedAddress: 'SF', city: 'San Francisco', neighborhood: 'Marina', category: 'restaurants', categories: ['restaurants'], cuisines: ['Mexican'], initialRating: 6.4, rankIndex: 3, magicScore: 6.4, comparisonsCount: 3, createdAt: 1, updatedAt: 1 },
    ];
    const { backend } = makeSimBackend(existing);
    const client = await connectSimClient(backend, true);

    // 1. Voice caller mentions "Burma Superstar" with device location in Inner Richmond SF
    const search = parseJson(
      await client.callTool({
        name: 'search_catalog',
        arguments: { query: 'Burma', lat: 37.781, lng: -122.461 },
      })
    );
    expect(search.results).toHaveLength(2);
    expect(search.results[0].neighborhood).toBe('Inner Richmond');
    expect(search.results[0].distanceMiles).toBeLessThan(1.0);
    const chosen = search.results[0];

    // 2. Fetch verbal vibe scale for chosen category
    const scale = parseJson(
      await client.callTool({ name: 'get_vibe_scale', arguments: { category: chosen.category } })
    );
    expect(scale.vibes.some((v: any) => v.id === 'really_great')).toBe(true);

    // 3. Start ranking with qualitative vibe (no numeric score)
    const start = parseJson(
      await client.callTool({
        name: 'start_ranking',
        arguments: {
          category: chosen.category,
          name: chosen.name,
          place_id: chosen.placeId,
          city: chosen.city,
          neighborhood: chosen.neighborhood,
          formatted_address: chosen.formattedAddress,
          lat: chosen.lat,
          lng: chosen.lng,
          tags: chosen.tags,
          vibe: 'really_great',
          vibe_lean: 'upper',
        },
      })
    );
    expect(start.status).toBe('comparing');
    expect(start.opponent).not.toHaveProperty('score');
    expect(start.opponent).not.toHaveProperty('rank');

    // 4. Exercise skip -> undo -> tie -> natural wins/losses against latent preference (~8.2, between Marufuku 8.5 and Liholiho 7.9)
    const latentScores = new Map<string, number>([
      ['p_a__restaurants', 9.2],
      ['p_b__restaurants', 8.5],
      ['p_c__restaurants', 7.9],
      ['p_d__restaurants', 6.4],
    ]);
    const myLatent = 8.2;

    let turn = start;
    // Deliberate skip then undo on step 1
    turn = parseJson(
      await client.callTool({
        name: 'answer_ranking_comparison',
        arguments: { session_id: start.sessionId, outcome: 'skip' },
      })
    );
    if (turn.status === 'comparing') {
      turn = parseJson(
        await client.callTool({
          name: 'answer_ranking_comparison',
          arguments: { session_id: start.sessionId, outcome: 'undo' },
        })
      );
      expect(turn.opponent.id).toBe(start.opponent.id);
    }

    let steps = 0;
    while (turn.status === 'comparing' && steps++ < 12) {
      expect(turn.opponent).not.toHaveProperty('score');
      expect(turn.opponent).not.toHaveProperty('rank');
      const oppScore = latentScores.get(turn.opponent.id) ?? 7.0;
      const diff = myLatent - oppScore;
      const outcome = Math.abs(diff) <= 0.15 ? 'tie' : diff > 0 ? 'new_wins' : 'opponent_wins';
      turn = parseJson(
        await client.callTool({
          name: 'answer_ranking_comparison',
          arguments: { session_id: start.sessionId, outcome },
        })
      );
    }

    expect(turn.status).toBe('placed');
    expect(turn.placement).toMatchObject({
      rank: 3,
      totalInList: 5,
      canPostPublicReview: true,
    });
    expect(turn.placement.above.name).toBe('Marufuku Ramen');
    expect(turn.placement.below.name).toBe('Liholiho Yacht Club');

    // 5. Save personal notes / favorite dishes & post drafted public review
    const updated = parseJson(
      await client.callTool({
        name: 'update_spot',
        arguments: {
          spot_id: turn.spot.id,
          favorite_dishes: 'Tea leaf salad, rainbow salad',
          notes: 'Great Burmese comfort food, lively room.',
        },
      })
    );
    expect(updated.spot.favoriteDishes).toBe('Tea leaf salad, rainbow salad');

    const review = parseJson(
      await client.callTool({
        name: 'save_review',
        arguments: {
          spot_id: turn.spot.id,
          text: 'Loved the tea leaf salad and rainbow salad—lively room and super flavorful.',
        },
      })
    );
    expect(review.review.score).toBe(turn.placement.score);

    const details = parseJson(
      await client.callTool({ name: 'get_spot_details', arguments: { spot_id: turn.spot.id } })
    );
    expect(details.ranked.rank).toBe(3);
    expect(details.ranked.favoriteDishes).toBe('Tea leaf salad, rainbow salad');
    expect(details.publicReviews).toHaveLength(1);
  });

  it('recovers accurate ranks and scores across list sizes even when the initial verbal vibe is off by ±1.5 points', async () => {
    const rng = mulberry32(20261204);

    async function runBatch(listSize: number, bias: number) {
      const rankErrors: number[] = [];
      const scoreErrors: number[] = [];
      const compCounts: number[] = [];

      const trials = 25;
      for (let t = 0; t < trials; t++) {
        // Build list with realistic spread of latent scores in [3.0, 9.6]
        const existingLatent = Array.from({ length: listSize }, (_, idx) => {
          const base = listSize === 1 ? 7.2 : 9.4 - (idx / (listSize - 1)) * 6.0;
          const jitter = (rng() - 0.5) * 0.2;
          return Math.round(Math.max(2.0, Math.min(9.8, base + jitter)) * 10) / 10;
        }).sort((a, b) => b - a);

        const existingEntries: RestaurantEntry[] = existingLatent.map((s, idx) => ({
          id: `p_${idx}__restaurants`,
          placeId: `p_${idx}`,
          name: `Spot ${idx + 1}`,
          formattedAddress: 'SF',
          category: 'restaurants',
          categories: ['restaurants'],
          cuisines: idx % 3 === 0 ? ['Ramen'] : ['Italian'],
          initialRating: s,
          rankIndex: idx,
          magicScore: s,
          comparisonsCount: 3,
          createdAt: 1,
          updatedAt: 1,
        }));

        const { backend } = makeSimBackend(existingEntries);
        const client = await connectSimClient(backend, true);

        const trueScore = Math.round((3.5 + rng() * 5.8) * 10) / 10;
        const trueRank = existingLatent.filter((s) => s > trueScore).length + 1;

        const noisyPerceived = trueScore + bias + (rng() - 0.5) * 0.3;
        const { vibe, lean } = closestVibeForScore(noisyPerceived);

        let turn = parseJson(
          await client.callTool({
            name: 'start_ranking',
            arguments: {
              category: 'restaurants',
              name: 'Candidate Spot',
              place_id: `cand_${t}`,
              tags: ['Ramen'],
              vibe,
              vibe_lean: lean,
            },
          })
        );

        let steps = 0;
        while (turn.status === 'comparing' && steps++ < 15) {
          const oppIdx = Number(turn.opponent.id.split('_')[1]);
          const oppScore = existingLatent[oppIdx];
          const diff = trueScore - oppScore;
          const outcome = Math.abs(diff) <= 0.1 ? 'tie' : diff > 0 ? 'new_wins' : 'opponent_wins';
          turn = parseJson(
            await client.callTool({
              name: 'answer_ranking_comparison',
              arguments: { session_id: turn.sessionId, outcome },
            })
          );
        }

        expect(turn.status).toBe('placed');
        rankErrors.push(Math.abs(turn.placement.rank - trueRank));
        scoreErrors.push(Math.abs(turn.placement.score - trueScore));
        compCounts.push(turn.comparisonsDone);
      }

      return {
        medianRankErr: median(rankErrors),
        medianScoreErr: median(scoreErrors),
        medianComps: median(compCounts),
      };
    }

    // 1. Accurate verbal vibe across sizes 1, 5, 20, 50
    for (const size of [1, 5, 20, 50]) {
      const res = await runBatch(size, 0);
      expect(res.medianRankErr).toBeLessThanOrEqual(1);
      if (size >= 5) expect(res.medianScoreErr).toBeLessThanOrEqual(0.35);
      expect(res.medianComps).toBeLessThanOrEqual(8);
    }

    // 2. Inflated (+1.5) and underestimated (-1.5) verbal vibes on populated lists (5, 20, 50)
    for (const bias of [1.5, -1.5]) {
      const r5 = await runBatch(5, bias);
      expect(r5.medianRankErr).toBeLessThanOrEqual(1);

      const r20 = await runBatch(20, bias);
      expect(r20.medianRankErr).toBeLessThanOrEqual(1);
      expect(r20.medianScoreErr).toBeLessThanOrEqual(0.4);

      const r50 = await runBatch(50, bias);
      expect(r50.medianRankErr).toBeLessThanOrEqual(2);
      expect(r50.medianScoreErr).toBeLessThanOrEqual(0.4);
    }
  });
});

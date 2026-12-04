import { beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { RestaurantEntry } from '../../src/types';
import { createFirestoreBackend } from '../src/mcp/firestoreBackend';
import { createFirestoreOAuthStore, sha256Hex } from '../src/mcp/oauthStore';
import { createJellyMcpServer } from '../src/mcp/server';
import { adminDb, clearProject } from './helpers';

const PROJECT = 'demo-jelly-mcp';
const db = adminDb(PROJECT);

const DUMMY_SECRETS = {
  tmdbReadToken: () => '',
  googleBooksKey: () => '',
  bggToken: () => '',
  twitchClientId: () => '',
  twitchClientSecret: () => '',
  placesServerApiKey: () => '',
};

async function connectEmuClient(uid = 'u_mcp_1') {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const backend = createFirestoreBackend(db, DUMMY_SECRETS);
  const server = createJellyMcpServer(backend, {
    uid,
    email: 'ofek@example.com',
    displayName: 'Ofek',
    enableWrite: true,
    scopes: ['mcp:read', 'mcp:write'],
    clientName: 'Emulator Test',
  });
  const client = new Client({ name: 'emu-test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client };
}

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>): any {
  expect(res.isError).not.toBe(true);
  return JSON.parse((res.content as Array<{ text: string }>)[0].text);
}

async function seedRestaurants(uid: string) {
  await db.doc(`users/${uid}`).set({ displayName: 'Ofek', handle: 'ofek', defaultCity: 'San Francisco' });
  await db.doc(`profiles/${uid}`).set({
    handle: 'ofek',
    handleLower: 'ofek',
    displayName: 'Ofek',
    nameLower: 'ofek',
    followingIds: [],
    rankedCount: 4,
    updatedAt: 1000,
  });

  const spots: RestaurantEntry[] = [
    {
      id: 'p_damu__restaurants',
      placeId: 'p_damu',
      name: 'Sushi Damu, PAYCE',
      formattedAddress: 'Tustin, CA',
      city: 'Tustin',
      category: 'restaurants',
      categories: ['restaurants'],
      cuisines: ['Japanese', 'Sushi'],
      initialRating: 9.5,
      rankIndex: 0,
      magicScore: 9.5,
      comparisonsCount: 3,
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'p_sho__restaurants',
      placeId: 'p_sho',
      name: 'Sushi Sho',
      formattedAddress: 'El Cerrito, CA',
      city: 'El Cerrito',
      category: 'restaurants',
      categories: ['restaurants'],
      cuisines: ['Japanese', 'Sushi'],
      initialRating: 8.6,
      rankIndex: 1,
      magicScore: 8.6,
      comparisonsCount: 3,
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'p_darkroom__restaurants',
      placeId: 'p_darkroom',
      name: 'DARKROOM',
      formattedAddress: 'Santa Ana, CA',
      city: 'Santa Ana',
      category: 'restaurants',
      categories: ['restaurants'],
      cuisines: ['Wine Bar'],
      initialRating: 7.9,
      rankIndex: 2,
      magicScore: 7.9,
      comparisonsCount: 2,
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'p_yuzu__restaurants',
      placeId: 'p_yuzu',
      name: 'Yuzu Japanese',
      formattedAddress: 'SF, CA',
      city: 'San Francisco',
      category: 'restaurants',
      categories: ['restaurants'],
      cuisines: ['Japanese'],
      initialRating: 7.2,
      rankIndex: 3,
      magicScore: 7.2,
      comparisonsCount: 2,
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];

  await Promise.all(spots.map((s) => db.doc(`users/${uid}/restaurants/${s.id}`).set(s)));
}

beforeEach(async () => {
  await clearProject(PROJECT);
});

describe('MCP Firestore backend against real Firestore emulator', () => {
  it('completes minimal-args start_ranking + SxS (tie/skip/undo) without undefined field errors', async () => {
    await seedRestaurants('u_mcp_1');
    const { client } = await connectEmuClient('u_mcp_1');

    // Haiku minimal args (no neighborhood, lat, lng, price_range, or media)
    let turn = parseToolJson(
      await client.callTool({
        name: 'start_ranking',
        arguments: { category: 'restaurants', name: 'Falafel Stop', city: 'San Jose', vibe: 'loved_it' },
      })
    );
    expect(turn.status).toBe('comparing');
    expect(turn.sessionId).toBeTruthy();

    const sessionId = turn.sessionId as string;
    const storedSession = await db.doc(`mcpRankingSessions/${sessionId}`).get();
    expect(storedSession.exists).toBe(true);

    // Exercise skip, undo, and win/loss through to placed
    turn = parseToolJson(
      await client.callTool({ name: 'answer_ranking_comparison', arguments: { session_id: sessionId, outcome: 'skip' } })
    );
    expect(turn.status).toBe('comparing');
    expect(turn.canUndo).toBe(true);

    turn = parseToolJson(
      await client.callTool({ name: 'answer_ranking_comparison', arguments: { session_id: sessionId, outcome: 'undo' } })
    );
    expect(turn.status).toBe('comparing');

    let guard = 0;
    while (turn.status === 'comparing' && guard++ < 12) {
      const outcome = guard === 1 ? 'tie' : turn.opponent.name === 'Sushi Damu, PAYCE' ? 'opponent_wins' : 'new_wins';
      turn = parseToolJson(
        await client.callTool({ name: 'answer_ranking_comparison', arguments: { session_id: sessionId, outcome } })
      );
    }

    expect(turn.status).toBe('placed');
    expect(turn.placement.totalInList).toBe(5);
    expect(turn.spot.name).toBe('Falafel Stop');

    const [restSnap, sharedSnap, profileSnap, deletedSessionSnap] = await Promise.all([
      db.doc(`users/u_mcp_1/restaurants/${turn.spot.id}`).get(),
      db.doc('sharedLists/u_mcp_1').get(),
      db.doc('profiles/u_mcp_1').get(),
      db.doc(`mcpRankingSessions/${sessionId}`).get(),
    ]);
    expect(restSnap.exists).toBe(true);
    expect(sharedSnap.exists).toBe(true);
    expect((sharedSnap.data()?.restaurants ?? []).length).toBe(5);
    expect(profileSnap.data()?.rankedCount).toBe(5);
    expect(deletedSessionSnap.exists).toBe(false);
  });

  it('completes full-Places-args SxS (without media), notes, reviews, bookmarks, reorder, and delete on real Firestore', async () => {
    await seedRestaurants('u_mcp_1');
    const { client } = await connectEmuClient('u_mcp_1');

    const toolsRes = await client.listTools();
    expect(toolsRes.tools.some((t) => t.name === 'rank_spot_direct')).toBe(false);
    expect(toolsRes.tools).toHaveLength(20);

    // Sonnet full Google Places fields, intentionally omitting `media`
    let turn = parseToolJson(
      await client.callTool({
        name: 'start_ranking',
        arguments: {
          category: 'restaurants',
          place_id: 'ChIJ_falafel_stop',
          name: 'Falafel STOP',
          city: 'Sunnyvale',
          neighborhood: 'Nimitz',
          formatted_address: '1325 Sunnyvale Saratoga Rd, Sunnyvale, CA 94087, USA',
          lat: 37.3512025,
          lng: -122.0326637,
          google_maps_uri: 'https://maps.google.com/?cid=9726814169553864452',
          price_level: 1,
          price_range: { currency: 'USD', start: 10, end: 20 },
          primary_type_display: 'Mediterranean Restaurant',
          tags: ['Mediterranean', 'Middle Eastern'],
          vibe: 'really_liked_it',
          vibe_lean: 'middle',
        },
      })
    );
    expect(turn.status).toBe('comparing');

    let steps = 0;
    while (turn.status === 'comparing' && steps++ < 12) {
      const outcome = turn.opponent.name.includes('Yuzu') ? 'new_wins' : 'opponent_wins';
      turn = parseToolJson(
        await client.callTool({
          name: 'answer_ranking_comparison',
          arguments: { session_id: turn.sessionId, outcome },
        })
      );
    }
    expect(turn.status).toBe('placed');
    expect(turn.spot.id).toBe('ChIJ_falafel_stop__restaurants');

    const updated = parseToolJson(
      await client.callTool({
        name: 'update_spot',
        arguments: { spot_id: turn.spot.id, favorite_dishes: 'Falafel pita & hummus' },
      })
    );
    expect(updated.spot.favoriteDishes).toBe('Falafel pita & hummus');

    // Ask-once flow on real Firestore: auto-saved private note -> user picks 'friends' -> moved to list notes & default persisted
    const firstPrivate = parseToolJson(
      await client.callTool({
        name: 'update_spot',
        arguments: { spot_id: turn.spot.id, private_notes: 'Fresh crispy falafel, classic weekly go-to' },
      })
    );
    expect(firstPrivate.spot.privateNotes).toBe('Fresh crispy falafel, classic weekly go-to');

    const promoted = parseToolJson(
      await client.callTool({
        name: 'update_spot',
        arguments: {
          spot_id: turn.spot.id,
          set_default_note_visibility: 'friends',
          notes: 'Fresh crispy falafel, classic weekly go-to',
          private_notes: '',
        },
      })
    );
    expect(promoted.defaultNoteVisibility).toBe('friends');
    expect(promoted.spot.notes).toBe('Fresh crispy falafel, classic weekly go-to');
    expect(promoted.spot.privateNotes).toBeUndefined();

    const storedDoc = (await db.doc(`users/u_mcp_1/restaurants/${turn.spot.id}`).get()).data()!;
    expect(storedDoc.notes).toBe('Fresh crispy falafel, classic weekly go-to');
    expect('privateNotes' in storedDoc).toBe(false);

    const nextVibe = parseToolJson(
      await client.callTool({ name: 'get_vibe_scale', arguments: { category: 'restaurants' } })
    );
    expect(nextVibe.noteSaving).toMatchObject({ defaultVisibility: 'friends', targetField: 'notes' });

    const savedRev = parseToolJson(
      await client.callTool({
        name: 'save_review',
        arguments: { spot_id: turn.spot.id, text: 'Best fresh falafel around!' },
      })
    );
    expect(savedRev.review.text).toBe('Best fresh falafel around!');

    const revList = parseToolJson(
      await client.callTool({ name: 'list_reviews', arguments: { spot_id: turn.spot.id } })
    );
    expect(revList.reviews).toHaveLength(1);

    const bm = parseToolJson(
      await client.callTool({
        name: 'save_bookmark',
        arguments: { category: 'restaurants', name: 'Mensho Tokyo', place_id: 'ChIJ_mensho', city: 'San Francisco' },
      })
    );
    expect(bm.bookmark.id).toBe('ChIJ_mensho__restaurants');

    const rmBm = parseToolJson(
      await client.callTool({ name: 'remove_bookmark', arguments: { bookmark_id: bm.bookmark.id } })
    );
    expect(rmBm.removed).toBe(true);

    const reordered = parseToolJson(
      await client.callTool({ name: 'reorder_spot', arguments: { spot_id: turn.spot.id, new_rank: 2 } })
    );
    expect(reordered.toRank).toBe(2);

    const dry = parseToolJson(
      await client.callTool({ name: 'delete_spot', arguments: { spot_id: turn.spot.id, dry_run: true } })
    );
    expect(dry.dryRun).toBe(true);

    const del = parseToolJson(
      await client.callTool({ name: 'delete_spot', arguments: { spot_id: turn.spot.id } })
    );
    expect(del.dryRun).toBe(false);
    expect(del.deletedPublicReview).toBe(true);
    expect((await db.doc(`users/u_mcp_1/restaurants/${turn.spot.id}`).get()).exists).toBe(false);
  });

  it('persists OAuth clients, nonces, auth codes, grants, and rotating tokens on real Firestore', async () => {
    const store = createFirestoreOAuthStore(db);

    await store.saveClient({
      clientId: 'cli_emu',
      clientName: 'Claude Emulator',
      redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
      tokenEndpointAuthMethod: 'none',
      createdAt: 1000,
    });
    expect((await store.getClient('cli_emu'))?.clientName).toBe('Claude Emulator');

    await store.saveNonce({
      nonce: 'nonce_1',
      clientId: 'cli_emu',
      clientName: 'Claude Emulator',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      codeChallenge: 'chal',
      codeChallengeMethod: 'S256',
      requestedScope: 'mcp:read mcp:write',
      createdAt: 1000,
      expiresAt: Date.now() + 60_000,
    });
    expect((await store.consumeNonce('nonce_1'))?.clientId).toBe('cli_emu');
    expect(await store.consumeNonce('nonce_1')).toBeNull();

    await store.saveAuthCode({
      codeHash: sha256Hex('raw_code_1'),
      uid: 'u_oauth_1',
      email: 'ofek@example.com',
      displayName: 'Ofek',
      clientId: 'cli_emu',
      clientName: 'Claude Emulator',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      codeChallenge: 'chal',
      codeChallengeMethod: 'S256',
      scope: 'mcp:read mcp:write',
      tokensValidAfterMs: 500,
      createdAt: 1000,
      expiresAt: Date.now() + 60_000,
    });
    expect((await store.consumeAuthCode('raw_code_1'))?.uid).toBe('u_oauth_1');
    expect(await store.consumeAuthCode('raw_code_1')).toBeNull();

    const issued = await store.issueGrantAndTokens({
      uid: 'u_oauth_1',
      email: 'ofek@example.com',
      displayName: 'Ofek',
      clientId: 'cli_emu',
      clientName: 'Claude Emulator',
      scope: 'mcp:read mcp:write',
      tokensValidAfterMs: 500,
    });

    const valid = await store.validateAccessToken(issued.accessToken, async () => 500);
    expect(valid?.uid).toBe('u_oauth_1');
    expect(await store.listUserGrants('u_oauth_1')).toHaveLength(1);

    const rotated = await store.rotateRefreshToken(issued.refreshToken, 'cli_emu', undefined, async () => 500);
    expect(rotated.status).toBe('ok');
    if (rotated.status === 'ok') {
      expect(await store.validateAccessToken(rotated.accessToken, async () => 500)).not.toBeNull();
    }

    // Replaying old refresh token revokes the whole grant
    const replay = await store.rotateRefreshToken(issued.refreshToken, 'cli_emu', undefined, async () => 500);
    expect(replay.status).toBe('reused');
    expect(await store.validateAccessToken(issued.accessToken, async () => 500)).toBeNull();
    expect(await store.listUserGrants('u_oauth_1')).toHaveLength(0);

    // Explicit grant revocation from Settings
    const second = await store.issueGrantAndTokens({
      uid: 'u_oauth_1',
      email: 'ofek@example.com',
      displayName: 'Ofek',
      clientId: 'cli_emu',
      clientName: 'Claude Emulator',
      scope: 'mcp:read',
      tokensValidAfterMs: 500,
    });
    expect(await store.listUserGrants('u_oauth_1')).toHaveLength(1);
    expect(await store.revokeGrant('u_oauth_1', second.grant.id)).toBe(true);
    expect(await store.validateAccessToken(second.accessToken, async () => 500)).toBeNull();
    expect(await store.listUserGrants('u_oauth_1')).toHaveLength(0);
  });
});

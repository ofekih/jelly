import { createHash } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { BookmarkEntry, RestaurantEntry, SharedListPayload } from '../../src/types';
import { createMcpApp, DEFAULT_MCP_LOGO_URI } from '../src/mcp/app';
import { createMemoryOAuthStore, type CimdFetch, type DnsLookupFn } from '../src/mcp/oauthStore';
import type { JellyMcpBackend, UserState } from '../src/mcp/types';

function makeMinimalBackend(): JellyMcpBackend {
  const state: UserState = {
    profile: { uid: 'uid_1', displayName: 'Ofek', handle: 'ofek', followingIds: [] },
    restaurants: [
      {
        id: 'p1__restaurants',
        placeId: 'p1',
        name: 'Mensho Tokyo',
        formattedAddress: '672 Geary St, San Francisco, CA',
        city: 'San Francisco',
        category: 'restaurants',
        categories: ['restaurants'],
        cuisines: ['Ramen'],
        initialRating: 9.0,
        rankIndex: 0,
        magicScore: 9.0,
        comparisonsCount: 0,
        createdAt: 1000,
        updatedAt: 1000,
      } satisfies RestaurantEntry,
    ],
    bookmarks: [],
    predictions: new Map(),
  };

  return {
    async getUserState() {
      return { ...state, restaurants: [...state.restaurants], bookmarks: [...state.bookmarks] };
    },
    async getFriends() {
      return { friends: [], lists: [] as SharedListPayload[] };
    },
    async getFriendList() {
      throw new Error('No friends');
    },
    async getPlaceStats() {
      return {};
    },
    async getItemPrice() {
      return null;
    },
    async getSpotReviews() {
      return [];
    },
    async searchCatalog() {
      return { results: [] };
    },
    async saveBookmark(_uid, bm: BookmarkEntry) {
      state.bookmarks.push(bm);
      return bm;
    },
    async removeBookmark() {},
    async updateRankedSpot(_uid, updated) {
      return updated;
    },
    async updateBookmarkSpot(_uid, updated) {
      return updated;
    },
    async setAiNoteVisibility(_uid, visibility) {
      state.profile.aiNoteVisibility = visibility;
    },
    async saveReview() {
      throw new Error('unused');
    },
    async deleteReview() {
      return false;
    },
    async commitPlacedSpot(_uid, _p, placed) {
      return placed;
    },
    async commitReorderedCategory() {},
    async commitDeletedSpot() {
      return { deletedReview: false };
    },
    async createRankingSession() {},
    async getRankingSession() {
      return null;
    },
    async updateRankingSession() {},
    async deleteRankingSession() {},
  };
}

function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}

function buildTestApp(opts?: {
  cimdFetchFn?: CimdFetch;
  cimdLookupFn?: DnsLookupFn;
  validAfterMs?: () => number;
  staticTokenConfig?: () => { token?: string; uid?: string; enableWrite?: boolean };
}) {
  const oauthStore = createMemoryOAuthStore();
  const validAfterFn = opts?.validAfterMs ?? (() => 1000);
  const app = createMcpApp({
    backend: makeMinimalBackend(),
    oauthStore,
    verifyFirebaseToken: async (token) => {
      if (token === 'valid_firebase_token') {
        return { uid: 'uid_1', email: 'ofek@example.com', name: 'Ofek', tokensValidAfterMs: validAfterFn() };
      }
      throw new Error('Invalid token');
    },
    getTokensValidAfterMs: async () => validAfterFn(),
    cimdFetchFn: opts?.cimdFetchFn,
    cimdLookupFn: opts?.cimdLookupFn,
    staticTokenConfig: opts?.staticTokenConfig,
  });
  return { app, oauthStore };
}

describe('jelly MCP HTTP + OAuth 2.1 integration', () => {
  it('serves RFC 9728, RFC 8414, SEP-1649 Server Card, and icons with proper CORS/CORP', async () => {
    const { app } = buildTestApp();

    const pr1 = await request(app)
      .get('/.well-known/oauth-protected-resource')
      .set('X-Forwarded-Host', 'eatwithjelly.com');
    expect(pr1.status).toBe(200);
    expect(pr1.body.resource).toBe('https://eatwithjelly.com/mcp');
    expect(pr1.body.authorization_servers).toEqual(['https://eatwithjelly.com']);

    const pr2 = await request(app)
      .get('/.well-known/oauth-protected-resource/mcp')
      .set('X-Forwarded-Host', 'eatwithjelly.com');
    expect(pr2.status).toBe(200);
    expect(pr2.body).toEqual(pr1.body);

    const asMeta = await request(app)
      .get('/.well-known/oauth-authorization-server')
      .set('X-Forwarded-Host', 'eatwithjelly.com');
    expect(asMeta.status).toBe(200);
    expect(asMeta.body.issuer).toBe('https://eatwithjelly.com');
    expect(asMeta.body.code_challenge_methods_supported).toEqual(['S256']);
    expect(asMeta.body.client_id_metadata_document_supported).toBe(true);
    expect(asMeta.body.logo_uri).toBe(DEFAULT_MCP_LOGO_URI);
    expect(asMeta.body.logo_uri).toMatch(/^https:\/\/lh3\.googleusercontent\.com\/d\/[^/]+=s128$/);
    expect(asMeta.body.logo_uri.startsWith('data:')).toBe(false);

    const card = await request(app)
      .get('/.well-known/mcp/server-card.json')
      .set('X-Forwarded-Host', 'eatwithjelly.com');
    expect(card.status).toBe(200);
    expect(card.body.description.length).toBeLessThanOrEqual(100);
    expect(card.body.remotes[0]).toEqual({ type: 'streamable-http', url: 'https://eatwithjelly.com/mcp' });

    const cardAlias = await request(app).get('/mcp/server-card').set('X-Forwarded-Host', 'eatwithjelly.com');
    expect(cardAlias.status).toBe(200);

    const png = await request(app).get('/mcp/icon.png');
    expect(png.status).toBe(200);
    expect(png.headers['content-type']).toContain('image/png');
    expect(png.headers['cross-origin-resource-policy']).toBe('cross-origin');

    const svg = await request(app).get('/mcp/icon.svg');
    expect(svg.status).toBe(200);
    expect(svg.headers['content-type']).toContain('image/svg+xml');
    expect(svg.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('enforces transport rules, CORS expose headers, and 401 WWW-Authenticate', async () => {
    const { app } = buildTestApp();

    const opt = await request(app).options('/mcp');
    expect(opt.status).toBe(204);
    expect(opt.headers['access-control-expose-headers']).toContain('WWW-Authenticate');

    const getMcp = await request(app).get('/mcp');
    expect(getMcp.status).toBe(405);
    expect(getMcp.headers.allow).toBe('POST, DELETE, OPTIONS');

    const delMcp = await request(app).delete('/mcp');
    expect(delMcp.status).toBe(200);
    expect(delMcp.body).toEqual({ ok: true });

    const unauth = await request(app)
      .post('/mcp')
      .set('X-Forwarded-Host', 'eatwithjelly.com')
      .send({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(unauth.status).toBe(401);
    expect(unauth.headers['www-authenticate']).toContain(
      'resource_metadata="https://eatwithjelly.com/.well-known/oauth-protected-resource/mcp"'
    );
  });

  it('completes DCR -> PKCE S256 -> consent -> MCP tools/list for Read-only and Read & Write', async () => {
    const { app } = buildTestApp();

    const badReg = await request(app).post('/mcp/oauth/register').send({
      client_name: 'Bad',
      redirect_uris: ['http://evil.example.com/cb'],
    });
    expect(badReg.status).toBe(400);

    const reg = await request(app).post('/mcp/oauth/register').send({
      client_name: 'Claude Test',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    expect(reg.status).toBe(201);
    const clientId = reg.body.client_id;

    // Missing PKCE rejected with 400 HTML + CSP
    const noPkce = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    });
    expect(noPkce.status).toBe(400);
    expect(noPkce.headers['content-security-policy']).toContain("default-src 'none'");

    const verifierRead = 'verifier_read_only_123456789012345678901234567890';
    const authRes = await request(app)
      .get('/mcp/oauth/authorize')
      .set('X-Forwarded-Host', 'eatwithjelly.com')
      .query({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: s256(verifierRead),
        code_challenge_method: 'S256',
        state: 'st_read',
      });
    expect(authRes.status).toBe(302);
    const consentLoc = new URL(authRes.headers.location);
    const nonce = consentLoc.searchParams.get('request')!;

    const reqInfo = await request(app).get('/mcp/oauth/request').query({ id: nonce });
    expect(reqInfo.status).toBe(200);
    expect(reqInfo.body.clientName).toBe('Claude Test');

    // Unauthenticated approve fails
    const unauthApprove = await request(app)
      .post('/mcp/oauth/approve')
      .send({ requestId: nonce, decision: 'allow', scope: 'mcp:read' });
    expect(unauthApprove.status).toBe(401);

    // Valid approve
    const approve = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonce, decision: 'allow', scope: 'mcp:read' });
    expect(approve.status).toBe(200);
    const cbUrl = new URL(approve.body.redirectUrl);
    expect(cbUrl.searchParams.get('state')).toBe('st_read');
    const code = cbUrl.searchParams.get('code')!;

    // Nonce replay rejected
    const replayNonce = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonce, decision: 'allow', scope: 'mcp:read' });
    expect(replayNonce.status).toBe(400);

    // Wrong PKCE verifier rejected (and code consumed)
    const verifierWrite = 'verifier_read_write_12345678901234567890123456789';
    const authRes2 = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: s256(verifierRead),
      code_challenge_method: 'S256',
    });
    const nonce2 = new URL(authRes2.headers.location, 'https://eatwithjelly.com').searchParams.get('request')!;
    const approve2 = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonce2, decision: 'allow', scope: 'mcp:read' });
    const badCode = new URL(approve2.body.redirectUrl).searchParams.get('code')!;
    const badToken = await request(app)
      .post('/mcp/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: badCode,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: verifierWrite,
      });
    expect(badToken.status).toBe(400);

    // Valid token exchange (Read-only)
    const tokRead = await request(app)
      .post('/mcp/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: verifierRead,
      });
    expect(tokRead.status).toBe(200);
    expect(tokRead.body.scope).toBe('mcp:read');

    const mcpHeaders = { Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tokRead.body.access_token}` };
    const initRead = await request(app)
      .post('/mcp')
      .set(mcpHeaders)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      });
    expect(initRead.status).toBe(200);
    expect(initRead.body.result.serverInfo.name).toBe('jelly');

    const listRead = await request(app)
      .post('/mcp')
      .set(mcpHeaders)
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    expect(listRead.status).toBe(200);
    expect(listRead.body.result.tools).toHaveLength(11);

    // Call get_overview over HTTP
    const callRead = await request(app)
      .post('/mcp')
      .set(mcpHeaders)
      .send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_overview', arguments: {} } });
    expect(callRead.status).toBe(200);
    const overviewPayload = JSON.parse(callRead.body.result.content[0].text);
    expect(overviewPayload.totals.ranked).toBe(1);

    // Read & Write flow with client_secret_basic
    const regBasic = await request(app).post('/mcp/oauth/register').send({
      client_name: 'Gemini Test',
      redirect_uris: ['https://gemini.google.com/callback'],
      token_endpoint_auth_method: 'client_secret_basic',
    });
    expect(regBasic.status).toBe(201);
    expect(regBasic.body.client_secret).toBeTruthy();

    const authW = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: regBasic.body.client_id,
      redirect_uri: 'https://gemini.google.com/callback',
      code_challenge: s256(verifierWrite),
      code_challenge_method: 'S256',
      scope: 'mcp:read mcp:write',
    });
    const nonceW = new URL(authW.headers.location, 'https://eatwithjelly.com').searchParams.get('request')!;
    const approveW = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonceW, decision: 'allow', scope: 'mcp:read mcp:write' });
    const codeW = new URL(approveW.body.redirectUrl).searchParams.get('code')!;

    const basicHeader = Buffer.from(`${regBasic.body.client_id}:${regBasic.body.client_secret}`).toString('base64');
    const tokWrite = await request(app)
      .post('/mcp/oauth/token')
      .set('Authorization', `Basic ${basicHeader}`)
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code: codeW,
        redirect_uri: 'https://gemini.google.com/callback',
        code_verifier: verifierWrite,
      });
    expect(tokWrite.status).toBe(200);
    expect(tokWrite.body.scope).toBe('mcp:read mcp:write');

    const listWrite = await request(app)
      .post('/mcp')
      .set({ Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tokWrite.body.access_token}` })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(listWrite.status).toBe(200);
    expect(listWrite.body.result.tools).toHaveLength(20);

    // Deny flow
    const authDeny = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: s256(verifierRead),
      code_challenge_method: 'S256',
      state: 'deny_state',
    });
    const nonceDeny = new URL(authDeny.headers.location, 'https://eatwithjelly.com').searchParams.get('request')!;
    const denied = await request(app).post('/mcp/oauth/approve').send({ requestId: nonceDeny, decision: 'deny' });
    expect(denied.status).toBe(200);
    expect(denied.body.redirectUrl).toContain('error=access_denied');
    expect(denied.body.redirectUrl).toContain('state=deny_state');
  });

  it('supports CIMD while blocking SSRF private/loopback IPs and oversized docs', async () => {
    const validDoc = JSON.stringify({
      client_id: 'https://client.example.com/oauth.json',
      client_name: 'Example CIMD Client',
      redirect_uris: ['https://client.example.com/cb'],
      token_endpoint_auth_method: 'none',
    });
    const { app } = buildTestApp({
      cimdLookupFn: async (host) => {
        if (host === 'internal.example.com') return [{ address: '10.0.0.5' }];
        return [{ address: '93.184.216.34' }];
      },
      cimdFetchFn: async (url) => {
        const body = url.includes('huge') ? 'x'.repeat(70 * 1024) : validDoc;
        const buf = Buffer.from(body, 'utf8');
        return {
          ok: true,
          status: 200,
          headers: { get: () => String(buf.byteLength) },
          arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        };
      },
    });

    const verifier = 'cimd_verifier_12345678901234567890123456789012345';
    const ssrf1 = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: 'https://169.254.169.254/latest/meta-data',
      redirect_uri: 'https://client.example.com/cb',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    expect(ssrf1.status).toBe(400);

    const ssrf2 = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: 'https://internal.example.com/oauth.json',
      redirect_uri: 'https://client.example.com/cb',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    expect(ssrf2.status).toBe(400);

    const huge = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: 'https://huge.example.com/oauth.json',
      redirect_uri: 'https://client.example.com/cb',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    expect(huge.status).toBe(400);

    const ok = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: 'https://client.example.com/oauth.json',
      redirect_uri: 'https://client.example.com/cb',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    expect(ok.status).toBe(302);
  });

  it('rotates refresh tokens, detects replay, honors tokensValidAfterMs, and supports /mcp/clients revocation', async () => {
    let validAfter = 1000;
    const { app } = buildTestApp({ validAfterMs: () => validAfter });

    const reg = await request(app).post('/mcp/oauth/register').send({
      client_name: 'Rotating Client',
      redirect_uris: ['http://127.0.0.1:4321/cb'],
      token_endpoint_auth_method: 'none',
    });
    const clientId = reg.body.client_id;
    const verifier = 'rotate_verifier_1234567890123456789012345678901234';

    const auth = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:4321/cb',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    const nonce = new URL(auth.headers.location, 'https://eatwithjelly.com').searchParams.get('request')!;
    const approve = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonce, decision: 'allow', scope: 'mcp:read' });
    const code = new URL(approve.body.redirectUrl).searchParams.get('code')!;

    const tok1 = await request(app).post('/mcp/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: 'http://127.0.0.1:4321/cb',
      code_verifier: verifier,
    });
    expect(tok1.status).toBe(200);

    // Rotate refresh token
    const tok2 = await request(app).post('/mcp/oauth/token').type('form').send({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: tok1.body.refresh_token,
    });
    expect(tok2.status).toBe(200);
    expect(tok2.body.refresh_token).not.toBe(tok1.body.refresh_token);

    // Reuse OLD refresh token -> 400 invalid_grant and revokes entire grant
    const replay = await request(app).post('/mcp/oauth/token').type('form').send({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: tok1.body.refresh_token,
    });
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe('invalid_grant');

    const revokedMcp = await request(app)
      .post('/mcp')
      .set({ Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tok2.body.access_token}` })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(revokedMcp.status).toBe(401);

    // New grant + client management + revocation
    const auth2 = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:4321/cb',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    const nonce2 = new URL(auth2.headers.location, 'https://eatwithjelly.com').searchParams.get('request')!;
    const approve2 = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonce2, decision: 'allow', scope: 'mcp:read mcp:write' });
    const code2 = new URL(approve2.body.redirectUrl).searchParams.get('code')!;
    const tok3 = await request(app).post('/mcp/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: code2,
      redirect_uri: 'http://127.0.0.1:4321/cb',
      code_verifier: verifier,
    });

    const clientsList = await request(app)
      .get('/mcp/clients')
      .set('Authorization', 'Bearer valid_firebase_token');
    expect(clientsList.status).toBe(200);
    expect(clientsList.body.clients).toHaveLength(1);
    expect(clientsList.body.clients[0].canWrite).toBe(true);

    const delClient = await request(app)
      .delete(`/mcp/clients/${clientsList.body.clients[0].id}`)
      .set('Authorization', 'Bearer valid_firebase_token');
    expect(delClient.status).toBe(200);

    const afterClientRevoke = await request(app)
      .post('/mcp')
      .set({ Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tok3.body.access_token}` })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(afterClientRevoke.status).toBe(401);

    // Password / session revocation via tokensValidAfterMs + RFC 7009 revoke
    const auth3 = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:4321/cb',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    const nonce3 = new URL(auth3.headers.location, 'https://eatwithjelly.com').searchParams.get('request')!;
    const approve3 = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonce3, decision: 'allow', scope: 'mcp:read' });
    const code3 = new URL(approve3.body.redirectUrl).searchParams.get('code')!;
    const tok4 = await request(app).post('/mcp/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: code3,
      redirect_uri: 'http://127.0.0.1:4321/cb',
      code_verifier: verifier,
    });
    expect(tok4.status).toBe(200);

    validAfter = 5000;
    const afterPwChange = await request(app)
      .post('/mcp')
      .set({ Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tok4.body.access_token}` })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(afterPwChange.status).toBe(401);

    const refreshAfterPw = await request(app).post('/mcp/oauth/token').type('form').send({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: tok4.body.refresh_token,
    });
    expect(refreshAfterPw.status).toBe(400);
  });

  it('supports RFC 7009 revoke and optional static MCP_TOKEN', async () => {
    const { app } = buildTestApp({
      staticTokenConfig: () => ({ token: 'static_secret_123', uid: 'uid_1', enableWrite: false }),
    });

    const staticOk = await request(app)
      .post('/mcp')
      .set({ Accept: 'application/json, text/event-stream', Authorization: 'Bearer static_secret_123' })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(staticOk.status).toBe(200);
    expect(staticOk.body.result.tools).toHaveLength(11);

    const staticBad = await request(app)
      .post('/mcp')
      .set({ Accept: 'application/json, text/event-stream', Authorization: 'Bearer wrong_secret' })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(staticBad.status).toBe(401);

    const reg = await request(app).post('/mcp/oauth/register').send({
      client_name: 'Revoke Test',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    const verifier = 'revoke_verifier_1234567890123456789012345678901234';
    const auth = await request(app).get('/mcp/oauth/authorize').query({
      response_type: 'code',
      client_id: reg.body.client_id,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
    });
    const nonce = new URL(auth.headers.location, 'https://eatwithjelly.com').searchParams.get('request')!;
    const approve = await request(app)
      .post('/mcp/oauth/approve')
      .set('Authorization', 'Bearer valid_firebase_token')
      .send({ requestId: nonce, decision: 'allow', scope: 'mcp:read' });
    const code = new URL(approve.body.redirectUrl).searchParams.get('code')!;
    const tok = await request(app).post('/mcp/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      client_id: reg.body.client_id,
      code,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_verifier: verifier,
    });

    const rev = await request(app)
      .post('/mcp/oauth/revoke')
      .type('form')
      .send({ client_id: reg.body.client_id, token: tok.body.access_token });
    expect(rev.status).toBe(200);

    const postRev = await request(app)
      .post('/mcp')
      .set({ Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tok.body.access_token}` })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(postRev.status).toBe(401);
  });
});

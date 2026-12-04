import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  AUTH_CODE_TTL_MS,
  NONCE_TTL_MS,
  fetchClientMetadataDocument,
  isCimdClientId,
  isValidRedirectUri,
  randomToken,
  sha256Hex,
  timingSafeEqualStr,
  verifyPkceS256,
  type CimdFetch,
  type DnsLookupFn,
  type OAuthClientRecord,
  type OAuthStore,
  type TokenAuthMethod,
} from './oauthStore';

export interface FirebaseAuthUser {
  uid: string;
  email?: string;
  name?: string;
  tokensValidAfterMs: number;
}

export type VerifyFirebaseTokenFn = (idToken: string) => Promise<FirebaseAuthUser>;

export interface RateLimiter {
  check(key: string): boolean;
  recordFailure(key: string): void;
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  skipSuccessfulRequests?: boolean;
}): RateLimiter {
  const hits = new Map<string, number[]>();
  const prune = (key: string, now: number): number[] => {
    const cutoff = now - options.windowMs;
    const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length === 0) hits.delete(key);
    else hits.set(key, recent);
    return recent;
  };
  return {
    check(key) {
      const now = Date.now();
      const recent = prune(key, now);
      if (recent.length >= options.max) return false;
      if (!options.skipSuccessfulRequests) {
        recent.push(now);
        hits.set(key, recent);
      }
      return true;
    },
    recordFailure(key) {
      if (!options.skipSuccessfulRequests) return;
      const now = Date.now();
      const recent = prune(key, now);
      recent.push(now);
      hits.set(key, recent);
    },
  };
}

export function clientIpOf(req: Request): string {
  const fwd = req.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function resolvePublicOrigin(req: Request): string {
  const override = process.env.PUBLIC_URL?.trim();
  if (override) return override.replace(/\/+$/, '');

  const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (!rawHost) return 'https://eatwithjelly.com';

  const hostnameOnly = rawHost.split(':')[0].toLowerCase();
  const isLocal = hostnameOnly === 'localhost' || hostnameOnly === '127.0.0.1';
  const rawProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const proto = isLocal ? (rawProto === 'https' ? 'https' : 'http') : 'https';
  return `${proto}://${rawHost}`;
}

export function setNoStoreSecurityHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Frame-Options', 'DENY');
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function sendErrorHtml(res: Response, status: number, title: string, message: string): void {
  setNoStoreSecurityHeaders(res);
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
  );
  res.status(status).type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} — jelly</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #09090b; color: #f4f4f5; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #18181b; border: 1px solid #27272a; border-radius: 20px; padding: 24px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #a1a1aa; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`);
}

function normalizeRequestedScopes(rawScope: unknown): string {
  if (typeof rawScope !== 'string' || !rawScope.trim()) return 'mcp:read';
  const parts = rawScope.split(/\s+/).filter((s) => s === 'mcp:read' || s === 'mcp:write');
  if (parts.length === 0) return 'mcp:read';
  const set = new Set<string>(['mcp:read', ...parts]);
  return ['mcp:read', ...(set.has('mcp:write') ? ['mcp:write'] : [])].join(' ');
}

function parseClientCredentials(req: Request): {
  clientId?: string;
  clientSecret?: string;
  methodUsed?: TokenAuthMethod;
} {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('basic ')) {
    const b64 = authHeader.slice(6).trim();
    const decoded = Buffer.from(b64, 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep <= 0) return {};
    return {
      clientId: decodeURIComponent(decoded.slice(0, sep)),
      clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
      methodUsed: 'client_secret_basic',
    };
  }
  const clientId = typeof body.client_id === 'string' ? body.client_id : undefined;
  const clientSecret = typeof body.client_secret === 'string' ? body.client_secret : undefined;
  return {
    clientId,
    clientSecret,
    methodUsed: clientSecret !== undefined ? 'client_secret_post' : 'none',
  };
}

export interface OAuthHandlersDeps {
  store: OAuthStore;
  verifyFirebaseToken: VerifyFirebaseTokenFn;
  getTokensValidAfterMs: (uid: string) => Promise<number>;
  cimdFetchFn?: CimdFetch;
  cimdLookupFn?: DnsLookupFn;
}

export function createOAuthHandlers(deps: OAuthHandlersDeps) {
  const registerLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
  const approveFailureLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    skipSuccessfulRequests: true,
  });
  const tokenFailureLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    skipSuccessfulRequests: true,
  });

  async function resolveClient(clientId: string): Promise<OAuthClientRecord | null> {
    if (isCimdClientId(clientId)) {
      return fetchClientMetadataDocument(clientId, {
        fetchFn: deps.cimdFetchFn,
        lookupFn: deps.cimdLookupFn,
      });
    }
    return deps.store.getClient(clientId);
  }

  function verifyClientSecret(client: OAuthClientRecord, suppliedSecret?: string): boolean {
    if (client.tokenEndpointAuthMethod === 'none') {
      return true;
    }
    if (!suppliedSecret || !client.clientSecretHash) return false;
    return timingSafeEqualStr(sha256Hex(suppliedSecret), client.clientSecretHash);
  }

  return {
    async register(req: Request, res: Response) {
      setNoStoreSecurityHeaders(res);
      if (!registerLimiter.check(clientIpOf(req))) {
        res.status(429).json({ error: 'too_many_requests', error_description: 'Rate limit exceeded.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : null) as Record<string, unknown> | null;
      if (!body) {
        res.status(400).json({ error: 'invalid_client_metadata', error_description: 'JSON body required.' });
        return;
      }

      const rawRedirects = body.redirect_uris;
      if (!Array.isArray(rawRedirects) || rawRedirects.length === 0 || rawRedirects.length > 20) {
        res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: 'redirect_uris must be a non-empty array of valid HTTPS or localhost URLs.',
        });
        return;
      }
      const redirectUris = rawRedirects.filter((u): u is string => typeof u === 'string' && isValidRedirectUri(u));
      if (redirectUris.length !== rawRedirects.length) {
        res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: 'All redirect_uris must be HTTPS or http://localhost/127.0.0.1 URLs without fragments.',
        });
        return;
      }

      const rawMethod = body.token_endpoint_auth_method;
      let tokenEndpointAuthMethod: TokenAuthMethod = 'client_secret_basic';
      if (rawMethod !== undefined) {
        if (rawMethod !== 'none' && rawMethod !== 'client_secret_post' && rawMethod !== 'client_secret_basic') {
          res.status(400).json({
            error: 'invalid_client_metadata',
            error_description: 'Unsupported token_endpoint_auth_method.',
          });
          return;
        }
        tokenEndpointAuthMethod = rawMethod;
      }

      const rawName = typeof body.client_name === 'string' && body.client_name.trim() ? body.client_name.trim() : '';
      const fallbackHost = (() => {
        try {
          return new URL(redirectUris[0]).hostname;
        } catch {
          return 'MCP Client';
        }
      })();
      const clientName = (rawName || fallbackHost).slice(0, 120);
      const clientId = `jly_cli_${randomUUID()}`;
      const now = Date.now();

      let clientSecret: string | undefined;
      let clientSecretHash: string | undefined;
      if (tokenEndpointAuthMethod !== 'none') {
        clientSecret = `jly_sec_${randomToken(32)}`;
        clientSecretHash = sha256Hex(clientSecret);
      }

      const record: OAuthClientRecord = {
        clientId,
        clientName,
        redirectUris,
        tokenEndpointAuthMethod,
        ...(clientSecretHash ? { clientSecretHash } : {}),
        createdAt: now,
      };
      await deps.store.saveClient(record);

      res.status(201).json({
        client_id: clientId,
        ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
        client_id_issued_at: Math.floor(now / 1000),
        client_name: clientName,
        redirect_uris: redirectUris,
        token_endpoint_auth_method: tokenEndpointAuthMethod,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      });
    },

    async authorize(req: Request, res: Response) {
      const origin = resolvePublicOrigin(req);
      const q = req.query as Record<string, unknown>;
      const responseType = typeof q.response_type === 'string' ? q.response_type : '';
      const clientId = typeof q.client_id === 'string' ? q.client_id : '';
      const redirectUri = typeof q.redirect_uri === 'string' ? q.redirect_uri : '';
      const state = typeof q.state === 'string' ? q.state : undefined;
      const codeChallenge = typeof q.code_challenge === 'string' ? q.code_challenge : '';
      const codeChallengeMethod = typeof q.code_challenge_method === 'string' ? q.code_challenge_method : '';
      const resource = typeof q.resource === 'string' && q.resource ? q.resource.replace(/\/+$/, '') : undefined;

      if (!clientId || !redirectUri || !isValidRedirectUri(redirectUri)) {
        sendErrorHtml(res, 400, 'Invalid authorization request', 'Missing or invalid client_id or redirect_uri.');
        return;
      }

      let client: OAuthClientRecord | null = null;
      try {
        client = await resolveClient(clientId);
      } catch (err) {
        sendErrorHtml(res, 400, 'Invalid client', err instanceof Error ? err.message : 'Unable to load client.');
        return;
      }
      if (!client || !client.redirectUris.includes(redirectUri)) {
        sendErrorHtml(res, 400, 'Unknown client or redirect', 'The client_id or redirect_uri is not registered.');
        return;
      }

      if (responseType !== 'code') {
        sendErrorHtml(res, 400, 'Unsupported response type', 'Only response_type=code is supported.');
        return;
      }
      if (!codeChallenge || codeChallengeMethod !== 'S256') {
        sendErrorHtml(res, 400, 'PKCE required', 'code_challenge with code_challenge_method=S256 is required.');
        return;
      }
      const expectedResource = `${origin}/mcp`;
      if (resource && resource !== expectedResource) {
        sendErrorHtml(res, 400, 'Invalid resource', `Expected resource "${expectedResource}".`);
        return;
      }

      const nonce = randomToken(24);
      const now = Date.now();
      await deps.store.saveNonce({
        nonce,
        clientId: client.clientId,
        clientName: client.clientName,
        redirectUri,
        ...(state ? { state } : {}),
        codeChallenge,
        codeChallengeMethod: 'S256',
        requestedScope: normalizeRequestedScopes(q.scope),
        ...(resource ? { resource } : {}),
        createdAt: now,
        expiresAt: now + NONCE_TTL_MS,
      });

      setNoStoreSecurityHeaders(res);
      res.redirect(302, `${origin}/oauth/consent?request=${encodeURIComponent(nonce)}`);
    },

    async getAuthRequest(req: Request, res: Response) {
      setNoStoreSecurityHeaders(res);
      const id = typeof req.query.id === 'string' ? req.query.id : '';
      if (!id) {
        res.status(400).json({ error: 'Missing request id' });
        return;
      }
      const record = await deps.store.getNonce(id);
      if (!record) {
        res.status(404).json({ error: 'Authorization request expired or not found' });
        return;
      }
      let redirectHost = record.redirectUri;
      try {
        redirectHost = new URL(record.redirectUri).host;
      } catch {
        // Keep raw if unparseable
      }
      res.json({
        clientName: record.clientName,
        clientId: record.clientId,
        redirectHost,
        requestedScopes: record.requestedScope.split(/\s+/),
        expiresAt: record.expiresAt,
      });
    },

    async approve(req: Request, res: Response) {
      setNoStoreSecurityHeaders(res);
      const ip = clientIpOf(req);
      if (!approveFailureLimiter.check(ip)) {
        res.status(429).json({ error: 'Too many failed authorization attempts. Please try again later.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const requestId = typeof body.requestId === 'string' ? body.requestId : '';
      const decision = body.decision === 'allow' || body.decision === 'deny' ? body.decision : '';
      if (!requestId || !decision) {
        res.status(400).json({ error: 'Missing requestId or decision' });
        return;
      }

      if (decision === 'deny') {
        const nonceRecord = await deps.store.consumeNonce(requestId);
        if (!nonceRecord) {
          res.status(400).json({ error: 'Authorization request expired or already used' });
          return;
        }
        const redirect = new URL(nonceRecord.redirectUri);
        redirect.searchParams.set('error', 'access_denied');
        redirect.searchParams.set('error_description', 'User denied access');
        if (nonceRecord.state) redirect.searchParams.set('state', nonceRecord.state);
        res.json({ redirectUrl: redirect.toString() });
        return;
      }

      const authHeader = req.get('authorization') || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        approveFailureLimiter.recordFailure(ip);
        res.status(401).json({ error: 'Sign in with Google to authorize access.' });
        return;
      }

      let user: FirebaseAuthUser;
      try {
        user = await deps.verifyFirebaseToken(idToken);
      } catch {
        approveFailureLimiter.recordFailure(ip);
        res.status(401).json({ error: 'Your sign-in session expired. Please sign in again.' });
        return;
      }

      const nonceRecord = await deps.store.consumeNonce(requestId);
      if (!nonceRecord) {
        res.status(400).json({ error: 'Authorization request expired or already used' });
        return;
      }

      const approvedScope =
        body.scope === 'mcp:read mcp:write' || body.allowWrite === true ? 'mcp:read mcp:write' : 'mcp:read';
      const rawCode = randomToken(32);
      const now = Date.now();
      await deps.store.saveAuthCode({
        codeHash: sha256Hex(rawCode),
        uid: user.uid,
        ...(user.email ? { email: user.email } : {}),
        ...(user.name ? { displayName: user.name } : {}),
        clientId: nonceRecord.clientId,
        clientName: nonceRecord.clientName,
        redirectUri: nonceRecord.redirectUri,
        codeChallenge: nonceRecord.codeChallenge,
        codeChallengeMethod: 'S256',
        scope: approvedScope,
        ...(nonceRecord.resource ? { resource: nonceRecord.resource } : {}),
        tokensValidAfterMs: user.tokensValidAfterMs,
        createdAt: now,
        expiresAt: now + AUTH_CODE_TTL_MS,
      });

      const redirect = new URL(nonceRecord.redirectUri);
      redirect.searchParams.set('code', rawCode);
      if (nonceRecord.state) redirect.searchParams.set('state', nonceRecord.state);
      res.json({ redirectUrl: redirect.toString() });
    },

    async token(req: Request, res: Response) {
      setNoStoreSecurityHeaders(res);
      const ip = clientIpOf(req);
      if (!tokenFailureLimiter.check(ip)) {
        res.status(429).json({ error: 'invalid_request', error_description: 'Too many failed token attempts.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const grantType = typeof body.grant_type === 'string' ? body.grant_type : '';
      const creds = parseClientCredentials(req);
      const clientId = creds.clientId || (typeof body.client_id === 'string' ? body.client_id : '');

      if (!clientId) {
        tokenFailureLimiter.recordFailure(ip);
        res.status(400).json({ error: 'invalid_client', error_description: 'Missing client_id.' });
        return;
      }

      let client: OAuthClientRecord | null = null;
      try {
        client = await resolveClient(clientId);
      } catch {
        client = null;
      }
      if (!client || !verifyClientSecret(client, creds.clientSecret)) {
        tokenFailureLimiter.recordFailure(ip);
        res.status(401).json({ error: 'invalid_client', error_description: 'Invalid client credentials.' });
        return;
      }

      const origin = resolvePublicOrigin(req);
      const resource = typeof body.resource === 'string' && body.resource ? body.resource.replace(/\/+$/, '') : undefined;
      if (resource && resource !== `${origin}/mcp`) {
        tokenFailureLimiter.recordFailure(ip);
        res.status(400).json({ error: 'invalid_target', error_description: 'Invalid resource.' });
        return;
      }

      if (grantType === 'authorization_code') {
        const code = typeof body.code === 'string' ? body.code : '';
        const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri : '';
        const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
        if (!code || !redirectUri || !codeVerifier) {
          tokenFailureLimiter.recordFailure(ip);
          res.status(400).json({
            error: 'invalid_request',
            error_description: 'code, redirect_uri, and code_verifier are required.',
          });
          return;
        }

        const record = await deps.store.consumeAuthCode(code);
        if (
          !record ||
          record.clientId !== client.clientId ||
          record.redirectUri !== redirectUri ||
          (record.resource && resource && record.resource !== resource) ||
          !verifyPkceS256(codeVerifier, record.codeChallenge)
        ) {
          tokenFailureLimiter.recordFailure(ip);
          res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired authorization code.' });
          return;
        }

        const issued = await deps.store.issueGrantAndTokens({
          uid: record.uid,
          email: record.email,
          displayName: record.displayName,
          clientId: record.clientId,
          clientName: record.clientName,
          scope: record.scope,
          tokensValidAfterMs: record.tokensValidAfterMs,
        });

        res.json({
          access_token: issued.accessToken,
          token_type: 'Bearer',
          expires_in: issued.expiresIn,
          refresh_token: issued.refreshToken,
          scope: issued.grant.scope,
        });
        return;
      }

      if (grantType === 'refresh_token') {
        const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : '';
        const requestedScope = typeof body.scope === 'string' ? body.scope : undefined;
        if (!refreshToken) {
          tokenFailureLimiter.recordFailure(ip);
          res.status(400).json({ error: 'invalid_request', error_description: 'refresh_token is required.' });
          return;
        }

        const rotated = await deps.store.rotateRefreshToken(
          refreshToken,
          client.clientId,
          requestedScope,
          deps.getTokensValidAfterMs
        );
        if (rotated.status !== 'ok') {
          tokenFailureLimiter.recordFailure(ip);
          res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token is invalid or revoked.' });
          return;
        }

        res.json({
          access_token: rotated.accessToken,
          token_type: 'Bearer',
          expires_in: rotated.expiresIn,
          refresh_token: rotated.refreshToken,
          scope: rotated.grant.scope,
        });
        return;
      }

      tokenFailureLimiter.recordFailure(ip);
      res.status(400).json({ error: 'unsupported_grant_type' });
    },

    async revoke(req: Request, res: Response) {
      setNoStoreSecurityHeaders(res);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const creds = parseClientCredentials(req);
      const clientId = creds.clientId || (typeof body.client_id === 'string' ? body.client_id : '');
      if (clientId) {
        const client = await resolveClient(clientId).catch(() => null);
        if (client && client.tokenEndpointAuthMethod !== 'none' && !verifyClientSecret(client, creds.clientSecret)) {
          res.status(401).json({ error: 'invalid_client' });
          return;
        }
      }
      const token = typeof body.token === 'string' ? body.token : '';
      if (token) {
        await deps.store.revokeToken(token);
      }
      res.status(200).json({});
    },

    async listClients(req: Request, res: Response) {
      setNoStoreSecurityHeaders(res);
      const authHeader = req.get('authorization') || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        res.status(401).json({ error: 'Missing Authorization token' });
        return;
      }
      let user: FirebaseAuthUser;
      try {
        user = await deps.verifyFirebaseToken(idToken);
      } catch {
        res.status(401).json({ error: 'Invalid or expired Authorization token' });
        return;
      }

      const grants = await deps.store.listUserGrants(user.uid);
      res.json({
        clients: grants.map((g) => ({
          id: g.id,
          clientId: g.clientId,
          clientName: g.clientName,
          scope: g.scope,
          canWrite: g.scope.split(/\s+/).includes('mcp:write'),
          createdAt: g.createdAt,
          lastUsedAt: g.lastUsedAt,
        })),
      });
    },

    async deleteClient(req: Request, res: Response) {
      setNoStoreSecurityHeaders(res);
      const authHeader = req.get('authorization') || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        res.status(401).json({ error: 'Missing Authorization token' });
        return;
      }
      let user: FirebaseAuthUser;
      try {
        user = await deps.verifyFirebaseToken(idToken);
      } catch {
        res.status(401).json({ error: 'Invalid or expired Authorization token' });
        return;
      }

      const grantId = String(req.params.id || '');
      if (!grantId) {
        res.status(400).json({ error: 'Missing client grant ID' });
        return;
      }
      const revoked = await deps.store.revokeGrant(user.uid, grantId);
      if (!revoked) {
        res.status(404).json({ error: 'Connected app not found' });
        return;
      }
      res.json({ ok: true });
    },
  };
}

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { Firestore } from 'firebase-admin/firestore';

export type TokenAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';

export interface OAuthClientRecord {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: TokenAuthMethod;
  clientSecretHash?: string;
  isCimd?: boolean;
  createdAt: number;
}

export interface OAuthNonceRecord {
  nonce: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  requestedScope: string;
  resource?: string;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
}

export interface OAuthCodeRecord {
  codeHash: string;
  uid: string;
  email?: string;
  displayName?: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  resource?: string;
  tokensValidAfterMs: number;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
}

export interface OAuthGrantRecord {
  id: string;
  uid: string;
  email?: string;
  displayName?: string;
  clientId: string;
  clientName: string;
  scope: string;
  tokensValidAfterMs: number;
  createdAt: number;
  lastUsedAt: number;
  revokedAt?: number;
}

export interface OAuthAccessTokenRecord {
  tokenHash: string;
  grantId: string;
  uid: string;
  email?: string;
  displayName?: string;
  clientId: string;
  clientName: string;
  scope: string;
  tokensValidAfterMs: number;
  createdAt: number;
  expiresAt: number;
}

export interface OAuthRefreshTokenRecord {
  tokenHash: string;
  grantId: string;
  uid: string;
  email?: string;
  displayName?: string;
  clientId: string;
  clientName: string;
  scope: string;
  tokensValidAfterMs: number;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
}

export type RotateRefreshResult =
  | {
      status: 'ok';
      grant: OAuthGrantRecord;
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
    }
  | { status: 'invalid' | 'reused' | 'revoked' };

export interface OAuthStore {
  getClient(clientId: string): Promise<OAuthClientRecord | null>;
  saveClient(client: OAuthClientRecord): Promise<void>;
  saveNonce(nonce: OAuthNonceRecord): Promise<void>;
  getNonce(nonce: string): Promise<OAuthNonceRecord | null>;
  consumeNonce(nonce: string, now?: number): Promise<OAuthNonceRecord | null>;
  saveAuthCode(record: OAuthCodeRecord): Promise<void>;
  consumeAuthCode(rawCode: string, now?: number): Promise<OAuthCodeRecord | null>;
  issueGrantAndTokens(input: {
    uid: string;
    email?: string;
    displayName?: string;
    clientId: string;
    clientName: string;
    scope: string;
    tokensValidAfterMs: number;
    now?: number;
  }): Promise<{
    grant: OAuthGrantRecord;
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  }>;
  validateAccessToken(
    rawToken: string,
    getTokensValidAfterMs?: (uid: string) => Promise<number>,
    now?: number
  ): Promise<OAuthAccessTokenRecord | null>;
  rotateRefreshToken(
    rawToken: string,
    expectedClientId: string,
    requestedScope?: string,
    getTokensValidAfterMs?: (uid: string) => Promise<number>,
    now?: number
  ): Promise<RotateRefreshResult>;
  revokeToken(rawToken: string): Promise<void>;
  listUserGrants(uid: string): Promise<OAuthGrantRecord[]>;
  revokeGrant(uid: string, grantId: string, now?: number): Promise<boolean>;
  touchGrantLastUsed(grantId: string, now?: number): Promise<void>;
}

export const ACCESS_TOKEN_TTL_SEC = 3600;
export const REFRESH_TOKEN_TTL_MS = 90 * 24 * 3600 * 1000;
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
export const NONCE_TTL_MS = 15 * 60 * 1000;
const CIMD_MAX_BYTES = 64 * 1024;

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  return timingSafeEqualStr(sha256Base64Url(verifier), challenge);
}

export function isValidRedirectUri(raw: string): boolean {
  if (typeof raw !== 'string' || !raw || raw.length > 1000) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.hash) return false;
  if (parsed.protocol === 'https:') {
    return Boolean(parsed.hostname);
  }
  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  }
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(normalized.slice(7));
  }
  const kind = net.isIP(normalized);
  if (kind === 4) {
    const parts = normalized.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true;
    return false;
  }
  if (kind === 6) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(normalized) || normalized.startsWith('fe80:')) return true; // link-local
    return false;
  }
  return false;
}

export function isBlockedCimdHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (net.isIP(h) && isPrivateOrReservedIp(h)) return true;
  return false;
}

export function isCimdClientId(clientId: string): boolean {
  try {
    const u = new URL(clientId);
    return u.protocol === 'https:' && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export type CimdFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; redirect: 'error'; signal: AbortSignal }
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string }>>;

export async function fetchClientMetadataDocument(
  clientIdUrl: string,
  deps: { fetchFn?: CimdFetch; lookupFn?: DnsLookupFn } = {}
): Promise<OAuthClientRecord> {
  let parsed: URL;
  try {
    parsed = new URL(clientIdUrl);
  } catch {
    throw new Error('Invalid CIMD client_id URL');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) {
    throw new Error('CIMD client_id must be a clean https URL');
  }
  if (isBlockedCimdHostname(parsed.hostname)) {
    throw new Error('CIMD host is not allowed');
  }

  const lookupFn: DnsLookupFn =
    deps.lookupFn ?? ((hostname) => dns.lookup(hostname, { all: true }));
  if (!net.isIP(parsed.hostname)) {
    const addrs = await lookupFn(parsed.hostname);
    if (!addrs.length || addrs.some((a) => isPrivateOrReservedIp(a.address))) {
      throw new Error('CIMD host resolves to a blocked IP address');
    }
  }

  const fetchFn: CimdFetch = deps.fetchFn ?? (fetch as unknown as CimdFetch);
  const res = await fetchFn(parsed.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch CIMD document (HTTP ${res.status})`);
  }
  const contentLength = Number(res.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > CIMD_MAX_BYTES) {
    throw new Error('CIMD metadata document exceeds 64 KB limit');
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > CIMD_MAX_BYTES) {
    throw new Error('CIMD metadata document exceeds 64 KB limit');
  }

  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('CIMD metadata document is not valid JSON');
  }

  if (doc.client_id !== clientIdUrl) {
    throw new Error('CIMD client_id field must exactly match URL');
  }
  const redirectUris = Array.isArray(doc.redirect_uris)
    ? doc.redirect_uris.filter((u): u is string => typeof u === 'string' && isValidRedirectUri(u))
    : [];
  if (redirectUris.length === 0) {
    throw new Error('CIMD document must include at least one valid redirect_uri');
  }

  const method = doc.token_endpoint_auth_method;
  if (method !== undefined && method !== 'none') {
    throw new Error('CIMD clients must use token_endpoint_auth_method "none"');
  }

  const clientName =
    typeof doc.client_name === 'string' && doc.client_name.trim()
      ? doc.client_name.trim().slice(0, 120)
      : parsed.hostname;

  return {
    clientId: clientIdUrl,
    clientName,
    redirectUris,
    tokenEndpointAuthMethod: 'none',
    isCimd: true,
    createdAt: Date.now(),
  };
}

function resolveNarrowedScope(grantScope: string, requestedScope?: string): string | null {
  if (!requestedScope?.trim()) return grantScope;
  const granted = new Set(grantScope.split(/\s+/).filter(Boolean));
  const wanted = requestedScope.split(/\s+/).filter(Boolean);
  if (wanted.length === 0 || wanted.some((s) => !granted.has(s))) return null;
  return Array.from(new Set(wanted)).join(' ');
}

function buildTokenSet(input: {
  grantId: string;
  uid: string;
  email?: string;
  displayName?: string;
  clientId: string;
  clientName: string;
  scope: string;
  tokensValidAfterMs: number;
  now: number;
}) {
  const accessToken = `jly_at_${randomToken(32)}`;
  const refreshToken = `jly_rt_${randomToken(32)}`;
  const accessRecord: OAuthAccessTokenRecord = {
    tokenHash: sha256Hex(accessToken),
    grantId: input.grantId,
    uid: input.uid,
    ...(input.email ? { email: input.email } : {}),
    ...(input.displayName ? { displayName: input.displayName } : {}),
    clientId: input.clientId,
    clientName: input.clientName,
    scope: input.scope,
    tokensValidAfterMs: input.tokensValidAfterMs,
    createdAt: input.now,
    expiresAt: input.now + ACCESS_TOKEN_TTL_SEC * 1000,
  };
  const refreshRecord: OAuthRefreshTokenRecord = {
    tokenHash: sha256Hex(refreshToken),
    grantId: input.grantId,
    uid: input.uid,
    ...(input.email ? { email: input.email } : {}),
    ...(input.displayName ? { displayName: input.displayName } : {}),
    clientId: input.clientId,
    clientName: input.clientName,
    scope: input.scope,
    tokensValidAfterMs: input.tokensValidAfterMs,
    createdAt: input.now,
    expiresAt: input.now + REFRESH_TOKEN_TTL_MS,
  };
  return { accessToken, refreshToken, accessRecord, refreshRecord };
}

function cleanRecord<T extends object>(obj: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

export function createFirestoreOAuthStore(db: Firestore): OAuthStore {
  const clientsCol = db.collection('mcpOAuthClients');
  const noncesCol = db.collection('mcpOAuthNonces');
  const codesCol = db.collection('mcpOAuthCodes');
  const grantsCol = db.collection('mcpOAuthGrants');
  const accessCol = db.collection('mcpOAuthAccessTokens');
  const refreshCol = db.collection('mcpOAuthRefreshTokens');

  async function deleteGrantTokens(grantId: string) {
    const [aSnap, rSnap] = await Promise.all([
      accessCol.where('grantId', '==', grantId).get(),
      refreshCol.where('grantId', '==', grantId).get(),
    ]);
    const docs = [...aSnap.docs, ...rSnap.docs];
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
      await batch.commit();
    }
  }

  return {
    async getClient(clientId) {
      const snap = await clientsCol.doc(encodeURIComponent(clientId)).get();
      return snap.exists ? (snap.data() as OAuthClientRecord) : null;
    },

    async saveClient(client) {
      await clientsCol.doc(encodeURIComponent(client.clientId)).set(cleanRecord(client));
    },

    async saveNonce(nonce) {
      await noncesCol.doc(nonce.nonce).set(cleanRecord(nonce));
    },

    async getNonce(nonce) {
      const snap = await noncesCol.doc(nonce).get();
      if (!snap.exists) return null;
      const data = snap.data() as OAuthNonceRecord;
      if (data.usedAt || data.expiresAt <= Date.now()) return null;
      return data;
    },

    async consumeNonce(nonce, now = Date.now()) {
      const ref = noncesCol.doc(nonce);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const data = snap.data() as OAuthNonceRecord;
        if (data.usedAt || data.expiresAt <= now) return null;
        tx.update(ref, { usedAt: now });
        return { ...data, usedAt: now };
      });
    },

    async saveAuthCode(record) {
      await codesCol.doc(record.codeHash).set(cleanRecord(record));
    },

    async consumeAuthCode(rawCode, now = Date.now()) {
      const ref = codesCol.doc(sha256Hex(rawCode));
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const data = snap.data() as OAuthCodeRecord;
        if (data.usedAt || data.expiresAt <= now) return null;
        tx.update(ref, { usedAt: now });
        return { ...data, usedAt: now };
      });
    },

    async issueGrantAndTokens(input) {
      const now = input.now ?? Date.now();
      const grant: OAuthGrantRecord = {
        id: randomUUID(),
        uid: input.uid,
        ...(input.email ? { email: input.email } : {}),
        ...(input.displayName ? { displayName: input.displayName } : {}),
        clientId: input.clientId,
        clientName: input.clientName,
        scope: input.scope,
        tokensValidAfterMs: input.tokensValidAfterMs,
        createdAt: now,
        lastUsedAt: now,
      };
      const { accessToken, refreshToken, accessRecord, refreshRecord } = buildTokenSet({
        grantId: grant.id,
        ...input,
        now,
      });
      const batch = db.batch();
      batch.set(grantsCol.doc(grant.id), cleanRecord(grant));
      batch.set(accessCol.doc(accessRecord.tokenHash), cleanRecord(accessRecord));
      batch.set(refreshCol.doc(refreshRecord.tokenHash), cleanRecord(refreshRecord));
      await batch.commit();
      return { grant, accessToken, refreshToken, expiresIn: ACCESS_TOKEN_TTL_SEC };
    },

    async validateAccessToken(rawToken, getTokensValidAfterMs, now = Date.now()) {
      const hash = sha256Hex(rawToken);
      const snap = await accessCol.doc(hash).get();
      if (!snap.exists) return null;
      const token = snap.data() as OAuthAccessTokenRecord;
      if (token.expiresAt <= now) return null;

      const grantSnap = await grantsCol.doc(token.grantId).get();
      if (!grantSnap.exists) return null;
      const grant = grantSnap.data() as OAuthGrantRecord;
      if (grant.revokedAt) return null;

      if (getTokensValidAfterMs) {
        const validAfter = await getTokensValidAfterMs(token.uid);
        if (validAfter > token.tokensValidAfterMs) {
          await grantsCol.doc(grant.id).update({ revokedAt: now });
          await deleteGrantTokens(grant.id);
          return null;
        }
      }
      return token;
    },

    async rotateRefreshToken(rawToken, expectedClientId, requestedScope, getTokensValidAfterMs, now = Date.now()) {
      const hash = sha256Hex(rawToken);
      const ref = refreshCol.doc(hash);
      const preCheck = await ref.get();
      if (!preCheck.exists) return { status: 'invalid' };
      const preData = preCheck.data() as OAuthRefreshTokenRecord;
      if (preData.clientId !== expectedClientId || preData.expiresAt <= now) {
        return { status: 'invalid' };
      }

      if (getTokensValidAfterMs) {
        const validAfter = await getTokensValidAfterMs(preData.uid);
        if (validAfter > preData.tokensValidAfterMs) {
          await grantsCol.doc(preData.grantId).set({ revokedAt: now }, { merge: true });
          await deleteGrantTokens(preData.grantId);
          return { status: 'revoked' };
        }
      }

      const grantRef = grantsCol.doc(preData.grantId);
      const outcome = await db.runTransaction(async (tx) => {
        const [rtSnap, grantSnap] = await Promise.all([tx.get(ref), tx.get(grantRef)]);
        if (!rtSnap.exists || !grantSnap.exists) return { status: 'invalid' as const };
        const rt = rtSnap.data() as OAuthRefreshTokenRecord;
        const grant = grantSnap.data() as OAuthGrantRecord;

        if (grant.revokedAt) return { status: 'revoked' as const };
        if (rt.usedAt) {
          tx.update(grantRef, { revokedAt: now });
          return { status: 'reused' as const, grantId: grant.id };
        }
        if (rt.expiresAt <= now) return { status: 'invalid' as const };

        const scope = resolveNarrowedScope(grant.scope, requestedScope);
        if (!scope) return { status: 'invalid' as const };

        const next = buildTokenSet({
          grantId: grant.id,
          uid: grant.uid,
          email: grant.email,
          displayName: grant.displayName,
          clientId: grant.clientId,
          clientName: grant.clientName,
          scope,
          tokensValidAfterMs: rt.tokensValidAfterMs,
          now,
        });
        tx.update(ref, { usedAt: now });
        tx.update(grantRef, { lastUsedAt: now });
        tx.set(accessCol.doc(next.accessRecord.tokenHash), cleanRecord(next.accessRecord));
        tx.set(refreshCol.doc(next.refreshRecord.tokenHash), cleanRecord(next.refreshRecord));
        return {
          status: 'ok' as const,
          grant: { ...grant, lastUsedAt: now },
          accessToken: next.accessToken,
          refreshToken: next.refreshToken,
          expiresIn: ACCESS_TOKEN_TTL_SEC,
        };
      });

      if (outcome.status === 'reused') {
        await deleteGrantTokens(outcome.grantId);
        return { status: 'reused' };
      }
      return outcome;
    },

    async revokeToken(rawToken) {
      const hash = sha256Hex(rawToken);
      const [aSnap, rSnap] = await Promise.all([accessCol.doc(hash).get(), refreshCol.doc(hash).get()]);
      if (aSnap.exists) {
        await accessCol.doc(hash).delete();
      }
      if (rSnap.exists) {
        const grantId = (rSnap.data() as OAuthRefreshTokenRecord).grantId;
        await grantsCol.doc(grantId).set({ revokedAt: Date.now() }, { merge: true });
        await deleteGrantTokens(grantId);
      }
    },

    async listUserGrants(uid) {
      const snap = await grantsCol.where('uid', '==', uid).get();
      return snap.docs
        .map((d) => d.data() as OAuthGrantRecord)
        .filter((g) => !g.revokedAt)
        .sort((a, b) => b.createdAt - a.createdAt);
    },

    async revokeGrant(uid, grantId, now = Date.now()) {
      const ref = grantsCol.doc(grantId);
      const snap = await ref.get();
      if (!snap.exists) return false;
      const grant = snap.data() as OAuthGrantRecord;
      if (grant.uid !== uid) return false;
      if (!grant.revokedAt) {
        await ref.update({ revokedAt: now });
      }
      await deleteGrantTokens(grantId);
      return true;
    },

    async touchGrantLastUsed(grantId, now = Date.now()) {
      const ref = grantsCol.doc(grantId);
      const snap = await ref.get();
      if (!snap.exists) return;
      const prev = snap.get('lastUsedAt');
      if (typeof prev === 'number' && now - prev < 60_000) return;
      await ref.update({ lastUsedAt: now });
    },
  };
}

export function createMemoryOAuthStore(): OAuthStore {
  const clients = new Map<string, OAuthClientRecord>();
  const nonces = new Map<string, OAuthNonceRecord>();
  const codes = new Map<string, OAuthCodeRecord>();
  const grants = new Map<string, OAuthGrantRecord>();
  const accessTokens = new Map<string, OAuthAccessTokenRecord>();
  const refreshTokens = new Map<string, OAuthRefreshTokenRecord>();

  function deleteGrantTokens(grantId: string) {
    for (const [k, v] of accessTokens) if (v.grantId === grantId) accessTokens.delete(k);
    for (const [k, v] of refreshTokens) if (v.grantId === grantId) refreshTokens.delete(k);
  }

  return {
    async getClient(clientId) {
      return clients.get(clientId) ?? null;
    },
    async saveClient(client) {
      clients.set(client.clientId, { ...client });
    },
    async saveNonce(nonce) {
      nonces.set(nonce.nonce, { ...nonce });
    },
    async getNonce(nonce) {
      const rec = nonces.get(nonce);
      if (!rec || rec.usedAt || rec.expiresAt <= Date.now()) return null;
      return { ...rec };
    },
    async consumeNonce(nonce, now = Date.now()) {
      const rec = nonces.get(nonce);
      if (!rec || rec.usedAt || rec.expiresAt <= now) return null;
      rec.usedAt = now;
      return { ...rec };
    },
    async saveAuthCode(record) {
      codes.set(record.codeHash, { ...record });
    },
    async consumeAuthCode(rawCode, now = Date.now()) {
      const rec = codes.get(sha256Hex(rawCode));
      if (!rec || rec.usedAt || rec.expiresAt <= now) return null;
      rec.usedAt = now;
      return { ...rec };
    },
    async issueGrantAndTokens(input) {
      const now = input.now ?? Date.now();
      const grant: OAuthGrantRecord = {
        id: randomUUID(),
        uid: input.uid,
        email: input.email,
        displayName: input.displayName,
        clientId: input.clientId,
        clientName: input.clientName,
        scope: input.scope,
        tokensValidAfterMs: input.tokensValidAfterMs,
        createdAt: now,
        lastUsedAt: now,
      };
      const next = buildTokenSet({ grantId: grant.id, ...input, now });
      grants.set(grant.id, grant);
      accessTokens.set(next.accessRecord.tokenHash, next.accessRecord);
      refreshTokens.set(next.refreshRecord.tokenHash, next.refreshRecord);
      return {
        grant: { ...grant },
        accessToken: next.accessToken,
        refreshToken: next.refreshToken,
        expiresIn: ACCESS_TOKEN_TTL_SEC,
      };
    },
    async validateAccessToken(rawToken, getTokensValidAfterMs, now = Date.now()) {
      const rec = accessTokens.get(sha256Hex(rawToken));
      if (!rec || rec.expiresAt <= now) return null;
      const grant = grants.get(rec.grantId);
      if (!grant || grant.revokedAt) return null;
      if (getTokensValidAfterMs) {
        const validAfter = await getTokensValidAfterMs(rec.uid);
        if (validAfter > rec.tokensValidAfterMs) {
          grant.revokedAt = now;
          deleteGrantTokens(grant.id);
          return null;
        }
      }
      return { ...rec };
    },
    async rotateRefreshToken(rawToken, expectedClientId, requestedScope, getTokensValidAfterMs, now = Date.now()) {
      const rt = refreshTokens.get(sha256Hex(rawToken));
      if (!rt || rt.clientId !== expectedClientId || rt.expiresAt <= now) {
        return { status: 'invalid' };
      }
      const grant = grants.get(rt.grantId);
      if (!grant) return { status: 'invalid' };
      if (grant.revokedAt) return { status: 'revoked' };

      if (getTokensValidAfterMs) {
        const validAfter = await getTokensValidAfterMs(rt.uid);
        if (validAfter > rt.tokensValidAfterMs) {
          grant.revokedAt = now;
          deleteGrantTokens(grant.id);
          return { status: 'revoked' };
        }
      }

      if (rt.usedAt) {
        grant.revokedAt = now;
        deleteGrantTokens(grant.id);
        return { status: 'reused' };
      }

      const scope = resolveNarrowedScope(grant.scope, requestedScope);
      if (!scope) return { status: 'invalid' };

      rt.usedAt = now;
      grant.lastUsedAt = now;
      const next = buildTokenSet({
        grantId: grant.id,
        uid: grant.uid,
        email: grant.email,
        displayName: grant.displayName,
        clientId: grant.clientId,
        clientName: grant.clientName,
        scope,
        tokensValidAfterMs: rt.tokensValidAfterMs,
        now,
      });
      accessTokens.set(next.accessRecord.tokenHash, next.accessRecord);
      refreshTokens.set(next.refreshRecord.tokenHash, next.refreshRecord);
      return {
        status: 'ok',
        grant: { ...grant },
        accessToken: next.accessToken,
        refreshToken: next.refreshToken,
        expiresIn: ACCESS_TOKEN_TTL_SEC,
      };
    },
    async revokeToken(rawToken) {
      const hash = sha256Hex(rawToken);
      accessTokens.delete(hash);
      const rt = refreshTokens.get(hash);
      if (rt) {
        const grant = grants.get(rt.grantId);
        if (grant) grant.revokedAt = Date.now();
        deleteGrantTokens(rt.grantId);
      }
    },
    async listUserGrants(uid) {
      return [...grants.values()]
        .filter((g) => g.uid === uid && !g.revokedAt)
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async revokeGrant(uid, grantId, now = Date.now()) {
      const grant = grants.get(grantId);
      if (!grant || grant.uid !== uid) return false;
      grant.revokedAt = grant.revokedAt ?? now;
      deleteGrantTokens(grantId);
      return true;
    },
    async touchGrantLastUsed(grantId, now = Date.now()) {
      const grant = grants.get(grantId);
      if (grant) grant.lastUsedAt = now;
    },
  };
}

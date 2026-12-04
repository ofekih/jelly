import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import {
  createOAuthHandlers,
  resolvePublicOrigin,
  type VerifyFirebaseTokenFn,
} from './oauthHandlers';
import { timingSafeEqualStr, type CimdFetch, type DnsLookupFn, type OAuthStore } from './oauthStore';
import { JELLY_MCP_VERSION, handleMcpHttpRequest } from './server';
import type { JellyMcpBackend, JellyMcpContext } from './types';

export const DEFAULT_MCP_LOGO_URI = 'https://lh3.googleusercontent.com/d/1SdTUNXMj6cNjAs9q8PnWQkY7AF01jvUT=s128';

export interface CreateMcpAppOptions {
  backend: JellyMcpBackend;
  oauthStore: OAuthStore;
  verifyFirebaseToken: VerifyFirebaseTokenFn;
  getTokensValidAfterMs: (uid: string) => Promise<number>;
  cimdFetchFn?: CimdFetch;
  cimdLookupFn?: DnsLookupFn;
  logoUri?: string;
  staticTokenConfig?: () => { token?: string; uid?: string; enableWrite?: boolean };
}

function resolveAssetPath(filename: string): string | null {
  const candidates = [
    path.join(__dirname, '../../assets', filename), // Vitest / tsx under functions/src/mcp
    path.join(__dirname, '../../../../assets', filename), // Built JS under functions/lib/functions/src/mcp
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function loadAssetBuffer(filename: string): Buffer | null {
  const assetPath = resolveAssetPath(filename);
  return assetPath ? fs.readFileSync(assetPath) : null;
}

export function createMcpApp(options: CreateMcpAppOptions): Express {
  const app = express();
  app.set('trust proxy', true);

  const iconPng = loadAssetBuffer('mcp-icon-128.png');
  const iconSvg = loadAssetBuffer('mcp-icon.svg');

  // CORS for /mcp and /.well-known/* so browser-based MCP clients can inspect WWW-Authenticate
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version'
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Cloud Functions v2 pre-parses req.body before invoking Express; skip body-parser if already populated
  const jsonParser = express.json({ limit: '1mb' });
  const urlencodedParser = express.urlencoded({ extended: false, limit: '256kb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.body !== undefined) {
      next();
      return;
    }
    jsonParser(req, res, (err) => {
      if (err) {
        next(err);
        return;
      }
      urlencodedParser(req, res, next);
    });
  });

  // OAuth 2.1 Discovery (RFC 9728 — both root and /mcp suffix paths)
  const protectedResourceHandler = (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      resource: `${origin}/mcp`,
      resource_name: 'jelly',
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      scopes_supported: ['mcp:read', 'mcp:write'],
    });
  };
  app.get('/.well-known/oauth-protected-resource', protectedResourceHandler);
  app.get('/.well-known/oauth-protected-resource/mcp', protectedResourceHandler);

  // OAuth 2.1 Authorization Server Metadata (RFC 8414)
  app.get('/.well-known/oauth-authorization-server', (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    const candidateLogo =
      options.logoUri?.trim() || process.env.MCP_LOGO_URI?.trim() || DEFAULT_MCP_LOGO_URI;
    const logoUri =
      candidateLogo && !candidateLogo.startsWith('data:') ? candidateLogo : `${origin}/mcp/icon.png`;

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      issuer: origin,
      authorization_endpoint: `${origin}/mcp/oauth/authorize`,
      token_endpoint: `${origin}/mcp/oauth/token`,
      registration_endpoint: `${origin}/mcp/oauth/register`,
      revocation_endpoint: `${origin}/mcp/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['mcp:read', 'mcp:write'],
      client_id_metadata_document_supported: true,
      logo_uri: logoUri,
    });
  });

  // MCP Server Card (SEP-1649)
  const serverCardHandler = (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      $schema: 'https://modelcontextprotocol.io/schemas/server-card/v1.json',
      name: 'com.eatwithjelly/jelly',
      title: 'jelly',
      description: 'Personal rankings, want-to-try lists, friend blends, and recommendations on jelly.',
      version: JELLY_MCP_VERSION,
      websiteUrl: origin,
      icons: [
        { src: `${origin}/mcp/icon.png`, mimeType: 'image/png', sizes: ['128x128'] },
        { src: `${origin}/mcp/icon.svg`, mimeType: 'image/svg+xml' },
      ],
      remotes: [{ type: 'streamable-http', url: `${origin}/mcp` }],
    });
  };
  app.get('/.well-known/mcp/server-card.json', serverCardHandler);
  app.get('/mcp/server-card', serverCardHandler);

  // Connector icons (Cross-Origin-Resource-Policy: cross-origin so third-party hosts can load them)
  app.get('/mcp/icon.png', (_req: Request, res: Response) => {
    if (!iconPng) {
      res.status(404).send('Not found');
      return;
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('png').send(iconPng);
  });

  app.get('/mcp/icon.svg', (_req: Request, res: Response) => {
    if (!iconSvg) {
      res.status(404).send('Not found');
      return;
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('image/svg+xml').send(iconSvg);
  });

  const oauth = createOAuthHandlers({
    store: options.oauthStore,
    verifyFirebaseToken: options.verifyFirebaseToken,
    getTokensValidAfterMs: options.getTokensValidAfterMs,
    cimdFetchFn: options.cimdFetchFn,
    cimdLookupFn: options.cimdLookupFn,
  });

  app.post('/mcp/oauth/register', (req, res) => void oauth.register(req, res));
  app.get('/mcp/oauth/authorize', (req, res) => void oauth.authorize(req, res));
  app.get('/mcp/oauth/request', (req, res) => void oauth.getAuthRequest(req, res));
  app.post('/mcp/oauth/approve', (req, res) => void oauth.approve(req, res));
  app.post('/mcp/oauth/token', (req, res) => void oauth.token(req, res));
  app.post('/mcp/oauth/revoke', (req, res) => void oauth.revoke(req, res));

  app.get('/mcp/clients', (req, res) => void oauth.listClients(req, res));
  app.delete('/mcp/clients/:id', (req, res) => void oauth.deleteClient(req, res));

  // Stateless Streamable HTTP MCP endpoint
  app.get('/mcp', (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST, DELETE, OPTIONS');
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Use POST for stateless Streamable HTTP MCP requests.' },
      id: null,
    });
  });

  app.delete('/mcp', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  });

  app.post('/mcp', async (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    const resourceMeta = `${origin}/.well-known/oauth-protected-resource/mcp`;
    const sendUnauthorized = (invalidTokenError?: string) => {
      const challenge = [
        'Bearer realm="jelly-mcp"',
        `resource_metadata="${resourceMeta}"`,
        'scope="mcp:read"',
        ...(invalidTokenError
          ? ['error="invalid_token"', `error_description="${invalidTokenError.replace(/"/g, "'")}"`]
          : []),
      ].join(', ');
      res.setHeader('WWW-Authenticate', challenge);
      res.setHeader('Cache-Control', 'no-store');
      res.status(401).json({ error: invalidTokenError ? 'invalid_token' : 'unauthorized' });
    };

    const authHeader = req.get('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearer) {
      sendUnauthorized();
      return;
    }

    let context: JellyMcpContext | null = null;

    // Optional static token for local scripts / testing when MCP_TOKEN + MCP_STATIC_UID are set
    const staticCfg = options.staticTokenConfig?.() ?? {
      token: process.env.MCP_TOKEN,
      uid: process.env.MCP_STATIC_UID,
      enableWrite: process.env.MCP_STATIC_WRITE === 'true',
    };
    if (staticCfg.token && staticCfg.uid && timingSafeEqualStr(bearer, staticCfg.token)) {
      context = {
        uid: staticCfg.uid,
        enableWrite: Boolean(staticCfg.enableWrite),
        scopes: staticCfg.enableWrite ? ['mcp:read', 'mcp:write'] : ['mcp:read'],
        clientName: 'Static Token',
      };
    } else {
      const tokenRecord = await options.oauthStore.validateAccessToken(bearer, options.getTokensValidAfterMs);
      if (tokenRecord) {
        const scopes = tokenRecord.scope.split(/\s+/).filter(Boolean);
        context = {
          uid: tokenRecord.uid,
          email: tokenRecord.email,
          displayName: tokenRecord.displayName,
          enableWrite: scopes.includes('mcp:write'),
          scopes,
          clientName: tokenRecord.clientName,
        };
        void options.oauthStore.touchGrantLastUsed(tokenRecord.grantId).catch(() => undefined);
      }
    }

    if (!context) {
      sendUnauthorized('Access token is invalid or expired.');
      return;
    }

    try {
      await handleMcpHttpRequest(req, res, options.backend, context, origin);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: err instanceof Error ? err.message : 'Internal server error' },
          id: null,
        });
      }
    }
  });

  // Malformed JSON / body-parser errors
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({ error: 'invalid_request', error_description: 'Malformed request body.' });
      return;
    }
    next(err);
  });

  return app;
}

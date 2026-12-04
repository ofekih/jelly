import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildServerInstructions } from './instructions';
import { registerPrompts } from './prompts';
import { registerReadTools } from './readTools';
import { registerSocialTools } from './socialTools';
import { registerWriteTools } from './writeTools';
import type { JellyMcpBackend, JellyMcpContext } from './types';

export const JELLY_MCP_VERSION = '1.0.0';

export function createJellyMcpServer(
  backend: JellyMcpBackend,
  context: JellyMcpContext,
  origin = 'https://eatwithjelly.com'
): McpServer {
  const server = new McpServer(
    {
      name: 'jelly',
      title: 'jelly',
      version: JELLY_MCP_VERSION,
      description: 'Personal rankings, want-to-try lists, friend blends, and taste recommendations on jelly.',
      websiteUrl: origin,
      icons: [
        { src: `${origin}/mcp/icon.png`, mimeType: 'image/png', sizes: ['128x128'] },
        { src: `${origin}/mcp/icon.svg`, mimeType: 'image/svg+xml' },
      ],
    },
    {
      instructions: buildServerInstructions(context),
    }
  );

  registerReadTools(server, backend, context);
  registerSocialTools(server, backend, context);
  if (context.enableWrite) {
    registerWriteTools(server, backend, context);
  }
  registerPrompts(server);

  return server;
}

export async function handleMcpHttpRequest(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  backend: JellyMcpBackend,
  context: JellyMcpContext,
  origin: string
): Promise<void> {
  const server = createJellyMcpServer(backend, context, origin);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    void transport.close().catch(() => undefined);
    void server.close().catch(() => undefined);
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

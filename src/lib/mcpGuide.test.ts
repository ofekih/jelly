import { describe, expect, it } from 'vitest';
import {
  AI_CLIENT_GUIDES,
  CLAUDE_DIRECTORY_URL,
  MCP_SERVER_URL,
  buildCursorInstallHref,
} from './mcpGuide';

describe('mcpGuide', () => {
  it('exposes canonical MCP server and Claude Directory URLs', () => {
    expect(MCP_SERVER_URL).toBe('https://eatwithjelly.com/mcp');
    expect(CLAUDE_DIRECTORY_URL).toBe('https://claude.ai/directory/eatwithjelly');
  });

  it('lists Claude first and gives each client 3 non-empty steps', () => {
    expect(AI_CLIENT_GUIDES.map((g) => g.id)).toEqual(['claude', 'gemini', 'chatgpt', 'cursor']);
    for (const guide of AI_CLIENT_GUIDES) {
      expect(guide.steps).toHaveLength(3);
      for (const step of guide.steps) {
        expect(step.highlight.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('builds a valid Cursor deeplink encoding the server URL', () => {
    const href = buildCursorInstallHref();
    expect(href.startsWith('cursor://anysphere.cursor-deeplink/mcp/install?name=jelly&config=')).toBe(true);
    const encoded = new URL(href).searchParams.get('config');
    expect(encoded).toBeTruthy();
    const decoded = JSON.parse(atob(encoded!));
    expect(decoded).toEqual({ url: MCP_SERVER_URL });
  });
});

export type AiClientId = 'gemini' | 'claude' | 'chatgpt' | 'cursor';

export interface GuideStep {
  before?: string;
  highlight: string;
  after?: string;
}

export interface AiClientGuide {
  id: AiClientId;
  label: string;
  steps: GuideStep[];
}

export const MCP_SERVER_URL = 'https://eatwithjelly.com/mcp';
export const CLAUDE_DIRECTORY_URL = 'https://claude.ai/directory/eatwithjelly';

export const AI_CLIENT_GUIDES: AiClientGuide[] = [
  {
    id: 'claude',
    label: 'Claude',
    steps: [
      { before: 'Tap ', highlight: 'Open in Claude Directory', after: ' below, or search “eatwithjelly” in Claude Connectors.' },
      { before: 'Sign in with Google and allow ', highlight: 'Read & Write', after: ' (recommended).' },
      { before: 'Prefer manual setup? Paste your jelly link under ', highlight: 'Add custom connector', after: '.' },
    ],
  },
  {
    id: 'gemini',
    label: 'Gemini',
    steps: [
      { before: 'Open ', highlight: 'Gemini Settings › Connected apps', after: ' (or Extensions).' },
      { before: 'Choose ', highlight: 'Add custom connector', after: ' and paste your jelly link.' },
      { before: 'Sign in with Google and allow ', highlight: 'Read & Write', after: ' (recommended).' },
    ],
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    steps: [
      { before: 'Open ', highlight: 'Settings › Apps & Connectors', after: ' (Developer mode).' },
      { before: 'Create a ', highlight: 'new connector', after: ' and paste your jelly link.' },
      { before: 'Sign in with Google and allow ', highlight: 'Read & Write', after: ' (recommended).' },
    ],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    steps: [
      { before: 'Tap ', highlight: 'One-click install', after: ' below, or open Settings › Tools & MCP.' },
      { before: 'Add a remote server with ', highlight: 'your jelly link', after: '.' },
      { before: 'Approve ', highlight: 'Read & Write', after: ' in your browser when prompted.' },
    ],
  },
];

export const AI_TRY_PROMPTS: string[] = [
  'I just ate at Burma Superstar, help me rank it',
  'Where should my friends and I eat tonight?',
  'What’s my top ramen spot near me?',
];

export function buildCursorInstallHref(serverUrl = MCP_SERVER_URL): string {
  const payload = JSON.stringify({ url: serverUrl });
  const encoded = typeof btoa === 'function' ? btoa(payload) : '';
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=jelly&config=${encodeURIComponent(encoded)}`;
}

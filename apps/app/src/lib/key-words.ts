import type { AgentKey, KeyScope } from '@metro-labs/client/api/agent-keys';
import { whenLabel } from '@metro-labs/client/api/when';

export const KEY_LABEL_MAX = 64;

interface ScopeWords {
  title: string;
  note: string;
}

export interface KeyWords {
  scopes: Record<KeyScope, ScopeWords>;
  whose: string;
  gateway: string;
  models: string;
}

export const AGENT_KEY_WORDS: KeyWords = {
  scopes: {
    connectors: { title: 'Connectors', note: 'Its connectors, through mcp.metro.box' },
    memory: { title: 'Memory', note: 'Its memory, through mcp.metro.box' },
    gateway: { title: 'Gateway', note: 'Its models, through gateway.metro.box' },
  },
  whose: 'its',
  gateway: 'Use its models from your code',
  models: 'Model "metro" uses the agent\'s main models, "metro-workers" its worker models.',
};

export const OWN_KEY_WORDS: KeyWords = {
  scopes: {
    connectors: { title: 'Connectors', note: 'The connectors and skills shared with you, through mcp.metro.box. An admin can also make and change skills with it.' },
    memory: { title: 'Memory', note: 'The memory collections shared with you, through mcp.metro.box' },
    gateway: { title: 'Gateway', note: 'The organization\'s models, through gateway.metro.box' },
  },
  whose: 'your',
  gateway: 'Use the organization\'s models from your code',
  models: 'Model "metro" uses the organization\'s main models, "metro-workers" its worker models.',
};

export function claudeLabel(scopes: readonly KeyScope[], words: KeyWords): string {
  const what = scopes.includes('connectors') ? (scopes.includes('memory') ? 'connectors and memory' : 'connectors') : 'memory';
  return `Add ${words.whose} ${what} to Claude Code`;
}

export const scopesLine = (scopes: readonly KeyScope[]): string => scopes.map((scope) => AGENT_KEY_WORDS.scopes[scope].title).join(' · ');

const iso = (at: number): string => new Date(at).toISOString();

export function keyLine(key: AgentKey, now: number): string {
  if (key.revokedAt !== null) return `Revoked ${whenLabel(iso(key.revokedAt), now)}`;
  const used = key.lastUsedAt === null ? 'never used' : `last used ${whenLabel(iso(key.lastUsedAt), now)}`;
  return `${scopesLine(key.scopes)} · created ${whenLabel(iso(key.createdAt), now)} · ${used}`;
}

export function flipScope(offered: readonly KeyScope[], value: readonly KeyScope[], scope: KeyScope): KeyScope[] {
  return offered.filter((one) => (one === scope ? !value.includes(one) : value.includes(one)));
}

export const keyReady = (label: string, scopes: readonly KeyScope[]): boolean => label.trim() !== '' && label.trim().length <= KEY_LABEL_MAX && scopes.length > 0;

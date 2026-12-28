import { describe, expect, test } from 'bun:test';
import type { AccessApproval } from '@metro-labs/client/api/access';
import type { AgentKey } from '@metro-labs/client/api/agent-keys';
import type { Approval } from '@metro-labs/client/api/approvals';
import { AGENT_KEY_WORDS, claudeLabel, flipScope, keyLine, keyReady, OWN_KEY_WORDS } from '../src/lib/key-words.ts';
import { accessConnector, accessPageState } from '../src/lib/own-access.ts';
import { consentAnswer, consentScopes, consentWords, firstChoice, SELF } from '../src/lib/app-consent.ts';
import { phoneBackOf, shellSectionOf } from '../src/lib/shell-sections.ts';
import { isFocusPage } from '../src/lib/focus-pages.ts';
import { gateFailureText } from '../src/lib/approval-page.ts';

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const HOUR = 3_600_000;

const key = (patch: Partial<AgentKey> = {}): AgentKey => ({ id: 'key00000001', label: 'Laptop', scopes: ['connectors', 'memory'], createdAt: NOW - 2 * HOUR, lastUsedAt: null, revokedAt: null, ...patch });

const approval: Approval = { id: 'abcde', name: 'c0nnect0r01.create_draft', tool: 'c0nnect0r01.create_draft', preview: '', request: '', input: null, line: '', requestedAt: '', inChat: false, fileBytes: [], requestedBy: null };
const found = (connectorName: string | null): AccessApproval => ({ approval, connector: 'c0nnect0r01', connectorName, connectorUrl: null });
const GMAIL = { id: 'c0nnect0r01', name: 'Gmail', url: 'https://gmail.mcp.example', verifiedAt: '2026-12-01' };

describe('your keys in words', () => {
  test('a key line says what it opens, when it was made and last used, or that it is revoked', () => {
    expect(keyLine(key(), NOW)).toBe('Connectors · Memory · created 2 h ago · never used');
    expect(keyLine(key({ scopes: ['gateway'], lastUsedAt: NOW - HOUR }), NOW)).toBe('Gateway · created 2 h ago · last used 1 h ago');
    expect(keyLine(key({ revokedAt: NOW - HOUR }), NOW)).toBe('Revoked 1 h ago');
  });

  test('the Claude Code command is named for your access or for the agent', () => {
    expect(claudeLabel(['connectors'], OWN_KEY_WORDS)).toBe('Add your connectors to Claude Code');
    expect(claudeLabel(['connectors', 'memory'], AGENT_KEY_WORDS)).toBe('Add its connectors and memory to Claude Code');
    expect(claudeLabel(['memory', 'gateway'], OWN_KEY_WORDS)).toBe('Add your memory to Claude Code');
    expect(OWN_KEY_WORDS.gateway).toBe('Use the organization\'s models from your code');
  });

  test('a switch turns one offered scope on or off, and a key needs a name and a scope', () => {
    expect(flipScope(['connectors', 'memory'], ['connectors'], 'memory')).toEqual(['connectors', 'memory']);
    expect(flipScope(['connectors', 'memory'], ['connectors', 'gateway'], 'connectors')).toEqual([]);
    expect(keyReady(' Laptop ', ['connectors'])).toBe(true);
    expect(keyReady('  ', ['connectors'])).toBe(false);
    expect(keyReady('Laptop', [])).toBe(false);
    expect(keyReady('x'.repeat(65), ['connectors'])).toBe(false);
  });
});

describe('the connector of an own approval', () => {
  test('the organization list gives its name, logo and tools; else the name the approval carries', () => {
    expect(accessConnector(found('Mail'), { data: { connectors: [GMAIL] }, error: null })).toEqual({ name: 'Gmail', url: GMAIL.url, id: GMAIL.id, verifiedAt: '2026-12-01' });
    expect(accessConnector(found('Mail'), { data: undefined, error: null })).toBeUndefined();
    expect(accessConnector(found('Mail'), { data: undefined, error: new Error('x') })).toEqual({ name: 'Mail', url: '', id: 'c0nnect0r01', verifiedAt: null });
    expect(accessConnector(found(null), { data: { connectors: [] }, error: null })).toBeNull();
  });
});

describe('the Your access page waits for everything it shows', () => {
  const ok = { data: { keys: [], gateway: false }, error: null };
  test('an api without the route is not available yet, a failed read is an error', () => {
    expect(accessPageState({ data: null, error: null }, { data: null, error: null }, { error: null })).toBe('missing');
    expect(accessPageState({ data: undefined, error: new Error('x') }, { data: [], error: null }, { error: null })).toBe('failed');
    expect(accessPageState({ data: undefined, error: null }, { data: [], error: null }, { error: null })).toBe('loading');
  });

  test('the keys wait for the approvals, and approvals wait for the connector names', () => {
    expect(accessPageState(ok, { data: undefined, error: null }, { error: null })).toBe('loading');
    expect(accessPageState(ok, { data: undefined, error: new Error('x') }, { error: null })).toBe('ready');
    expect(accessPageState(ok, { data: [], error: null }, { error: null })).toBe('ready');
    expect(accessPageState(ok, { data: null, error: null }, { error: null })).toBe('ready');
    expect(accessPageState(ok, { data: [found('Gmail')], error: null }, { data: undefined, error: null })).toBe('loading');
    expect(accessPageState(ok, { data: [found('Gmail')], error: null }, { data: { connectors: [] }, error: null })).toBe('ready');
    expect(accessPageState(ok, { data: [found('Gmail')], error: null }, { data: undefined, error: new Error('x') })).toBe('ready');
  });
});

describe('Sign in with Metro', () => {
  const facts = { client: 'Claude', gateway: false, organization: 'Stage Labs', returnTo: 'claude.ai' };

  test('Yourself comes first and is chosen by default; without it one agent alone is chosen', () => {
    expect(firstChoice(true, [{ id: 'agent000001' }])).toBe(SELF);
    expect(firstChoice(false, [{ id: 'agent000001' }])).toBe('agent000001');
    expect(firstChoice(false, [{ id: 'agent000001' }, { id: 'agent000002' }])).toBeNull();
  });

  test('allowing for yourself sends self, an agent its id, and decline names nobody', () => {
    expect(consentAnswer('allow', SELF, consentScopes(false, false))).toEqual({ decision: 'allow', self: true, scopes: ['connectors'] });
    expect(consentAnswer('allow', 'agent000001', consentScopes(false, true))).toEqual({ decision: 'allow', agent: 'agent000001', scopes: ['connectors', 'memory'] });
    expect(consentAnswer('allow', SELF, consentScopes(true, true))).toEqual({ decision: 'allow', self: true, scopes: ['gateway'] });
    expect(consentAnswer('allow', null, ['connectors'])).toBeNull();
    expect(consentAnswer('deny', null, ['connectors'])).toEqual({ decision: 'deny' });
  });

  test('the words tell a member the app gets their own access, and an agent keeps the old words', () => {
    const member = consentWords({ ...facts, self: true, agents: false, chosen: SELF });
    expect(member).toMatchObject({ title: 'Connect Claude to Stage Labs', choice: 'Acts as', connectors: 'Connectors and skills shared with you' });
    expect(member.text).toBe('It acts as you, with what is shared with you. You will be sent back to claude.ai.');
    expect(member.note).toContain('Your keys');
    const admin = consentWords({ ...facts, self: true, agents: true, chosen: 'agent000001' });
    expect(admin.text).toStartWith('Choose who it acts as: yourself, or one of your agents.');
    expect(admin.connectors).toBe('Its connectors, through mcp.metro.box');
    const older = consentWords({ ...facts, self: false, agents: true, chosen: null });
    expect(older).toMatchObject({ title: 'Claude wants to use an agent of Stage Labs', text: 'Choose the agent. You will be sent back to claude.ai.', choice: 'Agent' });
    for (const words of [member, admin, older]) expect([words.allow, words.caution]).toEqual(['Connect', undefined]);
  });

  test('an app for AI models is told apart: what it uses, that it reads nothing else, and where it goes back', () => {
    const models = { ...facts, client: 'Heartbeat', returnTo: 'heartbeat', gateway: true, self: true };
    const member = consentWords({ ...models, agents: false, chosen: SELF });
    expect(member).toMatchObject({ title: 'Heartbeat wants to use the AI models of Stage Labs', text: 'It acts as you. You will be sent back to heartbeat.', access: 'The app gets nothing else. It cannot read connectors or memory.', allow: 'Allow' });
    expect(member.note).toContain('Your keys');
    expect(member.caution).toStartWith('Allow it only if you started this in Heartbeat yourself.');
    const admin = consentWords({ ...models, agents: true, chosen: 'agent000001' });
    expect(admin.text).toBe('Choose who it acts as: yourself, or one of your agents. You will be sent back to heartbeat.');
    expect(admin.access).toBe(member.access);
  });
});

describe('where the pages live', () => {
  test('Your access sits with the account settings, and its approval page is full screen', () => {
    expect(shellSectionOf({ kind: 'access' })).toBeNull();
    expect(phoneBackOf({ kind: 'access' })).toEqual({ kind: 'settings' });
    expect(isFocusPage({ kind: 'access-approval', id: 'abcde' })).toBe(true);
    expect(isFocusPage({ kind: 'access' })).toBe(false);
  });

  test('a link from another organization says the request cannot be answered with this account', () => {
    expect(gateFailureText('access-approval', { segment: 'other', text: 'You are not a member.', refused: true })).toBe('You cannot answer this request with this account: You are not a member.');
  });
});

import { describe, expect, test } from 'bun:test';
import { storeAccount } from '../src/auth/account.js';
import { createMemberKey, decideAccessApproval, fetchAccessApprovals, fetchMemberKeys, fetchOwnAccess, offeredScopes, revokeMemberKey, revokeOwnKey, toOwnAccess } from '../src/api/access.js';
import { answerAppGrant, fetchAppGrant } from '../src/api/oauth-grants.js';
import { approvalCard } from '../src/api/approval-card.js';
import { approvalLinkHash } from '../src/api/push-devices.js';
import { RESERVED_SEGMENTS, namedSegment } from '../src/auth/org-segment.js';
import { noteRoutedOrganization, routedOrganization } from '../src/auth/org-route.js';
import { routeHash, routeSelection } from '../src/route.js';
import { installTestAccount } from './account-fixture.js';
import { calls, serve, signedIn } from './fetch-fixture.js';

const API = 'https://api.metro.box/api';
const SECRET = `mcp_${'B'.repeat(43)}`;
const MEMBERSHIP = 'om_01JANN000000000000000000AB';
const CONNECTOR = 'c0nnect0r01';
const ORG = 'org_01ABCDEFGHIJKLMNOPQRSTUVWX';

const OLD_KEY = { id: 'key00000001', label: 'Laptop', scopes: ['connectors'], createdAt: 1_000, lastUsedAt: null, revokedAt: 5_000 };
const NEW_KEY = { id: 'key00000002', label: 'Claude Code', scopes: ['memory', 'connectors', 'gateway', 'other'], createdAt: 2_000, lastUsedAt: 3_000, revokedAt: null };

signedIn({ role: 'member' });

describe('reading your own access', () => {
  test('keys come newest first with revoked ones kept, and a row it cannot read is dropped', () => {
    const access = toOwnAccess({ keys: [OLD_KEY, { id: 'x' }, NEW_KEY], gateway: true });
    expect(access.gateway).toBe(true);
    expect(access.keys.map((key) => key.id)).toEqual(['key00000002', 'key00000001']);
    expect(access.keys[0]?.scopes).toEqual(['connectors', 'memory', 'gateway']);
    expect(access.keys[1]?.revokedAt).toBe(5_000);
    expect(toOwnAccess({ keys: [], gateway: 'yes' }).gateway).toBe(false);
    expect(() => toOwnAccess({ gateway: true })).toThrow('unexpected');
  });

  test('an api without the route says the page is not available yet, any other failure is an error', async () => {
    serve({ keys: [NEW_KEY], gateway: false });
    expect((await fetchOwnAccess())?.keys).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${API}/access`, method: 'GET' });
    serve({ error: 'not found' }, 404);
    expect(await fetchOwnAccess()).toBeNull();
    serve({ error: 'boom' }, 500);
    await expect(fetchOwnAccess()).rejects.toThrow('boom');
  });

  test('Gateway is offered only to a person who may use the gateway', () => {
    expect(offeredScopes(true)).toEqual(['connectors', 'memory', 'gateway']);
    expect(offeredScopes(false)).toEqual(['connectors', 'memory']);
  });
});

describe('your own keys', () => {
  test('a new key sends its label and scopes and is shown once with its secret', async () => {
    serve({ key: NEW_KEY, token: SECRET });
    const made = await createMemberKey('  Claude Code ', ['gateway', 'connectors']);
    expect(made.secret).toBe(SECRET);
    expect(made.key.label).toBe('Claude Code');
    expect(calls[0]).toEqual({ url: `${API}/access/keys`, method: 'POST', body: { label: 'Claude Code', scopes: ['connectors', 'gateway'] } });
    serve({ key: NEW_KEY, token: 'not a key' });
    await expect(createMemberKey('x', ['connectors'])).rejects.toThrow('unexpected');
  });

  test('a refusal carries the api sentence', async () => {
    serve({ error: 'The gateway is not shared with you. An admin can allow it.' }, 403);
    await expect(createMemberKey('x', ['gateway'])).rejects.toThrow('The gateway is not shared with you.');
    serve({ error: 'You already have 10 keys. Revoke one first.' }, 409);
    await expect(createMemberKey('x', ['connectors'])).rejects.toThrow('You already have 10 keys.');
  });

  test('revoke goes to your own key, and an admin revokes a member key by membership', async () => {
    serve({ revoked: true });
    await revokeOwnKey('key/00000002');
    expect(calls[0]).toMatchObject({ url: `${API}/access/keys/key%2F00000002`, method: 'DELETE' });
    await revokeMemberKey(MEMBERSHIP, 'key00000001');
    expect(calls.at(-1)).toMatchObject({ url: `${API}/organization/members/${MEMBERSHIP}/keys/key00000001`, method: 'DELETE' });
  });

  test('an admin reads a member keys, and an api without the route reads as none', async () => {
    serve({ keys: [OLD_KEY, NEW_KEY] });
    expect((await fetchMemberKeys(MEMBERSHIP))?.map((key) => key.id)).toEqual(['key00000002', 'key00000001']);
    expect(calls[0]).toMatchObject({ url: `${API}/organization/members/${MEMBERSHIP}/keys`, method: 'GET' });
    serve({ error: 'not found' }, 404);
    expect(await fetchMemberKeys(MEMBERSHIP)).toBeNull();
  });
});

describe('approvals of your own access', () => {
  const ROW = { id: 'abcde', connector: CONNECTOR, connectorName: 'Gmail', tool: 'create_draft', preview: '{"to":"ann@x.com"}', requestedAt: 2_000, requestedBy: 'Ann' };

  test('each approval reads like an agent approval of that connector, newest first', async () => {
    serve({ approvals: [{ ...ROW, id: 'bcdef', requestedAt: 1_000, requestedBy: null }, ROW, { id: 'x' }] });
    const list = await fetchAccessApprovals();
    expect(calls[0]).toMatchObject({ url: `${API}/access/approvals`, method: 'GET' });
    expect(list?.map((one) => one.approval.id)).toEqual(['abcde', 'bcdef']);
    const first = list?.[0];
    expect(first).toMatchObject({ connector: CONNECTOR, connectorName: 'Gmail', connectorUrl: null });
    expect(first?.approval).toMatchObject({ name: `${CONNECTOR}.create_draft`, requestedBy: 'Ann', requestedAt: new Date(2_000).toISOString() });
    expect(list?.[1]?.approval.requestedBy).toBeNull();
    if (first === undefined) throw new Error('no approval');
    expect(approvalCard(first.approval)).toMatchObject({ connector: CONNECTOR, connectorTool: 'create_draft' });
  });

  test('an api without the route has none, and an answer posts the decision', async () => {
    serve({ error: 'not found' }, 404);
    expect(await fetchAccessApprovals()).toBeNull();
    serve({ answered: true });
    await decideAccessApproval('abcde', 'deny');
    expect(calls[0]).toEqual({ url: `${API}/access/approvals/abcde`, method: 'POST', body: { decision: 'deny' } });
    serve({ error: 'no such approval' }, 404);
    await expect(decideAccessApproval('abcde', 'allow')).rejects.toThrow('no such approval');
  });
});

describe('Sign in with Metro as yourself', () => {
  test('allowing for yourself names no agent', async () => {
    serve({ redirect: 'https://claude.ai/callback?code=x' });
    expect(await answerAppGrant('gr4nt000001', { decision: 'allow', self: true, scopes: ['connectors', 'memory'] })).toBe('https://claude.ai/callback?code=x');
    expect(calls[0]).toEqual({ url: `${API}/oauth/grants/gr4nt000001`, method: 'POST', body: { decision: 'allow', self: true, scopes: ['connectors', 'memory'] } });
  });
});

describe('Sign in with Metro for AI models', () => {
  const GRANT = { id: 'gr4nt000001', client: 'Heartbeat', returnTo: 'heartbeat', expiresAt: 1_000 };

  test('only an app that asked for the gateway is one for AI models, and an older api never says so', async () => {
    for (const [requested, gateway] of [[undefined, false], [null, false], [['connectors'], false], [['gateway'], true]] as const) {
      serve({ grant: { ...GRANT, requested }, admin: false });
      expect(await fetchAppGrant('gr4nt000001')).toEqual({ ...GRANT, gateway });
    }
  });

  test('allowing it sends the gateway alone', async () => {
    serve({ redirect: 'heartbeat:///metro?code=x' });
    await answerAppGrant('gr4nt000001', { decision: 'allow', self: true, scopes: ['gateway'] });
    expect(calls[0]?.body).toEqual({ decision: 'allow', self: true, scopes: ['gateway'] });
  });
});

describe('the addresses of your access', () => {
  test('#/access is your access and its approvals have their own page, in any organization', () => {
    noteRoutedOrganization(null);
    expect(routeSelection('#/access')).toEqual({ kind: 'access' });
    expect(routeSelection('#/access/approvals/abcde')).toEqual({ kind: 'access-approval', id: 'abcde' });
    expect(routeSelection(`#/${ORG}/access/approvals/abcde`)).toEqual({ kind: 'access-approval', id: 'abcde' });
    expect(routedOrganization()).toBe(ORG);
    expect(routeHash({ kind: 'access' })).toBe(`#/${ORG}/access`);
    expect(routeHash({ kind: 'access-approval', id: 'jkmnp' })).toBe(`#/${ORG}/access/approvals/jkmnp`);
    storeAccount({ ...installTestAccount({ role: 'member' }), organizationSlug: 'stage-labs' });
    expect(routeSelection('#/stage-labs/access')).toEqual({ kind: 'access' });
    expect(routedOrganization()).toBe('stage-labs');
    for (const bad of ['#/access/approvals/abcdl', '#/access/approvals', '#/access/', '#/access/keys']) expect(routeSelection(bad).kind).not.toMatch(/^access/);
    noteRoutedOrganization(null);
  });

  test('access is a reserved word, so an agent slugged access keeps its id in addresses', () => {
    expect(RESERVED_SEGMENTS.has('access')).toBe(true);
    expect(namedSegment('aB3dE6gH9jK', 'access')).toBe('aB3dE6gH9jK');
  });

  test('a phone notification for your own access opens its approval page', () => {
    expect(approvalLinkHash('https://metro.box/#/stage-labs/access/approvals/abcde')).toBeNull();
    const hash = approvalLinkHash(`https://metro.box/#/${ORG}/access/approvals/abcde`);
    expect(hash).toBe(`#/${ORG}/access/approvals/abcde`);
    expect(routeSelection(hash ?? '')).toEqual({ kind: 'access-approval', id: 'abcde' });
    expect(approvalLinkHash(`https://metro.box/#/${ORG}/accessx/approvals/abcde`)).toBeNull();
    noteRoutedOrganization(null);
  });
});

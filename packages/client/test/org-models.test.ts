import { afterEach, describe, expect, test } from 'bun:test';
import { configurePlatform } from '../src/platform.js';
import {
  addOrgModel,
  agentModelSettings,
  beginOrgClaudeLogin,
  beginOrgCodexDevice,
  beginOrgCodexLogin,
  beginOrgGeminiLogin,
  beginOrgOpenRouterLogin,
  clearModelRoute,
  deleteOrgModel,
  fetchOrgModelList,
  fetchOrgModels,
  finishOrgClaudeLogin,
  finishOrgCodexLogin,
  finishOrgGeminiLogin,
  pollOrgCodexDevice,
  readOpenRouterReturn,
  setModelRoute,
  toOrgModels,
  updateOrgModel,
} from '../src/api/org-models.js';
import { installTestAccount } from './account-fixture.js';
import { calls, serve, signedIn } from './fetch-fixture.js';

const BASE = 'https://api.metro.box/api/models';

const ROUTE = { primary: { connection: 'orA00000001', model: 'openai/gpt-5.2' }, fallbacks: [{ connection: 'cdx00000001', model: 'gpt-6-astra' }] };
const LIST = {
  connections: [
    { id: 'orA00000001', provider: 'openrouter', label: 'OpenRouter', model: '', region: '', zdr: true, account: { email: null, plan: null, method: null }, signedOut: false, createdAt: '2026-10-15T08:00:00.000Z' },
    { id: 'cdx00000001', provider: 'codex', label: 'ChatGPT', model: 'gpt-6-astra', account: { email: 'less@x', plan: null, method: 'code' }, signedOut: true },
    { id: 'mis00000001', provider: 'mistral', label: 'Mistral' },
  ],
  default: ROUTE,
  agents: { agentA00001: { primary: { connection: 'orA00000001', model: 'anthropic/claude-opus-5.5' }, fallbacks: [] }, broken00001: { fallbacks: [] } },
};

signedIn();

afterEach(() => {
  configurePlatform({ signInReturn: null });
});

describe('the organization models client', () => {
  test('reads connections, the default route and the overrides, with no secret and no provider the page does not know', async () => {
    serve(LIST);
    const list = await fetchOrgModels();
    expect(calls).toEqual([{ url: BASE, method: 'GET', body: undefined }]);
    expect(list.connections.map((c) => c.id)).toEqual(['orA00000001', 'cdx00000001']);
    expect(list.connections[0]).toMatchObject({ provider: 'openrouter', hasKey: true, zdr: true, createdAt: '2026-10-15T08:00:00.000Z' });
    expect(list.connections[1]).toMatchObject({ signedOut: true, account: 'less@x', method: 'code', hasKey: false });
    expect(list.default).toEqual(ROUTE);
    expect(Object.keys(list.agents)).toEqual(['agentA00001']);
    expect(list.admin).toBe(true);
    expect(toOrgModels({ connections: [], default: null, admin: false }).admin).toBe(false);
    expect(() => toOrgModels({ default: null })).toThrow(/unexpected/);
  });

  test('a member account is not an admin when the api does not say', () => {
    installTestAccount({ role: 'member' });
    expect(toOrgModels({ connections: [] }).admin).toBe(false);
    installTestAccount();
  });

  test('adds by key, patches, removes, and answers the new id', async () => {
    serve({ connection: { id: 'new00000001' } }, 201);
    expect(await addOrgModel({ provider: 'anthropic', label: ' Claude key ', apiKey: ' sk-ant ' })).toBe('new00000001');
    expect(calls[0]).toEqual({ url: BASE, method: 'POST', body: { provider: 'anthropic', label: 'Claude key', apiKey: 'sk-ant' } });
    serve({});
    await updateOrgModel('orA00000001', { zdr: false, label: 'Work' });
    expect(calls[0]).toEqual({ url: `${BASE}/orA00000001`, method: 'PATCH', body: { zdr: false, label: 'Work' } });
    serve({});
    await deleteOrgModel('orA00000001');
    expect(calls[0]).toEqual({ url: `${BASE}/orA00000001`, method: 'DELETE', body: undefined });
    serve({});
    expect(await addOrgModel({ provider: 'bedrock', label: 'AWS', apiKey: 'k', region: 'eu-central-1' })).toBeNull();
  });

  test('a Claude subscription is added with its token and no key, and signing in again patches the token', async () => {
    const token = `sk-ant-oat01-${'j'.repeat(80)}`;
    serve({ connection: { id: 'sub00000001' } }, 201);
    expect(await addOrgModel({ provider: 'anthropic', label: ' Max plan ', claudeToken: ` ${token}\n` })).toBe('sub00000001');
    expect(calls[0]).toEqual({ url: BASE, method: 'POST', body: { provider: 'anthropic', label: 'Max plan', claudeToken: token } });
    serve({});
    await updateOrgModel('sub00000001', { claudeToken: token });
    expect(calls[0]).toEqual({ url: `${BASE}/sub00000001`, method: 'PATCH', body: { claudeToken: token } });
  });

  test('routes are a PUT with the agent or null, and an override is removed by agent', async () => {
    serve({});
    await setModelRoute(null, ROUTE);
    await setModelRoute('agentA00001', ROUTE);
    await clearModelRoute('agentA00001');
    await clearModelRoute(null);
    expect(calls).toEqual([
      { url: `${BASE}/route`, method: 'PUT', body: { agent: null, ...ROUTE, helpers: null, effort: null } },
      { url: `${BASE}/route`, method: 'PUT', body: { agent: 'agentA00001', ...ROUTE, helpers: null, effort: null } },
      { url: `${BASE}/route?agent=agentA00001`, method: 'DELETE', body: undefined },
      { url: `${BASE}/route`, method: 'DELETE', body: undefined },
    ]);
  });

  test('a route carries its helper models and its effort both ways', async () => {
    const helpers = { primary: { connection: 'cxA00000001', model: 'gpt-5.5' }, fallbacks: [] };
    const full = { ...ROUTE, helpers, effort: { main: 'medium' as const, helpers: 'asked' as const } };
    expect(toOrgModels({ connections: [], default: { ...full, effort: { main: 'medium', helpers: 'asked', other: 'x' } }, agents: { agentA00001: { ...ROUTE, helpers: { primary: null }, effort: { main: 'loud' } } } })).toMatchObject({ default: full, agents: { agentA00001: ROUTE } });
    serve({});
    await setModelRoute(null, full);
    expect(calls[0]).toEqual({ url: `${BASE}/route`, method: 'PUT', body: { agent: null, ...full } });
  });

  test('the model list of a connection comes from the api', async () => {
    serve({ models: [{ id: 'openai/gpt-5.2', name: 'OpenAI: GPT-5.2', price: { prompt: 0.000001, completion: 0.000008 }, zdr: true }] });
    expect(await fetchOrgModelList('orA00000001')).toEqual([{ id: 'openai/gpt-5.2', name: 'OpenAI: GPT-5.2', price: '$1 in · $8 out per 1M', zdr: true }]);
    expect(calls[0]?.url).toBe(`${BASE}/orA00000001/models`);
  });

  test('the Codex sign-ins name the connection to sign in again, and refuse an address that is not https', async () => {
    serve({ authorizeUrl: 'https://auth.openai.com/api/accounts/authorize?client_id=x' });
    expect(await beginOrgCodexLogin('cdx00000001')).toBe('https://auth.openai.com/api/accounts/authorize?client_id=x');
    expect(calls[0]).toEqual({ url: `${BASE}/codex/login`, method: 'POST', body: { connection: 'cdx00000001' } });
    serve({ authorizeUrl: 'javascript:alert(1)' });
    await expect(beginOrgCodexLogin()).rejects.toThrow('will not open');
    expect(calls[0]?.body).toEqual({});
    serve({});
    await finishOrgCodexLogin(' http://127.0.0.1:1455/auth/callback?code=a&state=b ');
    expect(calls[0]).toEqual({ url: `${BASE}/codex/callback`, method: 'POST', body: { url: 'http://127.0.0.1:1455/auth/callback?code=a&state=b' } });
  });

  test('the Gemini sign-in opens only a Google address, names the connection and the typed project, and sends the pasted address back', async () => {
    serve({ authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x' });
    expect(await beginOrgGeminiLogin('gem00000001', ' licensed-project-7 ')).toBe('https://accounts.google.com/o/oauth2/v2/auth?client_id=x');
    expect(calls[0]).toEqual({ url: `${BASE}/gemini/login`, method: 'POST', body: { connection: 'gem00000001', project: 'licensed-project-7' } });
    serve({ authorizeUrl: 'https://accounts.google.com.evil.example/auth' });
    await expect(beginOrgGeminiLogin()).rejects.toThrow('will not open');
    expect(calls[0]?.body).toEqual({});
    serve({});
    await finishOrgGeminiLogin(' http://localhost:51121/oauth-callback?state=b&code=a ');
    expect(calls[0]).toEqual({ url: `${BASE}/gemini/callback`, method: 'POST', body: { url: 'http://localhost:51121/oauth-callback?state=b&code=a' } });
  });

  test('the Codex code sign-in reads both spellings and polls until done or failed', async () => {
    serve({ id: 'dev_1', user_code: 'ABCD-EFGH', verify_url: 'https://auth.openai.com/codex/device', interval: 0 });
    expect(await beginOrgCodexDevice()).toEqual({ id: 'dev_1', userCode: 'ABCD-EFGH', verifyUrl: 'https://auth.openai.com/codex/device', interval: 5 });
    serve({ id: 'dev_2', userCode: 'WXYZ', verifyUrl: 'https://auth.openai.com/codex/device', interval: 3 });
    expect((await beginOrgCodexDevice('cdx00000001')).interval).toBe(3);
    expect(calls[0]?.body).toEqual({ connection: 'cdx00000001' });
    serve({ status: 'pending' });
    expect(await pollOrgCodexDevice('dev_2')).toEqual({ status: 'pending' });
    expect(calls[0]?.url).toBe(`${BASE}/codex/device/dev_2`);
    serve({ status: 'done' });
    expect(await pollOrgCodexDevice('dev_2')).toEqual({ status: 'done' });
    serve({ status: 'failed' });
    expect(await pollOrgCodexDevice('dev_2')).toEqual({ status: 'failed', error: 'The sign-in did not finish.' });
  });

  test('the Claude sign-in opens only a Claude or Anthropic page, and sends the code to its own sign-in', async () => {
    serve({ id: 'tk_1', url: 'https://claude.com/cai/oauth/authorize?code=true&state=s' });
    expect(await beginOrgClaudeLogin('ant00000001')).toEqual({ id: 'tk_1', url: 'https://claude.com/cai/oauth/authorize?code=true&state=s' });
    expect(calls[0]).toEqual({ url: `${BASE}/claude/login`, method: 'POST', body: { connection: 'ant00000001' } });
    for (const url of ['https://claude.com.evil.example/x', 'http://claude.com/x', 'https://user:pw@claude.ai/x']) {
      serve({ id: 'tk_2', url });
      await expect(beginOrgClaudeLogin()).rejects.toThrow('will not open');
    }
    serve({ connection: { id: 'ant00000001' } });
    await finishOrgClaudeLogin('tk_1', '  abc-def_123#state  ');
    expect(calls[0]).toEqual({ url: `${BASE}/claude/login/tk_1`, method: 'POST', body: { code: 'abc-def_123#state' } });
  });

  test('the OpenRouter sign-in opens only openrouter.ai', async () => {
    serve({ authorizeUrl: 'https://openrouter.ai/auth?callback_url=https://api.metro.box/api/models/openrouter/callback' });
    expect(await beginOrgOpenRouterLogin()).toContain('https://openrouter.ai/auth');
    expect(calls[0]).toEqual({ url: `${BASE}/openrouter/login`, method: 'POST', body: {} });
    serve({ authorizeUrl: 'https://evil.example/auth' });
    await expect(beginOrgOpenRouterLogin('orA00000001')).rejects.toThrow('will not open');
    configurePlatform({ signInReturn: () => 'https://metro.box/' });
    serve({ authorizeUrl: 'https://openrouter.ai/auth?x=1' });
    await beginOrgOpenRouterLogin('orA00000001');
    expect(calls[0]?.body).toEqual({ connection: 'orA00000001', returnTo: 'https://metro.box/' });
  });

  test('the OpenRouter return on the Gateway page is read once and taken out of the address', () => {
    expect(readOpenRouterReturn('#/org_01TESTOWNER000000/organization/models?openrouter=orA00000001')).toEqual({ result: { kind: 'done', connection: 'orA00000001' }, hash: '#/org_01TESTOWNER000000/organization/models' });
    expect(readOpenRouterReturn('#/organization/models?openrouter_error=Access%20denied&x=1')).toEqual({ result: { kind: 'error', error: 'Access denied' }, hash: '#/organization/models?x=1' });
    expect(readOpenRouterReturn('#/organization/models')).toEqual({ result: null, hash: '#/organization/models' });
    expect(readOpenRouterReturn('#/agent/model?openrouter=x')).toEqual({ result: null, hash: '#/agent/model?openrouter=x' });
  });

  test('an agent\'s models are read from the organization: its own route or the default, only the accounts that route names', () => {
    const org = toOrgModels({ ...LIST, default: { primary: { connection: 'cdx00000001', model: '' }, fallbacks: [], helpers: { primary: { connection: 'orA00000001', model: 'x/y' }, fallbacks: [] }, effort: { main: 'high' } } });
    const shared = agentModelSettings(org, 'agentB00001');
    expect(shared.source).toBe('organization');
    expect(shared.route).toEqual({ primary: { connection: 'cdx00000001', model: 'gpt-6-astra' }, fallbacks: [] });
    expect(shared.helpers?.route.primary).toEqual({ connection: 'orA00000001', model: 'x/y' });
    expect(shared.effort).toEqual({ main: 'high', helpers: 'max' });
    expect(shared.connections.map((c) => c.id)).toEqual(['orA00000001', 'cdx00000001']);
    const own = agentModelSettings(org, 'agentA00001');
    expect(own.source).toBe('agent');
    expect(own.route?.primary.model).toBe('anthropic/claude-opus-5.5');
    expect(own.helpers).toBeNull();
    expect(own.effort).toEqual({ main: 'low', helpers: 'max' });
    expect(own.connections.map((c) => c.id)).toEqual(['orA00000001']);
    const none = agentModelSettings(toOrgModels({ connections: LIST.connections, default: null, agents: {} }), 'agentA00001');
    expect([none.route, none.effort, none.source, none.ready, none.connections]).toEqual([null, null, null, false, []]);
  });
});

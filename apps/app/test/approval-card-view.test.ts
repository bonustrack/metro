import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const approvalsApi = await import('@metro-labs/client/api/approvals');
const { setCurrentServer } = await import('@metro-labs/client/auth/daemon');
const EMMA = 'agntEmma001';
let texts = [], favicons = [], blocks = [], asked = [];
let connectors = { data: undefined, error: null };
let tools = { data: undefined, error: null }, toolsAsked = [];
const wrap = ({ children }) => createElement('div', null, children);
const flat = (children) => (Array.isArray(children) ? children.join('') : String(children ?? ''));
mock.module('react-native', () => ({ Platform: { OS: 'web', select: (choices) => choices.web ?? choices.default } }));
mock.module('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(flat(props.children)); return wrap(props); } }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: () => null }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ text: '#ffffff', border: '#333333' }) }));
mock.module('./src/components/ConnectorFavicon.js', () => ({ ConnectorFavicon: (props) => { favicons.push([props.name, props.url]); return null; }, ConnectorFaviconSkeleton: (props) => { blocks.push(props); return null; } }));
mock.module('./src/components/ui/Disclosure.js', () => ({ Disclosure: () => null }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: (props) => { blocks.push('Skeleton'); return wrap(props); }, SkeletonBlock: (props) => { blocks.push(props); return null; }, SkeletonText: (props) => { blocks.push(props); return null; } }));
mock.module('./src/components/Icon.js', () => ({ Icon: () => null }));
mock.module('./src/components/TextLink.js', () => ({ TextLink: () => null }));
mock.module('./src/lib/queries.js', () => ({ refresh: () => Promise.resolve(), queryError: (_err, fallback) => fallback }));
mock.module('./src/lib/org-connector-queries.js', () => ({
  useOrgConnectorsQuery: (_poll, enabled) => { asked.push(enabled); return connectors; },
  useOrgConnectorToolLists: (list) => { toolsAsked.push(list); return list.map((one) => (one === null ? { data: undefined, error: null } : tools)); },
}));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => false }));
const { ApprovalCardView } = await import('./src/components/home/ApprovalCard.tsx');
setCurrentServer({ id: EMMA, host: 'metro-emma.ts.net' });
const card = (extra, props = {}) => {
  texts = []; favicons = []; blocks = []; asked = []; toolsAsked = [];
  const approval = approvalsApi.approvalOf({ id: 'abcde', tool: 'notion.update_page', preview: '{"page_id":"p1"}', requestedAt: new Date().toISOString(), ...extra });
  renderToStaticMarkup(createElement(ApprovalCardView, { approval, details: { kind: 'approval', project: 'emma', id: approval.id }, ...props }));
  return texts;
};
`;

const askedBy = `${fixture}
connectors = { data: { connectors: [], admin: true }, error: null };
const shown = card({ requestedBy: 'access key "Claude Code"' });
const at = shown.indexOf('Asked by');
assert.ok(at >= 0, 'an Asked by row');
assert.equal(shown[at + 1], 'access key "Claude Code"');
assert.ok(shown.indexOf('Page id') > at, 'the asker comes before the arguments');
for (const extra of [{}, { requestedBy: 42 }, { requestedBy: '  ' }]) assert.ok(!card(extra).includes('Asked by'), 'no row without a value');
assert.ok(card({}).includes('Page id'));
`;

const named = `${fixture}
const KEY = 'gmail-fabien-bonustrack-co';
const draft = { tool: KEY + '.create_draft', preview: '{"to":"wan@mcigroup.ch"}' };
const gmail = { id: 'conn0000002', name: 'Gmail fabien@bonustrack.co', url: 'https://mcp.gmail.piston.box/', agents: [{ id: EMMA }] };
const keyShown = (list) => list.some((text) => text.includes(KEY) || text.includes('Gmail-fabien'));

let shown = card(draft);
assert.deepEqual([asked, favicons, blocks.length, toolsAsked], [[true], [], 4, [[null]]]);
assert.deepEqual(blocks, [{ size: 24 }, { size: 'md', fontWeight: 'semibold', sample: 'Create draft', numberOfLines: 2 }, { size: 'xs', sample: KEY, numberOfLines: 1 }, { size: 'xs', sample: 'Gmail-fabien-bonustrack-co asks first.' }], 'the mark at its own size, then the title, where and note lines in their own text styles, laid out from the tool and the key the approval names');
assert.ok(!keyShown(shown), 'never the key while the connectors load');
assert.ok(!shown.includes('Create draft'), 'no title made from the tool name before the connector answers');

connectors = { data: { connectors: [gmail], admin: false }, error: null };
shown = card(draft);
assert.deepEqual([favicons, blocks, toolsAsked], [[['Gmail fabien@bonustrack.co', 'https://mcp.gmail.piston.box/']], [{ size: 'md', fontWeight: 'semibold', sample: 'Create draft', numberOfLines: 2 }], [[{ id: 'conn0000002', verifiedAt: null }]]]);
assert.ok(!shown.includes('Create draft'), 'a placeholder while its tools load');

tools = { data: [{ name: 'create_draft', title: 'Write a draft' }], error: null };
shown = card(draft);
assert.deepEqual([favicons, blocks.length], [[['Gmail fabien@bonustrack.co', 'https://mcp.gmail.piston.box/']], 0]);
assert.ok(shown.includes('Write a draft') && !shown.includes('Create draft'), 'the title the connector gives its tool');
assert.ok(shown.includes('Gmail fabien@bonustrack.co'));
assert.ok(shown.includes('Gmail fabien@bonustrack.co asks first.'));
assert.ok(!keyShown(shown));

connectors = { data: { connectors: [{ ...gmail, agents: [{ id: 'agntLisa001' }] }], admin: false }, error: null };
shown = card(draft);
assert.deepEqual([favicons, blocks.length], [[[KEY, '']], 0]);
assert.ok(shown.includes(KEY) && shown.includes('Gmail-fabien-bonustrack-co asks first.'), 'the key when no connector of this agent has it');

connectors = { data: undefined, error: new Error('Failed to reach Metro.') };
shown = card(draft);
assert.deepEqual([favicons, blocks.length], [[[KEY, '']], 0]);
assert.ok(shown.includes(KEY), 'the key when the list failed');

connectors = { data: undefined, error: null };
shown = card(draft, { connector: { name: 'Notion', url: 'https://mcp.notion.com' } });
assert.deepEqual([asked, favicons, blocks.length], [[false], [['Notion', 'https://mcp.notion.com']], 0]);
assert.ok(shown.includes('Notion asks first.'));

shown = card(draft, { connector: { name: 'Notion', url: 'https://mcp.notion.com', id: 'conn0000001', verifiedAt: null } });
assert.deepEqual([asked, toolsAsked, blocks.length], [[false], [[{ id: 'conn0000001', verifiedAt: null }]], 0]);
assert.ok(shown.includes('Write a draft'));
tools = { data: undefined, error: new Error('Failed to reach Metro.') };
shown = card(draft, { connector: { name: 'Notion', url: 'https://mcp.notion.com', id: 'conn0000001', verifiedAt: null } });
assert.ok(shown.includes('Write a draft') && !shown.includes('Create draft'), 'a title once shown stays for that approval');
shown = card({ ...draft, id: 'bcdef' }, { connector: { name: 'Notion', url: 'https://mcp.notion.com', id: 'conn0000001', verifiedAt: null } });
assert.ok(shown.includes('Create draft') && blocks.length === 0, 'the title from the tool name when the tools cannot be read');

shown = card({ tool: 'Bash', preview: '{"command":"ls"}' });
assert.deepEqual([asked, favicons, blocks.length], [[false], [], 0], 'an approval of no connector reads no connector and waits for nothing');
assert.ok(!shown.some((text) => text.includes('asks first')), 'and names no rule');

const notion = { name: 'Notion', url: 'https://mcp.notion.com', id: 'conn0000001', verifiedAt: null };
tools = { data: undefined, error: null };
shown = card({ ...draft, id: 'cdefg' }, { connector: notion });
assert.ok(!shown.includes('Create draft') && blocks.length === 1, 'a placeholder while a slow tool list loads');
const realNow = Date.now;
Date.now = () => realNow() + 2_000;
shown = card({ ...draft, id: 'cdefg' }, { connector: notion });
assert.ok(!shown.includes('Create draft') && blocks.length === 1, 'still the placeholder before 3 seconds');
Date.now = () => realNow() + 3_000;
shown = card({ ...draft, id: 'cdefg' }, { connector: notion });
assert.ok(shown.includes('Create draft') && blocks.length === 0, 'the title from the tool name after 3 seconds');
tools = { data: [{ name: 'create_draft', title: 'Write a draft' }], error: null };
shown = card({ ...draft, id: 'cdefg' }, { connector: notion });
assert.ok(shown.includes('Create draft') && !shown.includes('Write a draft'), 'never switched once shown');
Date.now = realNow;
`;

const home = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const approvalsApi = await import('@metro-labs/client/api/approvals');
const { setCurrentServer } = await import('@metro-labs/client/auth/daemon');
const { toModelSettings } = await import('@metro-labs/client/api/model');
const EMMA = 'agntEmma001';
const routed = toModelSettings({ route: 'c1', model: '', ready: true, reason: null, source: 'organization', connections: [{ id: 'c1', provider: 'anthropic', label: 'Claude subscription', subscription: true }] });
const none = toModelSettings({ route: '', model: '', ready: false, reason: 'Choose a model first.', connections: [] });
const READING = { data: undefined, error: null };
const known = (data) => ({ data, error: null });
const settled = () => ({ model: known(routed), sessions: known({ sessions: [{ id: 'a' }, { id: 'b' }] }), mode: known({ version: '0.1.0-beta.360' }), org: known({}) });
let reads = settled();
const bash = approvalsApi.approvalOf({ id: 'abcde', tool: 'Bash', preview: '{"command":"ls"}', requestedAt: new Date().toISOString() });
const view = { id: 'agent000001', name: 'Emma' };
let agent = { data: undefined, error: null }, narrow = false, shown = [], asked = [];
const wrap = ({ children }) => createElement('div', null, children);
const seen = (name, more = () => '') => (props) => { shown.push(name + more(props)); return null; };
const of = (props) => ' of ' + props.agent;
const checklist = (setup) => (setup === undefined ? ' waiting' : setup.open === null ? '' : ' open');
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('./src/components/ui/Group.js', () => ({ Groups: wrap }));
mock.module('./src/components/ui/Layout.js', () => ({ WithRail: ({ rail, children }) => createElement('div', null, children, rail) }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: seen('error', (props) => ': ' + props.title) }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: seen('state', (props) => ': ' + props.title) }));
mock.module('./src/components/home/ApprovalCard.js', () => ({ ApprovalCardView: seen('approval') }));
mock.module('./src/components/home/Glance.js', () => ({ AtAGlance: seen('glance', (props) => (props.rail === true ? ' rail' : '')) }));
mock.module('./src/components/home/RightNow.js', () => ({ RightNow: seen('now'), RightNowSkeleton: seen('now pending') }));
mock.module('./src/components/home/SetupChecklist.js', () => ({ SetupChecklist: seen('setup', (props) => checklist(props.setup)) }));
mock.module('./src/components/home/ModelAlert.js', () => ({ ModelAlertGroup: seen('alert', of) }));
mock.module('./src/components/home/RecentConversations.js', () => ({ RecentConversations: seen('conversations', (props) => ' of ' + props.project) }));
mock.module('./src/components/home/GatewayActivity.js', () => ({ GatewayActivity: seen('gateway', of) }));
mock.module('./src/components/home/ConnectorActivity.js', () => ({ ConnectorActivity: seen('connectors', of) }));
mock.module('./src/lib/agent-status.js', () => ({ useBoxApprovals: () => ({ data: [bash], error: null, refetch: () => undefined }) }));
mock.module('./src/lib/auto-enroll.js', () => ({ useLinkWords: () => null }));
mock.module('./src/lib/outdated-provider.js', () => ({ useOutdatedProvider: () => null, outdatedLine: () => null }));
mock.module('./src/lib/model-queries.js', () => ({ useModelQuery: () => reads.model, useOrgModelsQuery: () => reads.org }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => narrow }));
mock.module('./src/lib/session-source.js', () => ({
  useConversations: () => { asked.push('agent-sessions'); return reads.sessions; },
  conversationCount: (data) => data?.sessions.length,
}));
mock.module('./src/lib/queries.js', () => ({
  queryError: (_err, fallback) => fallback,
  useBoxQuery: (key) => { asked.push(key); return READING; },
  useClaudeSessionQuery: () => { asked.push('claude-session'); return { data: { running: true, legacyRunner: false, activity: null }, error: null }; },
  useModeQuery: () => reads.mode,
  useServersQuery: () => ({ data: [{ id: EMMA, kind: 'box', host: 'metro-emma.ts.net', name: 'Emma', avatar: null, slug: 'emma' }], error: null }),
  useAgentQuery: () => ({ ...agent, refetch: () => undefined }),
}));
setCurrentServer({ id: EMMA, host: 'metro-emma.ts.net' });
const { Home } = await import('./src/components/Home.tsx');
const home = (read, wide = true, more = {}) => {
  agent = read; reads = { ...settled(), ...more }; narrow = !wide; shown = []; asked = [];
  renderToStaticMarkup(createElement(Home, { project: 'emma' }));
  return { shown, asked };
};
const TOP = ['approval', 'alert of ' + EMMA];
const SECTIONS = ['gateway of ' + EMMA, 'connectors of ' + EMMA, 'conversations of emma'];

let page = home({ data: undefined, error: null });
assert.deepEqual(page.shown, [...TOP, 'now pending', ...SECTIONS, 'glance rail'], 'while the agent loads, the sections of the loaded page in its order');
assert.deepEqual(page.asked, ['agent-sessions', 'claude-session'], 'the reads Right now and the checklist wait for start with the agent read, not after it');
assert.deepEqual(home({ data: undefined, error: null }, false).shown, [...TOP, 'now pending', ...SECTIONS, 'glance'], 'on a phone too, the facts last');

page = home({ data: view, error: null });
assert.deepEqual(page.shown, [...TOP, 'now', 'setup', ...SECTIONS, 'glance rail']);
assert.deepEqual(home({ data: view, error: null }, false).shown, [...TOP, 'now', 'setup', ...SECTIONS, 'glance']);
assert.deepEqual(home({ data: view, error: new Error('a later read failed') }).shown, [...TOP, 'now', 'setup', ...SECTIONS, 'glance rail'], 'a later failed read keeps what was read');

for (const more of [{ model: READING }, { sessions: READING }, { mode: READING }, { org: READING }])
  assert.deepEqual(home({ data: view, error: null }, true, more).shown, [...TOP, 'now pending', 'setup waiting', ...SECTIONS, 'glance rail'], 'Right now holds its place and the checklist waits until every read the setup is built from answered');
assert.deepEqual(home({ data: view, error: null }, true, { model: known(none) }).shown, [...TOP, 'setup open', ...SECTIONS, 'glance rail'], 'then an open setup with nothing at work shows the checklist alone, once');
assert.deepEqual(home({ data: view, error: null }, true, { model: { data: undefined, error: new Error('Failed to reach the agent.') } }).shown, [...TOP, 'now', 'setup', ...SECTIONS, 'glance rail'], 'a failed read leaves its step out and never holds them');

const down = { data: undefined, error: new Error('Failed to reach the agent.') };
assert.deepEqual(home(down).shown, [...TOP, 'error: Could not load Emma', ...SECTIONS, 'glance rail'], 'the sections that do not need the agent stay under the error');
assert.deepEqual(home(down, false).shown, [...TOP, 'error: Could not load Emma', ...SECTIONS, 'glance'], 'on a phone too');
assert.deepEqual(home({ data: null, error: null }).shown, [...TOP, 'state: Emma is getting ready'], 'an agent still getting ready says so');
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

describe('the approval card on Home', () => {
  test('shows who asked when the box says so, and nothing for an older box', () => {
    verify(askedBy);
  });

  test('names a connector and its tool by their own names, a placeholder while they load, the key and the tool name only when none matches', () => {
    verify(named);
  });

  test('Home keeps the loaded sections in their order while the agent loads, and after a failed read', () => {
    verify(home);
  });
});

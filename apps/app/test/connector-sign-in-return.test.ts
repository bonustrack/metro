import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { makeQueryClient } from '../src/lib/queries.ts';
import { toolsKey } from '../src/lib/org-connector-queries.ts';
import { HttpError } from '@metro-labs/client/api/client';
import { orgConnectorSignedOut } from '@metro-labs/client/api/org-connectors';
import { connectorLine, toolsNeedSignIn } from '../src/components/org-connector-status.ts';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
const account = await import('@metro-labs/client/auth/account');
let waiting = false, connectors, header, servers, role = 'admin';
let shown = [], buttons = [], got = {}, trees = [];
const seen = (name) => (props) => { got[name] = props; shown.push(name === 'StateBlock' || name === 'ErrorState' ? \`\${name}:\${props.title}\` : name); return null; };
const wrap = ({ children }) => createElement('div', null, children);
mock.module('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
mock.module('@metro-labs/client/auth/account', () => ({ ...account, activeAccount: () => (role === null ? null : { role }) }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { shown.push(\`Text:\${props.children}\`); return null; } }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@metro-labs/client/api/org-connectors', () => ({ ...api, orgConnectorReturnWaiting: () => false, takeOrgConnectorReturn: () => null, completeOrgConnectorSignIn: () => Promise.resolve() }));
mock.module('./src/lib/location.js', () => ({ initialOrgConnectorReturnWaiting: () => waiting, takeInitialOrgConnectorReturn: () => null }));
mock.module('./src/lib/org-connector-queries.js', () => ({ refreshOrgConnectors: () => Promise.resolve(), useConnectorScope: () => 1, useOrgConnectorsQuery: () => connectors }));
mock.module('./src/lib/queries.js', () => ({ queryError: (err, fallback) => err?.message ?? fallback, useServersQuery: () => servers }));
mock.module('./src/lib/agent-rows.js', () => ({ useAgentRows: () => [] }));
mock.module('./src/lib/title.js', () => ({ useDocumentTitle: () => undefined }));
mock.module('./src/lib/nav.js', () => ({ go: () => undefined }));
mock.module('./src/components/connectors/AgentFace.js', () => ({ AgentFace: seen('AgentFace'), AgentFaceSkeleton: seen('AgentFaceSkeleton') }));
mock.module('./src/components/connectors/AgentRules.js', () => ({
  AgentRules: seen('AgentRules'), AgentSubtitleSkeleton: seen('AgentSubtitleSkeleton'), ResetRules: seen('ResetRules'), ResetRulesSkeleton: seen('ResetRulesSkeleton'), RulesSkeleton: seen('RulesSkeleton'), agentSubtitle: () => '',
}));
mock.module('./src/components/connectors/ConnectorEvents.js', () => ({ useAgentBox: () => null }));
mock.module('./src/components/connectors/ConnectorAgents.js', () => ({ ConnectorAgents: seen('ConnectorAgents'), ConnectorAgentsSkeleton: seen('ConnectorAgentsSkeleton'), useAddAgent: () => ({ open: () => undefined, modal: null }) }));
mock.module('./src/components/connectors/ConnectButton.js', () => ({ ConnectButton: seen('ConnectButton') }));
mock.module('./src/components/connectors/ConnectorHeader.js', () => ({ ConnectorHeader: seen('ConnectorHeader'), ConnectorHeaderSkeleton: (props) => { header = props; shown.push('ConnectorHeaderSkeleton'); return props.action; } }));
mock.module('./src/components/connectors/ConnectorMenu.js', () => ({ ConnectorMenu: seen('ConnectorMenu') }));
mock.module('./src/components/connectors/ConnectorSummary.js', () => ({ ConnectorSummary: seen('ConnectorSummary'), ConnectorSummarySkeleton: seen('ConnectorSummarySkeleton') }));
mock.module('./src/components/connectors/ConnectorSettings.js', () => ({
  ButtonSkeleton: (props) => { buttons.push(props.label); shown.push('ButtonSkeleton:' + props.label); return null; }, ConnectorSettings: seen('ConnectorSettings'), ConnectorSettingsSkeleton: seen('ConnectorSettingsSkeleton'),
}));
mock.module('./src/components/connectors/ToolExplorer.js', () => ({ ToolExplorer: seen('ToolExplorer'), ToolExplorerSkeleton: seen('ToolExplorerSkeleton') }));
mock.module('./src/components/people/People.js', () => ({ People: seen('People'), PeopleSkeleton: seen('PeopleSkeleton') }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: seen('ErrorState') }));
mock.module('./src/components/ui/Group.js', () => ({ Groups: (props) => { trees.push(props.children); return wrap(props); } }));
mock.module('./src/components/ui/PageHeader.js', () => ({ PageHeader: seen('PageHeader'), PageTitleSkeleton: seen('PageTitleSkeleton') }));
mock.module('./src/components/ui/RoundButton.js', () => ({ RoundButton: seen('RoundButton') }));
mock.module('./src/components/ui/Skeleton.js', () => ({ SkeletonBlock: (props) => { shown.push(\`SkeletonBlock:\${props.width}x\${props.height}/\${props.radius}\`); return null; } }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: seen('StateBlock') }));
const { OrgConnectorPage } = await import('./src/components/OrgConnectorPage.tsx');
const ID = 'connMail001';
const mail = api.toOrgConnector({ id: ID, name: 'Gmail', url: 'https://mcp.gmail.piston.box', auth: 'oauth', signIn: 'disconnected', agents: [] });
const keyed = { ...mail, auth: 'header', signIn: null };
const listed = { data: [], error: null, isStale: false, isFetching: false, isPaused: false, isFetchedAfterMount: true, refetch: () => Promise.resolve() };
servers = listed;
const render = (rows, props = {}, admin = true) => {
  shown = []; buttons = []; got = {}; trees = [];
  header = undefined;
  connectors = { data: rows === undefined ? undefined : { connectors: rows, admin }, error: null, refetch: () => Promise.resolve() };
  renderToStaticMarkup(createElement(OrgConnectorPage, { id: ID, ...props }));
  return shown;
};
`;

const page = `${fixture}
const ROUND = 'SkeletonBlock:40x40/20';
const CONNECTED = 'ButtonSkeleton:Connected';
const signedIn = { ...mail, signIn: 'connected' };
const TABS = [
  [undefined, ['ToolExplorerSkeleton'], (known) => [got.ToolExplorerSkeleton, { editable: true, scope: known === undefined ? undefined : { policy: known.policy } }]],
  ['agents', ['ConnectorAgentsSkeleton', 'PeopleSkeleton'], (known) => [[got.ConnectorAgentsSkeleton, got.PeopleSkeleton], [{ connector: known }, { kind: 'connector' }]]],
  ['settings', ['ConnectorSettingsSkeleton'], (known) => [got.ConnectorSettingsSkeleton, { connector: known, admin: true }]],
];
waiting = true;
for (const [tab, body, drawn] of TABS) {
  const action = tab === 'agents' ? [ROUND, CONNECTED, ROUND] : [CONNECTED, ROUND];
  for (const rows of [[mail], [], undefined]) {
    const known = rows?.length === 1 ? signedIn : undefined;
    assert.deepEqual(render(rows, { tab }), ['ConnectorHeaderSkeleton', ...action, 'Text:Finishing the sign-in…', ...body]);
    assert.deepEqual([Object.keys(header).sort(), header.id, header.tab, header.connector, buttons], [['action', 'connector', 'id', 'tab'], ID, tab ?? 'tools', known, ['Connected']]);
    const [props, wanted] = drawn(known);
    assert.deepEqual(props, wanted);
  }
}
render([mail], { tab: 'agents' });
assert.deepEqual([got.ConnectorAgentsSkeleton.connector, header.connector.signIn, mail.signIn], [signedIn, 'connected', 'disconnected']);
render([], { tab: 'agents' });
assert.equal(got.ConnectorAgentsSkeleton.connector, undefined);
assert.deepEqual(render([mail], { tab: 'agents' }, false), ['ConnectorHeaderSkeleton', ROUND, 'Text:Finishing the sign-in…', 'ConnectorAgentsSkeleton']);
assert.deepEqual(render([mail], { tab: 'settings' }, false), ['ConnectorHeaderSkeleton', ROUND, 'Text:Finishing the sign-in…', 'ConnectorSettingsSkeleton']);
assert.deepEqual([got.ConnectorSettingsSkeleton, buttons], [{ connector: signedIn, admin: false }, []]);
assert.deepEqual(render([mail], {}, false), ['ConnectorHeaderSkeleton', ROUND, 'Text:Finishing the sign-in…', 'ToolExplorerSkeleton']);
assert.deepEqual(got.ToolExplorerSkeleton, { editable: false, scope: { policy: signedIn.policy } });
assert.deepEqual(render([keyed], { tab: 'agents' }), ['ConnectorHeaderSkeleton', ROUND, ROUND, 'Text:Finishing the sign-in…', 'ConnectorAgentsSkeleton', 'PeopleSkeleton']);
assert.deepEqual([buttons.length, got.ConnectorAgentsSkeleton.connector, header.connector], [0, keyed, keyed]);
for (const who of ['member', null]) {
  role = who;
  assert.deepEqual(render(undefined, { tab: 'agents' }), ['ConnectorHeaderSkeleton', ROUND, 'Text:Finishing the sign-in…', 'ConnectorAgentsSkeleton']);
  assert.deepEqual(render(undefined), ['ConnectorHeaderSkeleton', ROUND, 'Text:Finishing the sign-in…', 'ToolExplorerSkeleton']);
  assert.deepEqual([got.ToolExplorerSkeleton, buttons], [{ editable: false, scope: undefined }, []]);
  assert.deepEqual(render([mail], { tab: 'agents' }), ['ConnectorHeaderSkeleton', ROUND, CONNECTED, ROUND, 'Text:Finishing the sign-in…', 'ConnectorAgentsSkeleton', 'PeopleSkeleton']);
}
role = 'admin';
assert.deepEqual(render([mail], { tab: 'settings' }, false), ['ConnectorHeaderSkeleton', ROUND, 'Text:Finishing the sign-in…', 'ConnectorSettingsSkeleton']);
waiting = false;
for (const [who, admin] of [['admin', true], ['member', false], [null, false]]) {
  role = who;
  assert.deepEqual(render(undefined), ['ConnectorHeaderSkeleton', ROUND, 'ToolExplorerSkeleton']);
  assert.deepEqual([buttons.length, got.ToolExplorerSkeleton, header.connector], [0, { editable: admin, scope: undefined }, undefined]);
  assert.deepEqual(render(undefined, { tab: 'agents' }), ['ConnectorHeaderSkeleton', ...(admin ? [ROUND, ROUND] : [ROUND]), 'ConnectorAgentsSkeleton', ...(admin ? ['PeopleSkeleton'] : [])]);
  assert.deepEqual([buttons.length, got.ConnectorAgentsSkeleton, got.PeopleSkeleton, header.connector], [0, { connector: undefined }, admin ? { kind: 'connector' } : undefined, undefined]);
  assert.deepEqual(render(undefined, { tab: 'settings' }), ['ConnectorHeaderSkeleton', ROUND, 'ConnectorSettingsSkeleton']);
  assert.deepEqual([buttons.length, got.ConnectorSettingsSkeleton, header.connector], [0, { connector: undefined, admin }, undefined]);
}
role = 'admin';
assert.deepEqual(render([mail]), ['ConnectorHeader', 'ToolExplorer']);
assert.deepEqual(render([]), ['StateBlock:This connector is gone']);
`;

const agent = `${fixture}
const rules = await import('./src/components/connectors/AgentRules.js');
const { routeHash } = await import('@metro-labs/client/route');
const LISA = 'agntLisa001';
const lisa = { id: LISA, kind: 'box', host: 'lisa.example.ts.net', name: 'Lisa', slug: 'lisa' };
const remy = { id: 'agntRemy001', kind: 'remote', host: null, name: 'Remy', slug: 'remy' };
const holding = api.toOrgConnector({ id: ID, name: 'Gmail', url: 'https://mcp.gmail.piston.box', auth: 'oauth', signIn: 'connected', agents: [{ id: LISA, policy: { write: 'ask' } }] });
const agentPage = (state, agent = LISA, rows = [mail], admin = true) => {
  servers = { ...listed, ...state };
  return render(rows, { agent }, admin);
};
const crumbs = (connector) => [{ label: 'Connectors', href: routeHash({ kind: 'org-connectors' }) }, { ...connector, href: routeHash({ kind: 'org-connector', id: ID, tab: 'agents' }) }, { label: 'Agent', pending: 40 }];
const head = () => {
  const { crumbs: trail, title, subtitle, leading, action } = got.PageHeader;
  return [trail, title.props, subtitle.type === rules.AgentSubtitleSkeleton, subtitle.props, leading.props, action === undefined ? undefined : [action.type === rules.ResetRulesSkeleton, action.props]];
};
const SKELETON = ['PageHeader', 'ConnectorSummarySkeleton', 'AgentRules'];
const WAITING = { data: undefined, isFetching: true, isFetchedAfterMount: false };
const pending = () => {
  const { onRemoved, ...props } = got.AgentRules;
  return [props, typeof onRemoved];
};
const rulesAt = () => trees.filter((children) => Array.isArray(children) && children.some((child) => child?.type === rules.AgentRules)).map((children) => [children.length, children.findIndex((child) => child?.type === rules.AgentRules)]);
assert.deepEqual(agentPage(WAITING), SKELETON);
assert.deepEqual(head(), [crumbs({ label: 'Gmail' }), { width: 64 }, true, { connector: mail, name: 'Agent' }, { size: 56 }, [true, { connector: mail, agentId: LISA }]]);
assert.deepEqual([got.ConnectorSummarySkeleton, pending(), rulesAt()], [{ held: false }, [{ connector: mail, agentId: LISA, name: null, admin: true, box: null }, 'function'], [[2, 1]]]);
assert.deepEqual(agentPage(WAITING, LISA, [holding], false), SKELETON);
assert.deepEqual([head()[3], head()[5], got.ConnectorSummarySkeleton, pending()], [{ connector: holding, name: 'Agent' }, undefined, { held: true }, [{ connector: holding, agentId: LISA, name: null, admin: false, box: null }, 'function']]);
assert.deepEqual(agentPage({ data: [remy], isStale: true, isFetching: true, isFetchedAfterMount: false }), SKELETON);
assert.deepEqual(agentPage({ data: [remy], isStale: true, isFetching: false, isPaused: true, isFetchedAfterMount: false }), SKELETON);
assert.deepEqual(agentPage({ data: [remy], isStale: false, isFetching: false, isFetchedAfterMount: false }), ['StateBlock:This agent is gone']);
for (const [who, admin] of [['admin', true], ['member', false]]) {
  role = who;
  assert.deepEqual(render(undefined, { agent: LISA }), ['PageHeader', 'ConnectorSummarySkeleton', 'RulesSkeleton']);
  const reset = admin ? [true, { connector: undefined, agentId: LISA }] : undefined;
  assert.deepEqual([head(), got.ConnectorSummarySkeleton, got.RulesSkeleton], [[crumbs({ label: 'Connector', pending: 64 }), { width: 64 }, true, { connector: { name: 'Connector' }, name: 'Agent' }, { size: 56 }, reset], { held: true }, { admin }]);
}
role = 'admin';
const down = new Error('Metro is down.');
for (const data of [undefined, [remy]]) {
  assert.deepEqual(agentPage({ data, error: down }), ['ErrorState:Could not load this agent']);
  assert.deepEqual([got.ErrorState.text, got.ErrorState.onRetry], ['Metro is down.', listed.refetch]);
}
for (const isFetching of [false, true]) {
  assert.deepEqual(agentPage({ data: [remy], isStale: true, isFetching }), ['StateBlock:This agent is gone']);
  assert.deepEqual([got.StateBlock.icon, got.StateBlock.text, got.StateBlock.action.label], ['robot', 'It is not in this organization any more.', 'Back to Gmail']);
}
assert.deepEqual(agentPage({ data: [lisa, remy], isFetching: true, isFetchedAfterMount: false }), ['PageHeader', 'ConnectorSummary', 'AgentRules']);
assert.deepEqual([got.PageHeader.title, got.ConnectorSummary.remote, got.AgentRules.name, got.AgentRules.box, rulesAt()], ['Lisa', false, 'Lisa', null, [[2, 1]]]);
assert.deepEqual(agentPage({ data: [lisa, remy] }, remy.id), ['PageHeader', 'ConnectorSummary', 'AgentRules']);
assert.deepEqual([got.PageHeader.title, got.ConnectorSummary.remote, got.AgentRules.name], ['Remy', true, 'Remy']);
`;

const parts = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
let tools, servers, texts = [], bars = [], groups = [], rows = [], headers = [], favicons = [], items = [], lists = [], errors = [];
const wrap = ({ children }) => createElement('div', null, children);
const ConnectorFaviconSkeleton = () => null, EditableTitle = () => null, EditableTitleSkeleton = () => null;
mock.module('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: () => null }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/tabs', () => ({ Tabs: () => null }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(props); return createElement('span', null, props.children); } }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ border: 'gray' }) }));
mock.module('./src/components/ConnectorFavicon.js', () => ({ ConnectorFavicon: (props) => { favicons.push(props); return null; }, ConnectorFaviconSkeleton }));
mock.module('./src/components/Modal.js', () => ({ Modal: wrap }));
mock.module('./src/components/connectors/AgentFace.js', () => ({ AgentFace: () => null, AgentFaceSkeleton: () => null, SummaryLine: () => null }));
mock.module('./src/components/shell/section-crumbs.js', () => ({ useSectionCrumbs: (id, label) => [{ label: 'Connectors', href: \`#/\${id}\` }, { label }] }));
mock.module('./src/components/ui/EditableTitle.js', () => ({ EditableTitle, EditableTitleSkeleton }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: (props) => { errors.push(props); return null; } }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props); return wrap(props); }, Groups: wrap, Rows: wrap }));
mock.module('./src/components/ui/Item.js', () => ({ Item: (props) => { items.push(props); return null; }, ItemSkeleton: (props) => { rows.push(props); return null; } }));
mock.module('./src/components/ui/PageHeader.js', () => ({ PageHeader: (props) => { headers.push(props); return createElement('div', null, props.leading, props.subtitle); } }));
mock.module('./src/components/ui/RowsSkeleton.js', () => ({ RowsSkeleton: (props) => { lists.push(props); return null; } }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: wrap, SkeletonText: (props) => { bars.push(props); return null; }, SkeletonBlock: () => null }));
mock.module('./src/lib/agent-rows.js', () => ({ useAgentRows: (list) => list.map((server) => ({ server, name: server.name, line: { text: 'Online', pending: false, dot: null } })) }));
mock.module('./src/lib/connector-rules.js', () => ({ explorerTools: () => [] }));
mock.module('./src/lib/connector-summary.js', () => ({ agentRuleSummary: () => ({}) }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => false }));
mock.module('./src/lib/nav.js', () => ({ go: () => undefined }));
mock.module('./src/lib/org-connector-queries.js', () => ({ refreshOrgConnectors: () => Promise.resolve(), useOrgConnectorToolsQuery: () => tools }));
mock.module('./src/lib/queries.js', () => ({ queryError: (err) => err.message, useServersQuery: () => servers }));
const { ConnectorHeader, ConnectorHeaderSkeleton } = await import('./src/components/connectors/ConnectorHeader.tsx');
const { ConnectorAgentsSkeleton, useAddAgent } = await import('./src/components/connectors/ConnectorAgents.tsx');
const mail = api.toOrgConnector({ id: 'connMail001', name: 'Gmail', url: 'https://mcp.gmail.piston.box/mcp', auth: 'oauth', signIn: 'connected', agents: [{ id: 'agntLisa001' }, { id: 'agntRemy001' }] });
const draw = (element) => {
  texts = []; bars = []; groups = []; rows = []; headers = []; favicons = []; items = []; lists = []; errors = [];
  return renderToStaticMarkup(element);
};
const subtitle = (connector, state) => {
  tools = state;
  return draw(createElement(ConnectorHeader, { connector, tab: 'tools', admin: true }));
};
const HOST = 'mcp.gmail.piston.box';
const CRUMBS = [{ label: 'Connectors', href: '#/connectors' }, { label: 'Gmail' }];
const LOADING = { data: undefined, isPending: true, fetchStatus: 'fetching' };
const answered = (data) => ({ data, isPending: false, fetchStatus: 'idle' });
for (const state of [LOADING, { ...LOADING, fetchStatus: 'paused' }]) {
  assert.equal(subtitle(mail, state), '<div></div>');
  assert.deepEqual([bars, texts.length], [[{ size: 'xs', sample: \`Signed in · 12 tools · \${HOST}\`, numberOfLines: 2 }], 0]);
}
assert.equal(subtitle(mail, answered([{ name: 'read' }, { name: 'send' }, { name: 'list' }])), \`<div><span><span>Signed in</span> · 3 tools · \${HOST}</span></div>\`);
assert.deepEqual([bars.length, texts.map((text) => [text.size, text.color, text.numberOfLines])], [0, [['xs', 'secondary', 2], ['xs', 'success', undefined]]]);
assert.deepEqual([headers[0].crumbs, headers[0].title.type, Object.keys(headers[0].title.props), headers[0].title.props.value, favicons, headers[0].tabs.props], [CRUMBS, EditableTitle, ['value', 'label', 'onRename'], 'Gmail', [{ name: 'Gmail', url: mail.url, size: 56 }], { id: 'connMail001', tab: 'tools' }]);
assert.equal(subtitle(mail, answered([{ name: 'read' }])), \`<div><span><span>Signed in</span> · 1 tool · \${HOST}</span></div>\`);
assert.equal(subtitle({ ...mail, signIn: 'disconnected' }, { data: undefined, isPending: true, fetchStatus: 'idle' }), \`<div><span><span>Signed out</span> · \${HOST}</span></div>\`);
assert.equal(subtitle(mail, { data: undefined, isPending: false, fetchStatus: 'idle', error: new Error('The provider is down.') }), \`<div><span><span>Signed in</span> · \${HOST}</span></div>\`);
assert.equal(bars.length, 0);
draw(createElement(ConnectorHeaderSkeleton, { id: 'connMail001', tab: 'agents', action: 'shapes' }));
assert.deepEqual([headers.length, headers[0].crumbs, headers[0].title.type, headers[0].title.props, headers[0].leading.type, headers[0].leading.props, headers[0].action, headers[0].tabs.props, favicons.length],
  [1, [{ label: 'Connectors', href: '#/connectors' }, { label: 'Connector', pending: 64 }], EditableTitleSkeleton, { width: 110 }, ConnectorFaviconSkeleton, { size: 56 }, 'shapes', { id: 'connMail001', tab: 'agents' }, 0]);
assert.deepEqual(bars, [{ size: 'xs', sample: 'Signed in · 12 tools · mcp.example.com', numberOfLines: 2 }]);
draw(createElement(ConnectorHeaderSkeleton, { id: 'connMail001', tab: 'agents', action: 'shapes', connector: { ...mail, auth: 'header', signIn: null } }));
assert.deepEqual([headers[0].crumbs, headers[0].title.type, headers[0].title.props, favicons, headers[0].action, headers[0].tabs.props, texts.length],
  [CRUMBS, EditableTitle, { value: 'Gmail', label: 'Rename Gmail' }, [{ name: 'Gmail', url: mail.url, size: 56 }], 'shapes', { id: 'connMail001', tab: 'agents' }, 0]);
assert.deepEqual(bars, [{ size: 'xs', sample: \`Key saved · 12 tools · \${HOST}\`, numberOfLines: 2 }]);
const NOTE = 'An agent can only be stricter than the organization. Open one to change its rules or remove Gmail from it.';
draw(createElement(ConnectorAgentsSkeleton, { connector: mail }));
assert.deepEqual([groups.map((group) => [group.label, group.note, group.wide]), rows.length, bars.length], [[['Agents', NOTE, true]], 2, 0]);
draw(createElement(ConnectorAgentsSkeleton, { connector: { ...mail, agents: [] } }));
assert.deepEqual([groups.map((group) => [group.label, group.note, group.wide]), rows.length, bars.length], [[['No agent has Gmail yet', undefined, true]], 0, 0]);
draw(createElement(ConnectorAgentsSkeleton, {}));
assert.deepEqual([groups.map((group) => [group.label, group.wide]), rows.length, groups[0].note.props], [[['Agents', true]], 3, { size: 'xs', sample: NOTE.replace('Gmail', 'Connector') }]);
const Adding = ({ connector }) => {
  const adding = useAddAgent(connector);
  const [asked, setAsked] = useState(false);
  if (!asked) {
    setAsked(true);
    adding.open();
  }
  return adding.modal;
};
const refetch = () => Promise.resolve();
const down = new Error('Metro is down.');
const [lisa, remy, tony] = ['Lisa', 'Remy', 'Tony'].map((name) => ({ id: \`agnt\${name}001\`, name }));
const modal = (state) => {
  servers = { error: null, refetch, ...state };
  draw(createElement(Adding, { connector: mail }));
  return [errors.map((error) => [error.title, error.text, error.onRetry]), lists.map((list) => [list.rows, list.title, list.subtitle]), items.map((item) => item.title), texts.map((text) => text.children)];
};
const INTRO = 'The agent gets Gmail with the rules of the organization.';
assert.deepEqual(modal({ data: undefined, error: down }), [[['Could not load the agents', 'Metro is down.', refetch]], [], [], [INTRO]]);
assert.deepEqual(modal({ data: undefined }), [[], [[3, 48, 112]], [], [INTRO]]);
assert.deepEqual(modal({ data: [lisa, remy] }), [[], [], [], [INTRO, 'Every agent has it already.']]);
for (const error of [null, down]) assert.deepEqual(modal({ data: [tony, lisa, remy], error }), [[], [], ['Tony'], [INTRO]]);
`;

const settings = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
let narrow = false, frames = [], columns = [], texts = [], groups = [], items = [], rows = [], blocks = [], bars = [], facts = [], copies = [], buttons = [];
const wrap = ({ children }) => createElement('div', null, children);
mock.module('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: (props) => { buttons.push(props.label); return null; } }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: (props) => { columns.push(props); return wrap(props); } }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: (props) => { frames.push(props); return wrap(props); } }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(props); return null; } }));
mock.module('./src/components/DeleteMenu.js', () => ({ ConfirmDialog: () => null, useConfirm: () => ({ show: () => undefined }) }));
mock.module('./src/components/NameModal.js', () => ({ NameModal: () => null }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props.label); return wrap(props); }, Groups: wrap }));
mock.module('./src/components/ui/Item.js', () => ({
  Item: (props) => { items.push(props); return createElement('div', null, props.trailing); },
  ItemSkeleton: (props) => { rows.push(props); return createElement('div', null, props.trailing); },
}));
mock.module('./src/components/ui/RoundButton.js', () => ({ RoundButton: () => null }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: wrap, SkeletonBlock: (props) => { blocks.push(props); return null; }, SkeletonText: (props) => { bars.push(props); return null; } }));
mock.module('./src/components/connectors/ConnectorAccount.js', () => ({ ConnectorFacts: (props) => { facts.push(props.connector); return null; }, KeyModal: () => null, SignInModal: () => null }));
mock.module('./src/components/connectors/CopyConnector.js', () => ({ CopyConnectorRow: (props) => { copies.push(props.connector); return null; } }));
mock.module('./src/lib/clipboard.js', () => ({ copyText: () => Promise.resolve(true) }));
mock.module('./src/lib/log.js', () => ({ logError: () => () => undefined }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => narrow }));
mock.module('./src/lib/nav.js', () => ({ go: () => undefined }));
mock.module('./src/lib/org-connector-queries.js', () => ({ refreshOrgConnectors: () => Promise.resolve() }));
const { ButtonSkeleton, ConnectorSettings, ConnectorSettingsSkeleton } = await import('./src/components/connectors/ConnectorSettings.tsx');
const draw = (type, props) => {
  frames = []; columns = []; texts = []; groups = []; items = []; rows = []; blocks = []; bars = []; facts = []; copies = []; buttons = [];
  renderToStaticMarkup(createElement(type, props));
};
const ROUND = { width: 40, height: 40, radius: 20 };
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const PILL = [40, { x: 17 }, 'center', 'center', { alignSelf: 'flex-start' }, FILL, { width: '100%', height: 40, radius: 20 }, 'sm', 1, true, false];
const rounds = () => blocks.filter((block) => block.width !== '100%');
const pills = () => {
  const labels = texts.filter((text) => text.color === 'transparent');
  const fills = blocks.filter((block) => block.width === '100%');
  return frames.map((frame, at) => [frame.height, frame.padding, frame.align, frame.justify, frame.style, columns[at].style, fills[at],
    labels[at].size, labels[at].numberOfLines, labels[at]['aria-hidden'], labels[at].selectable, labels[at].children]);
};
const notes = () => texts.filter((text) => text.color !== 'transparent').map((text) => [text.size, text.color, text.children]);
const lines = () => items.map((item) => [item.title, item.subtitle, item.value, item.chevron, item.danger === true, typeof item.onPress]);
draw(ButtonSkeleton, { label: 'Connected' });
assert.deepEqual([pills(), frames.length, columns.length, blocks.length, texts.length], [[[...PILL, 'Connected']], 1, 1, 1, 1]);
assert.deepEqual(Object.keys(frames[0]).sort(), ['align', 'children', 'height', 'justify', 'padding', 'style']);
const URL = 'https://mcp.gmail.piston.box/mcp';
const HINT = 'Where the tools come from';
const NAME_HINT = 'What agents and people see';
const MEMBER = 'Only an admin of the organization can change this connector.';
const REMOVE = ['Remove Gmail', 'Every agent loses its Gmail tools at once. You can add it again later.', undefined, false, true];
const mail = api.toOrgConnector({ id: 'connMail001', name: 'Gmail', url: URL, auth: 'oauth', signIn: 'connected', server: 'mcp.gmail.piston.box', verifiedAt: '2026-12-01T09:00:00.000Z', clientId: 'client0001' });
draw(ConnectorSettingsSkeleton, { connector: mail, admin: true });
assert.deepEqual(groups, ['Address', 'Sign-in', 'Name', 'Copy', 'Danger']);
assert.deepEqual(lines(), [[URL, HINT, undefined, false, false, 'undefined'], ['Name', NAME_HINT, 'Gmail', true, false, 'undefined'], [...REMOVE, 'undefined']]);
assert.deepEqual(rows.map((row) => [row.title, row.subtitle]), [[72, ['100%', '56%']]]);
assert.deepEqual([pills(), rounds(), copies, facts, bars, notes(), buttons], [[[...PILL, 'Sign in again']], [ROUND], [mail], [{ ...mail, verifiedAt: null, clientId: null }], [], [], []]);
draw(ConnectorSettingsSkeleton, { connector: mail, admin: false });
assert.deepEqual(groups, ['Address', 'Sign-in', 'Name']);
assert.deepEqual(lines(), [[URL, HINT, undefined, false, false, 'undefined'], ['Name', NAME_HINT, 'Gmail', false, false, 'undefined']]);
assert.deepEqual([rows.map((row) => [row.title, row.subtitle, row.trailing]), pills(), copies, facts, notes()], [[[72, 400, undefined]], [], [], [{ ...mail, verifiedAt: null, clientId: null }], [['xs', 'secondary', MEMBER]]]);
narrow = true;
draw(ConnectorSettingsSkeleton, { connector: mail, admin: false });
assert.deepEqual(rows.map((row) => row.subtitle), [['100%', '56%']]);
narrow = false;
const keyed = api.toOrgConnector({ id: 'connKey0001', name: 'Tracker', url: 'https://tracker.example/mcp', auth: 'header', header: 'X-Api-Key' });
draw(ConnectorSettingsSkeleton, { connector: keyed, admin: true });
assert.deepEqual([rows.length, items[1].title, items[1].subtitle, items[1].subtitleTone, items[1].chevron, pills()], [0, 'Key saved', 'Sent in the X-Api-Key header. Every agent uses it.', 'secondary', false, [[...PILL, 'Replace the key']]]);
draw(ConnectorSettingsSkeleton, {});
assert.deepEqual(groups, ['Address', 'Sign-in', 'Name']);
assert.deepEqual(rows.map((row) => [row.title, row.subtitleText, row.subtitle]), [[220, HINT, undefined], [72, undefined, 400]]);
assert.deepEqual([lines(), bars, rounds(), facts, copies, pills(), notes()], [[['Name', NAME_HINT, undefined, false, false, 'undefined']], [{ size: 'md', width: 76 }], [ROUND], [], [], [], []]);
draw(ConnectorSettingsSkeleton, { admin: false });
assert.deepEqual([groups, lines(), bars, notes()], [['Address', 'Sign-in', 'Name'], [['Name', NAME_HINT, undefined, false, false, 'undefined']], [{ size: 'md', width: 76 }], [['xs', 'secondary', MEMBER]]]);
draw(ConnectorSettingsSkeleton, { admin: true });
assert.deepEqual([groups, lines(), bars, notes(), copies, pills()], [['Address', 'Sign-in', 'Name'], [['Name', NAME_HINT, undefined, true, false, 'undefined']], [{ size: 'md', width: 76 }], [], [], []]);
draw(ConnectorSettings, { connector: mail, admin: true });
assert.deepEqual(groups, ['Address', 'Sign-in', 'Name', 'Copy', 'Danger']);
assert.deepEqual(items.map((item) => [item.title, typeof item.onPress]), [[URL, 'undefined'], ['Signed in', 'undefined'], ['Name', 'function'], ['Remove Gmail', 'function']]);
assert.deepEqual([buttons, copies, facts, rows, pills(), blocks], [['Sign in again'], [mail], [mail], [], [], []]);
draw(ConnectorSettings, { connector: mail, admin: false });
assert.deepEqual([groups, items.map((item) => [item.title, typeof item.onPress]), buttons, copies, notes()], [['Address', 'Sign-in', 'Name'], [[URL, 'undefined'], ['Signed in', 'undefined'], ['Name', 'undefined']], [], [], [['xs', 'secondary', MEMBER]]]);
`;

const explorer = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
let words = [], bars = [], tools;
const wrap = ({ children }) => createElement('div', null, children);
mock.module('react-native', () => ({ StyleSheet: { create: (styles) => styles, flatten: (styles) => (Array.isArray(styles) ? Object.assign({}, ...styles) : styles) }, View: wrap, Pressable: wrap }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/text-field', () => ({ SEARCH_INPUT_PROPS: {}, TextField: () => null }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { words.push(props.children); return null; } }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({}) }));
mock.module('./src/components/Icon.js', () => ({ Icon: () => null }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: () => null }));
mock.module('./src/components/ui/PermissionControl.js', () => ({ PermissionControl: () => null, PermissionControlSkeleton: () => null }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: wrap, SkeletonText: (props) => { bars.push(props); return null; } }));
mock.module('./src/components/ui/Layout.js', () => ({ Wide: wrap }));
mock.module('./src/components/connectors/ToolRow.js', () => ({ ToolRow: () => null, ToolRowSkeleton: () => null }));
mock.module('./src/components/connectors/ToolsSignIn.js', () => ({ ToolsSignIn: () => { words.push('ToolsSignIn'); return null; } }));
mock.module('./src/lib/org-connector-queries.js', () => ({ useOrgConnectorToolsQuery: () => tools }));
mock.module('./src/lib/queries.js', () => ({ queryError: (err) => err.message }));
mock.module('./src/lib/theme.js', () => ({ selectedColor: () => 'selected', shapeColor: () => 'shape' }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => false }));
const { ToolExplorer, ToolExplorerSkeleton } = await import('./src/components/connectors/ToolExplorer.tsx');
const draw = (type, props) => {
  words = []; bars = [];
  renderToStaticMarkup(createElement(type, props));
};
const COUNT = { size: 'md', width: 15 };
const GROUP_COUNT = { size: 'md', width: 24 };
const NOTES = ['Look things up. Changes nothing. Setting it sets all 12 tools.', 'Create, change, send or delete. Setting it sets all 12 tools.'].map((sample) => ({ size: 'xs', sample }));
const PLAIN = ['All', 'Read', 'Write', 'Read', 'Write'];
const CHANGED = ['All', 'Read', 'Write', 'Changed', 'Read', 'Write'];
const MEMBER = 'Only an admin of the organization can change these rules.';
draw(ToolExplorerSkeleton, {});
assert.deepEqual([words, bars], [PLAIN, [COUNT, COUNT, COUNT, GROUP_COUNT, NOTES[0], GROUP_COUNT, NOTES[1]]]);
const SCOPES = [
  [{ policy: { tools: { send: 'ask' } } }, CHANGED],
  [{ policy: { tools: { send: 'deny', list: 'allow' } } }, CHANGED],
  [{ policy: { tools: { send: 'allow' } } }, PLAIN],
  [{ policy: { read: 'deny', write: 'ask' } }, CHANGED],
  [{ policy: { write: 'ask' } }, CHANGED],
  [{ policy: { read: 'allow', write: 'allow' } }, PLAIN],
  [{ policy: { write: 'ask' }, organization: { write: 'ask' } }, PLAIN],
  [{ policy: { write: 'ask' }, organization: { write: 'deny' } }, PLAIN],
  [{ policy: { write: 'deny' }, organization: { write: 'ask' } }, CHANGED],
  [{ policy: { read: 'ask' }, organization: { tools: { send: 'deny' } } }, CHANGED],
  [{ policy: { tools: { send: 'deny' } }, organization: { write: 'ask' } }, CHANGED],
  [{ policy: { tools: { send: 'ask' } }, organization: { write: 'deny' } }, PLAIN],
  [{ policy: { tools: { send: 'ask' } }, organization: { tools: { send: 'ask' } } }, PLAIN],
  [{ policy: { tools: { send: 'ask' } }, organization: { tools: { send: 'allow' } } }, CHANGED],
];
for (const [scope, wanted] of SCOPES) {
  draw(ToolExplorerSkeleton, { scope });
  assert.deepEqual([words, bars.length], [wanted, wanted.length + 2]);
}
draw(ToolExplorerSkeleton, { editable: false });
assert.deepEqual(words, ['All', 'Read', 'Write', MEMBER, 'Read', 'Write']);
const mail = api.toOrgConnector({ id: 'connMail001', name: 'Gmail', url: 'https://mcp.gmail.piston.box/mcp', auth: 'oauth', signIn: 'connected' });
const save = () => Promise.resolve();
tools = { data: undefined, error: null, refetch: save };
draw(ToolExplorer, { connector: mail, scope: { policy: { tools: { send: 'ask' } } }, editable: false, save });
assert.deepEqual(words, ['All', 'Read', 'Write', 'Changed', MEMBER, 'Read', 'Write']);
draw(ToolExplorer, { connector: { ...mail, signIn: 'disconnected' }, scope: { policy: {} }, editable: true, save });
assert.deepEqual([words, bars], [['ToolsSignIn'], []]);
`;

const summary = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
let narrow = false, tools, shown = [];
mock.module('./src/components/ui/Summary.js', () => ({
  Summary: (props) => { shown.push(['Summary', props.segments.map((segment) => segment.text).join('')]); return null; },
  SummarySkeleton: (props) => { shown.push(['SummarySkeleton', props.sample ?? props.width]); return null; },
}));
mock.module('./src/lib/chat-approvals.js', () => ({ useChatApprovals: () => false }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => narrow }));
mock.module('./src/lib/org-connector-queries.js', () => ({ useOrgConnectorToolsQuery: () => tools }));
const { ConnectorSummary, ConnectorSummarySkeleton } = await import('./src/components/connectors/ConnectorSummary.tsx');
const draw = (type, props) => {
  shown = [];
  renderToStaticMarkup(createElement(type, props));
  return shown;
};
const LISA = 'agntLisa001';
const mail = api.toOrgConnector({ id: 'connMail001', name: 'Gmail', url: 'https://mcp.gmail.piston.box/mcp', auth: 'oauth', signIn: 'connected', agents: [{ id: LISA }] });
const facts = (connector) => ({ connector, agentId: LISA, name: 'Lisa', remote: false });
const READ = { name: 'read', title: 'Read', description: '', readOnly: true, destructive: false, openWorld: false, inputSchema: null };
assert.deepEqual(draw(ConnectorSummarySkeleton, {}), [['SummarySkeleton', [420]]]);
assert.deepEqual(draw(ConnectorSummarySkeleton, { held: false }), [['SummarySkeleton', [236]]]);
narrow = true;
assert.deepEqual(draw(ConnectorSummarySkeleton, {}), [['SummarySkeleton', ['100%', '58%']]]);
assert.deepEqual(draw(ConnectorSummarySkeleton, { held: false }), [['SummarySkeleton', [236]]]);
narrow = false;
for (const fetchStatus of ['fetching', 'paused']) {
  tools = { data: undefined, isPending: true, fetchStatus };
  assert.deepEqual(draw(ConnectorSummary, facts(mail)), [['SummarySkeleton', 'Lisa looks things up and makes changes freely.']]);
  assert.deepEqual(draw(ConnectorSummary, facts({ ...mail, agents: [] })), [['Summary', 'Lisa does not have Gmail.']]);
}
tools = { data: undefined, isPending: true, fetchStatus: 'idle' };
const [[kind, text]] = draw(ConnectorSummary, facts({ ...mail, signIn: 'disconnected' }));
assert.deepEqual([kind, text.startsWith('Signed out: Lisa cannot use Gmail until an admin signs in again.')], ['Summary', true]);
tools = { data: [READ], isPending: false, fetchStatus: 'idle' };
assert.deepEqual(draw(ConnectorSummary, facts(mail)), [['Summary', '1 tool. Lisa looks things up freely.']]);
tools = { data: undefined, isPending: false, fetchStatus: 'idle', error: new Error('The provider is down.') };
assert.deepEqual(draw(ConnectorSummary, facts(mail)).map(([name]) => name), ['Summary']);
`;

const own = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
const account = await import('@metro-labs/client/auth/account');
const daemon = await import('@metro-labs/client/auth/daemon');
let role = 'admin', connectors, page, got = {}, shown = [];
const seen = (name) => (props) => { got[name] = props; shown.push(['ErrorState', 'StateBlock'].includes(name) ? \`\${name}:\${props.title}\` : name); return null; };
const wrap = ({ children }) => createElement('div', null, children);
mock.module('@metro-labs/client/auth/account', () => ({ ...account, activeAccount: () => (role === null ? null : { role }) }));
mock.module('./src/components/agent/AgentDeepPage.js', () => ({ AgentDeepPage: (props) => { page = props; shown.push('AgentDeepPage'); return wrap(props); } }));
mock.module('./src/components/ConnectorFavicon.js', () => ({ ConnectorFavicon: seen('ConnectorFavicon'), ConnectorFaviconSkeleton: seen('ConnectorFaviconSkeleton') }));
mock.module('./src/components/TextLink.js', () => ({ TextLink: (props) => { got.TextLink = props; shown.push(\`TextLink:\${props.children}\`); return null; } }));
mock.module('./src/components/ui/ErrorState.js', () => ({ ErrorState: seen('ErrorState') }));
mock.module('./src/components/ui/PageHeader.js', () => ({ PageTitleSkeleton: seen('PageTitleSkeleton') }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: (props) => { shown.push('Skeleton'); return wrap(props); }, SkeletonText: seen('SkeletonText') }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: seen('StateBlock') }));
mock.module('./src/components/connectors/AgentRules.js', () => ({
  AgentRules: seen('AgentRules'), AgentSubtitleSkeleton: seen('AgentSubtitleSkeleton'), ResetRules: seen('ResetRules'), ResetRulesSkeleton: seen('ResetRulesSkeleton'), RulesSkeleton: seen('RulesSkeleton'),
  agentSubtitle: (connector, name) => \`\${connector.name} tools for \${name}.\`,
}));
mock.module('./src/components/connectors/ConnectorEvents.js', () => ({ useAgentBox: () => null }));
mock.module('./src/components/connectors/ConnectorSummary.js', () => ({ ConnectorSummary: seen('ConnectorSummary'), ConnectorSummarySkeleton: seen('ConnectorSummarySkeleton') }));
mock.module('./src/lib/agent-hooks.js', () => ({ useAgentName: () => 'Lisa' }));
mock.module('./src/lib/nav.js', () => ({ go: () => undefined }));
mock.module('./src/lib/org-connector-queries.js', () => ({ useConnectorScope: () => 1, useOrgConnectorsQuery: () => connectors }));
mock.module('./src/lib/queries.js', () => ({ queryError: (err, fallback) => err?.message ?? fallback }));
mock.module('./src/lib/title.js', () => ({ useDocumentTitle: () => undefined }));
const rules = await import('./src/components/connectors/AgentRules.js');
const favicon = await import('./src/components/ConnectorFavicon.js');
const header = await import('./src/components/ui/PageHeader.js');
const summary = await import('./src/components/connectors/ConnectorSummary.js');
const { AgentConnectorPage } = await import('./src/components/connectors/AgentConnectorPage.tsx');
const ID = 'connMail001';
const LISA = 'agntLisa001';
const mail = api.toOrgConnector({ id: ID, name: 'Gmail', url: 'https://mcp.gmail.piston.box', auth: 'oauth', signIn: 'connected', agents: [{ id: LISA }] });
const render = (state, props = {}) => {
  shown = []; got = {}; page = undefined;
  connectors = { data: undefined, error: null, refetch: () => Promise.resolve(), ...state };
  renderToStaticMarkup(createElement(AgentConnectorPage, { project: 'lisa', id: ID, ...props }));
  return shown;
};
const shape = (element) => (element === undefined ? undefined : [element.type, element.props]);
const face = () => [page.tab, page.trail, shape(page.title), shape(page.subtitle), shape(page.leading), shape(page.summary), shape(page.action)];
const LOADING = ['AgentDeepPage', 'RulesSkeleton', 'Skeleton', 'SkeletonText'];
for (const [who, admin] of [['admin', true], ['member', false], [null, false]]) {
  role = who;
  for (const [server, agentId] of [[{ id: LISA, host: 'lisa.example.ts.net' }, LISA], [null, 'lisa']]) {
    daemon.setCurrentServer(server);
    assert.deepEqual(render({}), LOADING);
    assert.deepEqual(face(), ['tools', [{ label: 'Connector', pending: 64 }], [header.PageTitleSkeleton, { width: 110 }], [rules.AgentSubtitleSkeleton, { connector: { name: 'Connector' }, name: 'Lisa' }],
      [favicon.ConnectorFaviconSkeleton, { size: 56 }], [summary.ConnectorSummarySkeleton, {}], admin ? [rules.ResetRulesSkeleton, { connector: undefined, agentId }] : undefined]);
    assert.deepEqual([got.RulesSkeleton, got.SkeletonText], [{ admin }, { size: 'md', sample: 'Open Connector in Connectors' }]);
  }
}
role = 'admin';
daemon.setCurrentServer({ id: LISA, host: 'lisa.example.ts.net' });
assert.deepEqual(render({}, { remote: true }), LOADING);
assert.equal(page.tab, 'home');
for (const admin of [true, false]) {
  assert.deepEqual(render({ data: { connectors: [mail], admin } }), ['AgentDeepPage', 'AgentRules', 'TextLink:Open Gmail in Connectors']);
  const { onRemoved, ...rest } = got.AgentRules;
  assert.deepEqual([page.trail, page.title, page.subtitle, shape(page.action), rest, typeof onRemoved], [[{ label: 'Gmail' }], 'Gmail', 'Gmail tools for Lisa.', admin ? [rules.ResetRules, { connector: mail, agentId: LISA }] : undefined,
    { connector: mail, agentId: LISA, name: 'Lisa', admin, box: null }, 'function']);
}
assert.deepEqual(render({ error: new Error('Metro is down.') }), ['AgentDeepPage', 'ErrorState:Could not load this connector']);
assert.deepEqual([page.trail, page.title, got.ErrorState.text], [[{ label: 'Connector' }], undefined, 'Metro is down.']);
assert.deepEqual(render({ data: { connectors: [], admin: true } }), ['AgentDeepPage', 'StateBlock:This connector is gone']);
assert.deepEqual(render({ data: { connectors: [mail], admin: true }, error: new Error('Metro is down.') }), ['AgentDeepPage', 'AgentRules', 'TextLink:Open Gmail in Connectors']);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 20_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test('a page that comes back from a sign-in reads nothing and says nothing about the connector until the sign-in is finished', () => {
  verify(page);
});

test('an agent page waits for the agent list, then shows the agent, an error with Retry, or that the agent is gone', () => {
  verify(agent);
});

test('the header line and the Access placeholder take their final shape from what is already known', () => {
  verify(parts);
});

test('a settings placeholder keeps the known address, name and sign-in kind, and button placeholders are the button frame', () => {
  verify(settings);
});

test('a tools placeholder takes its notes from samples and shows the Changed filter when the known rules change a tool', () => {
  verify(explorer);
});

test('an agent summary waits for the tool list it describes, so its text never changes in place', () => {
  verify(summary);
});

test('an agent\'s own connector page draws the rules placeholder for the session role, then the rules, an error or that the connector is gone', () => {
  verify(own);
});

test('a tool list read before the sign-in completed is never shown after it', async () => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
  const client = makeQueryClient(() => undefined);
  const before = { id: 'connMail001', verifiedAt: null };
  const after = { id: 'connMail001', verifiedAt: '2026-11-14T09:00:00.000Z' };
  let signedIn = false;
  const read = (connector: typeof before | typeof after): Promise<string[]> =>
    client.fetchQuery({ queryKey: toolsKey(connector), queryFn: () => (signedIn ? Promise.resolve(['read', 'send']) : Promise.reject(new Error('Sign in to this connector again to load its tools.'))), retry: false, staleTime: 60_000 });
  await expect(read(before)).rejects.toThrow('Sign in to this connector again');
  signedIn = true;
  expect(toolsKey(after)).not.toEqual(toolsKey(before));
  expect(client.getQueryState(toolsKey(after))).toBeUndefined();
  expect(await read(after)).toEqual(['read', 'send']);
});

test('a signed-out connector asks to connect instead of offering a retry that cannot work', () => {
  const refused = new HttpError('Sign in to this connector again to load its tools.', 424);
  const down = new HttpError('The provider could not return its tool list. Try again.', 503);
  expect(orgConnectorSignedOut({ auth: 'oauth', signIn: 'disconnected' })).toBe(true);
  expect(orgConnectorSignedOut({ auth: 'oauth', signIn: 'connected' })).toBe(false);
  expect(orgConnectorSignedOut({ auth: 'header', signIn: null })).toBe(false);
  expect(toolsNeedSignIn({ auth: 'oauth', signIn: 'disconnected' }, null)).toBe(true);
  expect(toolsNeedSignIn({ auth: 'oauth', signIn: 'connected' }, refused)).toBe(true);
  expect(toolsNeedSignIn({ auth: 'header', signIn: null }, refused)).toBe(true);
  expect(toolsNeedSignIn({ auth: 'oauth', signIn: 'connected' }, down)).toBe(false);
  expect(toolsNeedSignIn({ auth: 'oauth', signIn: 'connected' }, null)).toBe(false);
  expect(toolsNeedSignIn({ auth: 'none', signIn: null }, refused)).toBe(false);
});

test('a member is never told that no agent uses a connector, since theirs is not the whole list', () => {
  const connector = { auth: 'none', agents: [] } as unknown as Parameters<typeof connectorLine>[0];
  expect(connectorLine(connector, true)).toBe('No sign-in needed · No agent yet');
  expect(connectorLine(connector, false)).toBe('No sign-in needed');
});

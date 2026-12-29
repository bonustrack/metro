import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
const LISA = 'agntLisa001';
let groups = [], items = [], switches = [], skeletons = [], polls = [], people = [], saves = [];
let asked = [], dialogs = [], pressed = [];
let cards = { data: undefined, isLoading: false };
let save = () => Promise.resolve({});
const wrap = ({ children }) => createElement('div', null, children);
mock.module('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
mock.module('@stage-labs/kit/react-native/check-box', () => ({ CheckBox: (props) => { switches.push(props); return null; } }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: () => null }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ link: 'white' }) }));
mock.module('@metro-labs/client/api/org-connectors', () => ({ ...api, setConnectorAgentEvents: (...args) => { saves.push(args); return save(); } }));
mock.module('./src/components/Icon.js', () => ({ Icon: () => null }));
mock.module('./src/components/DeleteMenu.js', () => ({ ConfirmDialog: (props) => { dialogs.push(props); return null; }, useConfirm: (run) => ({ run, show: () => { pressed.push('show'); } }) }));
mock.module('./src/components/NameModal.js', () => ({ NameModal: () => null }));
mock.module('./src/components/chats/PersonRow.js', () => ({ PersonRow: (props) => { people.push(props); return null; } }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props); return wrap(props); } }));
mock.module('./src/components/ui/Item.js', () => ({ Item: (props) => { items.push(props); return createElement('div', null, props.trailing); }, ItemSkeleton: (props) => { skeletons.push(props.title); return null; } }));
const SwitchSkeleton = () => { skeletons.push('switch'); return null; };
const SkeletonText = () => null;
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: wrap, SkeletonText, SkeletonBlock: (props) => { skeletons.push(props); return null; }, SwitchSkeleton }));
mock.module('./src/lib/org-connector-queries.js', () => ({ refreshOrgConnectors: () => Promise.resolve(), useConnectorPeople: (...args) => { asked.push(args); return cards; }, useOrgConnectorsPoll: (every) => { polls.push(every); } }));
mock.module('./src/lib/queries.js', () => ({ queryError: (err) => err.message, useServerStatuses: () => [] }));
const { ConnectorEvents } = await import('./src/components/connectors/ConnectorEvents.tsx');
const OFFERED = [{ name: 'item.created', title: 'Item created', description: 'A new item was added.', sender: true }, { name: 'item.updated', title: 'Item updated', description: '', sender: false }];
const tracker = (agent, more = {}) => api.toOrgConnector({ id: 'connTrack01', name: 'Tracker', url: 'https://tracker.example', auth: 'header', events: OFFERED, agents: [{ id: LISA, senders: ['*'], ...agent }], ...more });
const BOX = { remote: false, version: null };
const render = (connector, props = {}) => {
  groups = []; items = []; switches = []; skeletons = []; polls = []; people = []; asked = []; dialogs = [];
  return renderToStaticMarkup(createElement(ConnectorEvents, { connector, agentId: LISA, name: 'Lisa', admin: true, box: BOX, ...props }));
};
const titles = () => items.map((item) => item.title);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
`;

const rows = `${fixture}
const active = tracker({ events: ['item.created'], subscriptions: [{ event: 'item.created', status: 'active' }] });
render(active);
assert.deepEqual(groups.map((group) => group.label), ['Events', 'Who can write']);
assert.equal(groups[0].note, 'Lisa is told when one of these happens in Tracker.');
assert.deepEqual(titles(), ['Item created', 'Item updated', 'Only these people', 'Anyone']);
assert.equal(items[0].subtitle, 'A new item was added. · item.created');
assert.equal(items[0].detail, 'Receiving');
assert.equal(items[1].detail, undefined);
assert.deepEqual(switches.map((one) => [one.displayStyle, one.value, one.disabled, one.name]), [['switch', true, false, 'Receive Item created'], ['switch', false, false, 'Receive Item updated']]);
assert.equal(skeletons.length, 0);
assert.deepEqual(polls, [null]);

let release;
save = () => new Promise((resolve) => { release = resolve; });
switches[1].onChange(true);
switches[0].onChange(false);
assert.deepEqual(saves, [['connTrack01', LISA, { events: ['item.created', 'item.updated'] }]]);
release({});
await tick();

render(tracker({ events: ['item.updated'] }));
assert.equal(items[1].detail, 'Setting up: Metro is asking Tracker to send these.');
assert.deepEqual(polls, [3000]);
assert.deepEqual(groups.map((group) => group.label), ['Events', 'Who can write']);

render(tracker({ events: ['item.created'], senders: ['lisa@example.org', '@example.com'] }));
assert.deepEqual(groups.map((group) => group.label), ['Events', 'Who can write', 'People']);
assert.deepEqual(people.map((row) => [row.person.id, row.person.approves]), [['lisa@example.org', null], ['@example.com', null]]);
assert.ok(titles().includes('Add a person'));

render(tracker({ events: ['item.created'], senders: [] }));
assert.deepEqual(groups.map((group) => [group.label, group.note]), [['Events', 'Lisa is told when one of these happens in Tracker.'], ['Who can write', 'Nobody can write yet. Add a person, or choose Anyone.'], ['People', undefined]]);
assert.equal(people.length, 0);

render(tracker({}));
assert.deepEqual(groups.map((group) => group.label), ['Events']);
assert.deepEqual(switches.map((one) => one.value), [false, false]);
assert.deepEqual(polls, [null]);
`;

const writers = `${fixture}
const open = { events: ['item.created'], senders: ['*'] };
render(tracker(open));
const press = (title) => items.find((item) => item.title === title).onPress();
press('Anyone');
assert.deepEqual([saves, pressed], [[], []]);
press('Only these people');
await tick();
assert.deepEqual(saves, [['connTrack01', LISA, { senders: [] }]]);
saves = [];
render(tracker({ ...open, senders: ['2522', '@example.com'] }));
assert.deepEqual(asked, [['connTrack01', LISA, ['2522']]]);
press('Only these people');
press('Anyone');
await tick();
assert.deepEqual([saves, pressed], [[], ['show']]);
assert.equal(dialogs[0].title, 'Let anyone write?');
await dialogs[0].confirming.run();
assert.deepEqual(saves, [['connTrack01', LISA, { senders: ['*'] }]]);
saves = [];
render(tracker({ ...open, senders: ['2522'] }));
people[0].onRemove();
await tick();
assert.deepEqual(saves, [['connTrack01', LISA, { senders: [] }]]);
cards = { data: undefined, isLoading: true };
render(tracker({ ...open, senders: ['2522'] }));
assert.deepEqual([people.length, skeletons.includes(140)], [0, true]);
cards = { data: [{ id: '2522', name: 'Ada', handle: '@ada' }], isLoading: false };
render(tracker({ ...open, senders: ['2522'] }));
assert.deepEqual([people[0].person.title, people[0].person.subtitle], ['Ada', '@ada · 2522']);
cards = { ...cards, isPlaceholderData: true };
render(tracker({ ...open, senders: ['2522', '77', '@example.com'] }));
assert.deepEqual([people.map((row) => row.person.title), skeletons.includes(140)], [['Ada', '@example.com'], true]);
render(tracker({}));
assert.deepEqual(asked, [['connTrack01', LISA, []]]);
`;

const locked = `${fixture}
const on = { events: ['item.created'], senders: ['lisa@example.org'], subscriptions: [{ event: 'item.created', status: 'active' }] };
render(tracker(on), { admin: false });
assert.equal(groups[0].note, 'Only an admin of the organization can change what Lisa receives.');
assert.deepEqual(switches.map((one) => [one.value, one.disabled]), [[true, true], [false, true]]);
assert.deepEqual(groups.map((group) => group.label), ['Events', 'Who can write']);
assert.deepEqual(titles().slice(2), ['lisa@example.org']);
assert.ok(items.every((item) => item.onPress === undefined));
assert.equal(people.length, 0);

render(tracker({}), { box: { remote: true, version: null } });
assert.equal(groups[0].note, 'Lisa has no server, so it cannot receive events, but it can still use the tools.');
assert.deepEqual(switches.map((one) => [one.value, one.disabled]), [[false, true], [false, true]]);
assert.deepEqual(groups.map((group) => group.label), ['Events']);
assert.deepEqual(polls, [null]);

render(tracker(on), { box: null });
assert.deepEqual([groups.map((group) => group.label), titles(), switches.length, polls], [['Events', 'Who can write', 'People'], ['Item created', 'Item updated', 'Only these people', 'Anyone', 'Add a person'], 0, [null]]);
assert.deepEqual(items.slice(0, 2).map((item) => [item.subtitle, item.detail, item.trailing.type]), [['A new item was added. · item.created', 'Receiving', SwitchSkeleton], ['item.updated', undefined, SwitchSkeleton]]);
assert.deepEqual(skeletons, ['switch', 'switch']);
assert.deepEqual([groups[0].note.type, groups[0].note.props], [SkeletonText, { size: 'xs', sample: 'Lisa is told when one of these happens in Tracker.' }]);
render(tracker(on), { box: null, admin: false });
assert.deepEqual([groups[0].note.type, groups[0].note.props, skeletons, switches.length], [SkeletonText, { size: 'xs', sample: 'Only an admin of the organization can change what Lisa receives.' }, ['switch', 'switch'], 0]);
render(tracker({ events: ['item.updated'] }), { box: null });
assert.deepEqual([items[1].detail, switches.length, skeletons.length, polls], ['Setting up: Metro is asking Tracker to send these.', 0, 2, [null]]);

render(tracker(on), { box: { remote: false, version: '0.1.0-beta.330' } });
assert.match(groups[0].note, /^Lisa is told when one of these happens in Tracker\\. Events wait on Metro's side, 7 days at most, until Lisa's Metro is updated to 0\\.1\\.0-beta\\.331 or later/);
assert.equal(items[0].detail, 'Receiving');
assert.deepEqual(switches.map((one) => one.disabled), [false, false]);
render(tracker(on), { box: { remote: false, version: '0.1.0-beta.331' } });
assert.equal(groups[0].note, 'Lisa is told when one of these happens in Tracker.');

assert.equal(render(tracker(on, { events: undefined })), '');
assert.equal(render(tracker({}, { events: [] })), '');
assert.equal(render(tracker(on), { agentId: 'agntOther01' }), '');
assert.equal(groups.length + items.length + skeletons.length, 0);
`;

const twin = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const api = await import('@metro-labs/client/api/org-connectors');
const LISA = 'agntLisa001';
let narrow = false;
let groups = [], items = [], rows = [], wrappers = [], explorers = [], waits = [], pills = [], bars = [], events = [], states = [], policies = [], trees = [];
const wrap = ({ children }) => createElement('div', null, children);
const ToolExplorer = (props) => { explorers.push(props); return null; };
const SwitchSkeleton = () => null;
const SkeletonText = (props) => { bars.push(props); return null; };
mock.module('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: () => null }));
mock.module('@metro-labs/client/api/org-connectors', () => ({ ...api, setOrgConnectorAgentPolicy: (...args) => { policies.push(args); return Promise.resolve({}); } }));
mock.module('./src/components/DeleteMenu.js', () => ({ ConfirmDialog: () => null, useConfirm: () => ({ show: () => undefined }) }));
mock.module('./src/components/ui/Group.js', () => ({ Group: (props) => { groups.push(props); return wrap(props); }, Groups: (props) => { trees.push(props.children); return wrap(props); } }));
mock.module('./src/components/ui/Item.js', () => ({ Item: (props) => { items.push(props); return null; }, ItemSkeleton: (props) => { rows.push(props); return null; } }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: (props) => { wrappers.push('Skeleton'); return wrap(props); }, SkeletonText, SwitchSkeleton }));
mock.module('./src/components/ui/StateBlock.js', () => ({ StateBlock: (props) => { states.push(['StateBlock', props]); return null; }, StateBlockSkeleton: (props) => { states.push(['StateBlockSkeleton', props]); return null; } }));
mock.module('./src/components/connectors/ConnectorEvents.js', () => ({ ConnectorEvents: (props) => { events.push(props); return null; } }));
mock.module('./src/components/connectors/ConnectorSettings.js', () => ({ ButtonSkeleton: (props) => { pills.push(props.label); return null; } }));
mock.module('./src/components/connectors/ToolExplorer.js', () => ({ ToolExplorer, ToolExplorerSkeleton: (props) => { waits.push(props); return null; } }));
mock.module('./src/lib/org-connector-queries.js', () => ({ refreshOrgConnectors: () => Promise.resolve() }));
mock.module('./src/lib/queries.js', () => ({ queryError: (err) => err.message }));
mock.module('./src/lib/log.js', () => ({ logError: () => () => undefined }));
mock.module('./src/lib/media.js', () => ({ useIsNarrow: () => narrow }));
const { AgentRules, AgentSubtitleSkeleton, ResetRulesSkeleton, RulesSkeleton } = await import('./src/components/connectors/AgentRules.tsx');
const draw = (type, props) => {
  groups = []; items = []; rows = []; wrappers = []; explorers = []; waits = []; pills = []; bars = []; events = []; states = []; trees = [];
  renderToStaticMarkup(createElement(type, props));
};
const OFFERED = [{ name: 'item.created', title: 'Item created', description: 'A new item was added.', sender: true }, { name: 'item.updated', title: 'Item updated', description: '', sender: false }];
const tracker = (agent, more = {}) => api.toOrgConnector({ id: 'connTrack01', name: 'Tracker', url: 'https://tracker.example', auth: 'header', events: OFFERED, policy: { write: 'ask' }, agents: agent === null ? [] : [{ id: LISA, senders: ['*'], ...agent }], ...more });
const on = { events: ['item.created'], subscriptions: [{ event: 'item.created', status: 'active' }], policy: { tools: { 'item.delete': 'deny' } } };
const held = tracker(on);
const skeleton = (connector, admin = true) => draw(AgentRules, { connector, agentId: LISA, name: null, admin, box: null, onRemoved: () => undefined });
const explorerAt = () => trees.map((children) => [children.length, children.findIndex((child) => child?.type === ToolExplorer)]);
const REMOVE = { title: 196, subtitle: 220 };
const RESET = 'Reset to the organization';

skeleton(tracker(null));
assert.deepEqual([states, groups.length + items.length + rows.length + explorers.length + pills.length], [[['StateBlockSkeleton', { icon: 'plug', title: 236, sample: 'Add it to give Agent these tools.' }]], 0]);
skeleton(tracker(null), false);
assert.deepEqual(states, [['StateBlockSkeleton', { icon: 'plug', title: 236, sample: 'An admin of the organization can add it.' }]]);

skeleton(held);
assert.deepEqual([groups.map((group) => group.label), groups[0].note.type === SkeletonText, groups[0].note.props], [['Events', 'Danger'], true, { size: 'xs', sample: 'Agent is told when one of these happens in Tracker.' }]);
assert.deepEqual(items.map((item) => [item.title, item.subtitle, item.detail, item.detailTone, item.detailLines, item.trailing.type === SwitchSkeleton]), [
  ['Item created', 'A new item was added. · item.created', 'Receiving', 'secondary', 2, true],
  ['Item updated', 'item.updated', undefined, undefined, 2, true],
]);
assert.deepEqual(explorers.map((explorer) => [explorer.connector, explorer.scope, explorer.editable, typeof explorer.save]), [[held, { policy: held.agents[0].policy, organization: held.policy }, true, 'function']]);
assert.deepEqual([rows, wrappers.length, events.length, states.length, pills.length, waits.length, explorerAt()], [[REMOVE], 2, 0, 0, 0, 0, [[4, 1]]]);
await explorers[0].save({ read: 'ask' });
assert.deepEqual(policies, [['connTrack01', LISA, { read: 'ask' }]]);

narrow = true;
skeleton(held);
assert.deepEqual([items.slice(2).map((item) => [item.title, item.subtitlePending, item.chevron, item.onPress]), rows], [[[RESET, true, false, undefined]], [REMOVE]]);
skeleton(tracker({ ...on, policy: {} }));
assert.deepEqual([items.length, rows], [2, [REMOVE]]);
narrow = false;

skeleton(held, false);
assert.deepEqual([groups.map((group) => group.label), groups[0].note.props.sample, explorers[0].editable, rows.length], [['Events'], 'Only an admin of the organization can change what Agent receives.', false, 0]);
skeleton(tracker(on, { events: undefined }));
assert.deepEqual([groups.map((group) => group.label), wrappers.length, explorers.length], [['Danger'], 1, 1]);
skeleton(tracker({ events: ['item.updated'] }));
assert.deepEqual(items.map((item) => item.detail), [undefined, 'Setting up: Metro is asking Tracker to send these.']);
skeleton(held);
assert.deepEqual(items.map((item) => item.subtitle), ['A new item was added. · item.created', 'item.updated']);

for (const [connector, wide, wanted] of [[held, true, [RESET]], [held, false, []], [tracker(null), true, []], [tracker({ policy: {} }), true, [RESET]], [undefined, true, [RESET]], [undefined, false, []]]) {
  narrow = !wide;
  draw(ResetRulesSkeleton, { connector, agentId: LISA });
  assert.deepEqual(pills, wanted);
}
for (const wide of [true, false]) {
  narrow = !wide;
  draw(RulesSkeleton, { admin: true });
  assert.deepEqual([waits, groups.map((group) => group.label), rows, items.length, wrappers.length, explorers.length], [[{ editable: true }], ['Danger'], [REMOVE], 0, 1, 0]);
  draw(RulesSkeleton, { admin: false });
  assert.deepEqual([waits, groups.length, rows.length, items.length, wrappers.length, explorers.length], [[{ editable: false }], 0, 0, 0, 0, 0]);
}
narrow = false;
draw(AgentSubtitleSkeleton, { connector: { name: 'Gmail' }, name: 'Agent' });
assert.deepEqual(bars, [{ size: 'xs', sample: 'Gmail tools for Agent. Agent can only be stricter than the organization.', numberOfLines: 2 }]);

const rules = (connector, admin) => draw(AgentRules, { connector, agentId: LISA, name: 'Lisa', admin, box: null, onRemoved: () => undefined });
rules(tracker(null), true);
assert.deepEqual(states.map(([kind, props]) => [kind, props.icon, props.title, props.text, props.action.label]), [['StateBlock', 'plug', 'Lisa does not have Tracker', 'Add it to give Lisa these tools.', 'Add Tracker']]);
rules(tracker(null), false);
assert.deepEqual(states.map(([kind, props]) => [kind, props.text, props.action]), [['StateBlock', 'An admin of the organization can add it.', undefined]]);
rules(held, true);
assert.deepEqual([events.map((props) => [props.name, props.admin, props.box]), groups.map((group) => group.label), items.map((item) => [item.title, item.subtitle, item.danger]), explorers[0].scope, explorers[0].editable, wrappers.length, explorerAt()],
  [[['Lisa', true, null]], ['Danger'], [['Remove Tracker from Lisa', 'Lisa loses these tools at once.', true]], { policy: held.agents[0].policy, organization: held.policy }, true, 0, [[4, 1]]]);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test('the Events group lists what the connector offers, shows each state and saves one change at a time', () => {
  verify(rows);
});

test('only a confirmed click opens the list to anyone, and people show by name once it is known', () => {
  verify(writers);
});

test('a member, an agent without a server, an unknown agent and an older api each get the honest version of the group', () => {
  verify(locked);
});

test('while the agent list loads, the agent rules draw what the connector row already says, and the tools keep their place when the name arrives', () => {
  verify(twin);
});

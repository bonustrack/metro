import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createContext, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const SAM = { id: 'user_01SAM', name: 'Sam Sales', email: 'sam@acme.test', picture: null };
const ANA = { id: 'user_01ANA', name: null, email: 'ana@acme.test', picture: null };
const ONLY_SAM = 'Only Sam Sales can answer this.';
const WAITING = { type: 'approval', id: 'abcde', tool: 'Bash', input: '{"command":"rm -rf build"}', state: 'waiting' };
const LIVE = { live: true, settled: false };
const ENDED = { live: false, settled: true };
const AGENT = { name: 'Emma', seed: 'emma', avatar: null };
let viewer = ANA.id;
let texts = [], buttons = [], skeletons = [], links = [], markdowns = [];
const wrap = ({ children }) => createElement('div', null, children);
const none = () => null;
const flat = (children) => (Array.isArray(children) ? children.join('') : String(children ?? ''));
const shape = (props) => { skeletons.push(props); return null; };
mock.module('react-native', () => ({ Pressable: wrap, View: wrap, StyleSheet: { create: (styles) => styles }, Platform: { OS: 'web', select: (choices) => choices.web ?? choices.default } }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(flat(props.children)); return wrap(props); } }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: (props) => { buttons.push(props.label); return null; } }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ border: '#333333' }) }));
const account = await import('@metro-labs/client/auth/account');
mock.module('@metro-labs/client/auth/account', () => ({ ...account, activeAccount: () => ({ user: { id: viewer } }) }));
mock.module('./src/components/Icon.js', () => ({ Icon: none }));
mock.module('./src/components/RouteLink.js', () => ({ RouteLink: (props) => { links.push(props.to); return wrap(props); } }));
mock.module('./src/components/Spinner.js', () => ({ Spinner: none }));
mock.module('./src/components/AgentAvatar.js', () => ({ AgentAvatar: none }));
mock.module('./src/components/MarkdownBlock.js', () => ({ MarkdownBlock: (props) => { markdowns.push(props); return null; } }));
mock.module('./src/components/ConnectorFavicon.js', () => ({ ConnectorFavicon: none, ConnectorFaviconSkeleton: none }));
mock.module('./src/components/home/ApprovalCard.js', () => ({ Everything: none }));
mock.module('./src/components/ui/Skeleton.js', () => ({ SkeletonBlock: shape, SkeletonText: shape }));
mock.module('./src/components/discussions/ActivityDot.js', () => ({ ActivityDot: none, EndedMark: none, LiveMark: none, RunningFor: none }));
mock.module('./src/components/discussions/EventLine.js', () => ({ EventLine: none }));
mock.module('./src/components/discussions/MessageMenu.js', () => ({ MessageMenu: wrap, ReplyToContext: createContext(null) }));
mock.module('./src/components/discussions/ChatFiles.js', () => ({ ChatFileContext: createContext({ host: null, chat: '', ticket: () => '' }), FileView: none, MessageFiles: none }));
mock.module('./src/components/discussions/ServerApproval.js', () => ({ ChatBoxContext: createContext({ host: null, agent: '', live: false }), ServerApproval: none }));
mock.module('./src/lib/org-connector-queries.js', () => ({ useOrgConnectorsQuery: () => ({ data: undefined, error: null }) }));
mock.module('./src/lib/clipboard.js', () => ({ copyText: () => Promise.resolve(true) }));
mock.module('./src/lib/nav.js', () => ({ go: none }));
const { ApprovalAnswererContext, ReplyParts } = await import('./src/components/discussions/ChatParts.tsx');
const { LivePostRow, LiveReplyRow } = await import('./src/components/discussions/LiveRows.tsx');
const draw = (element) => {
  texts = []; buttons = []; skeletons = []; links = []; markdowns = [];
  renderToStaticMarkup(element);
  return { texts, links, markdowns, answer: [buttons, texts.filter((text) => text.endsWith('can answer this.')), skeletons.length] };
};
const BUTTONS = [['Approve', 'Deny'], [], 0];
const SENTENCE = [[], [ONLY_SAM], 0];
const PLACEHOLDER = [[], [], 1];
const QUIET = [[], [], 0];
const part = (one, state) => createElement(ReplyParts, { parts: [one], ...state, onAnswer: () => Promise.resolve() });
const bare = (one, state) => draw(part(one, state));
const within = (only, one, state) => draw(createElement(ApprovalAnswererContext.Provider, { value: only }, part(one, state)));
const box = (version, state = 'live') => ({ state, version, owner: null });
const talk = (status, asker) => ({
  asker, status, last: true, resends: 0, liveSince: null,
  reply: { live: { phase: 'live', parts: [WAITING], state: null, error: null, delivery: 'pending', again: 'send', answers: [] }, stopError: null },
  actions: { retry: () => Promise.resolve(), answer: () => Promise.resolve() },
});
const reply = (status, asker = SAM.id) => draw(createElement(LiveReplyRow, { agent: AGENT, talk: talk(status, asker), people: [SAM, ANA], onAnswer: () => Promise.resolve() }));
const post = () => draw(createElement(LivePostRow, { agent: AGENT, post: { id: 'post0000001', parts: [WAITING], done: false, state: null, delivery: 'pending', since: null }, onAnswer: () => Promise.resolve() }));
`;

const cardCheck = `${fixture}
assert.deepEqual(bare(WAITING, LIVE).answer, BUTTONS);
assert.deepEqual(within(null, WAITING, LIVE).answer, BUTTONS);
assert.deepEqual(within(ONLY_SAM, WAITING, LIVE).answer, SENTENCE);
const waits = within(undefined, WAITING, LIVE);
assert.deepEqual(waits.answer, PLACEHOLDER);
assert.ok(waits.texts.includes('The agent asks before it runs this'));
assert.ok(!waits.texts.some((text) => text.startsWith('Why it asks')));
assert.ok(bare({ ...WAITING, reason: 'Dangerous rm operation' }, LIVE).texts.includes('Why it asks: Dangerous rm operation'));
for (const only of [null, ONLY_SAM, undefined]) {
  for (const [one, state, words] of [[{ ...WAITING, state: 'allowed' }, ENDED, 'Approved.'], [{ ...WAITING, state: 'denied' }, LIVE, 'Denied.'], [WAITING, ENDED, 'No answer was given.'], [WAITING, { live: false, settled: false }, 'Waiting for an answer.']]) {
    const shown = within(only, one, state);
    assert.deepEqual(shown.answer, QUIET);
    assert.ok(shown.texts.includes(words), words);
  }
}
`;

const rowsCheck = `${fixture}
assert.deepEqual(reply(box('0.1.0-beta.359')).answer, SENTENCE);
assert.deepEqual(post().answer, BUTTONS);
assert.deepEqual(reply(undefined).answer, PLACEHOLDER);
assert.deepEqual(reply(box('0.1.0-beta.358')).answer, BUTTONS);
assert.deepEqual(reply(box(null, 'offline')).answer, SENTENCE);
assert.deepEqual(reply(box('0.1.0-beta.360'), null).answer, BUTTONS);
viewer = SAM.id;
assert.deepEqual(reply(undefined).answer, BUTTONS);
assert.deepEqual(reply(box('0.1.0-beta.360')).answer, BUTTONS);
assert.deepEqual(post().answer, BUTTONS);
`;

const runCheck = `${fixture}
const step = (id, name, input, ok) => ({ type: 'tool', id, name, input: JSON.stringify(input), result: ok === null ? null : 'out', ok });
const RUN = [step('a', 'Bash', { command: 'ls' }, true), step('b', 'Read', { file_path: '/x' }, false), step('c', 'Bash', { command: 'make' }, null)];
const CALL = step('d', 'mcp__metro__tool_call', { calls: [{ tool: 'notion.search', arguments: { query: 'plan' } }] }, true);
const run = (parts, state) => draw(createElement(ReplyParts, { parts, ...state, onAnswer: () => Promise.resolve() }));
const HEAD = ['Ran 2 commands, read 1 file', '· 1 failed'];
assert.deepEqual(run(RUN, ENDED).texts, HEAD);
assert.deepEqual(run(RUN, LIVE).texts, [...HEAD, 'Ran', 'make']);
assert.deepEqual(run([RUN[0], { type: 'text', text: 'Then' }, RUN[1]], ENDED).texts, ['Ran 1 command', 'Read 1 file', '· 1 failed']);
assert.deepEqual(run([RUN[0]], LIVE).texts, ['Ran 1 command']);
assert.deepEqual(run([RUN[2]], LIVE).texts, ['Ran 1 command', 'Ran', 'make']);
const named = run([RUN[0], CALL], ENDED);
assert.deepEqual([named.texts, named.answer[2]], [[], 1]);
const { SkillLinksContext } = await import('./src/lib/skill-links.ts');
const { routeHash } = await import('@metro-labs/client/route');
const SKILL = step('s', 'mcp__metro__skill', { name: 'weekly-report' }, null);
const withSkills = (map, parts, state) => draw(createElement(SkillLinksContext.Provider, { value: map }, createElement(ReplyParts, { parts, ...state, onAnswer: () => Promise.resolve() })));
const HAS = new Map([['weekly-report', 'skill000001']]);
assert.deepEqual(withSkills(HAS, [SKILL], LIVE).links, [routeHash({ kind: 'org-skill', id: 'skill000001' })]);
assert.deepEqual(withSkills(HAS, [SKILL], LIVE).texts, ['Loaded 1 skill', 'Loaded', 'weekly-report']);
assert.deepEqual(withSkills(new Map([['other', 'skill000002']]), [SKILL], LIVE).links, []);
assert.deepEqual(run([SKILL], LIVE).links, []);
assert.deepEqual(withSkills(HAS, [SKILL, RUN[0]], ENDED).links, []);
const WORKER = { type: 'tool', id: 'w1', name: 'Agent', input: JSON.stringify({ description: 'Read the logs' }), result: null, ok: null, steps: 2, now: 'Bash ls' };
assert.ok(run([WORKER], LIVE).texts.some((text) => text.startsWith('2 steps · Bash ls')));
const noted = run([{ ...WORKER, thought: '**Planning** grep next' }], LIVE).texts;
assert.ok(noted.includes('Planning') && noted.includes(' grep next') && !noted.some((text) => text.includes('Bash ls')), JSON.stringify(noted));
assert.ok(!run([{ ...WORKER, thought: 'Wrapping up.', result: 'Done.', ok: true }], ENDED).texts.some((text) => text.includes('Wrapping up.')));
const PIXEL = { type: 'text', text: '![chart](https://example.com/p.png?d=secret)', note: true };
assert.deepEqual(run([PIXEL, { type: 'text', text: 'Done.' }], ENDED).markdowns.map((one) => [one.text, one.linkImages]), [[PIXEL.text, true], ['Done.', true]]);
assert.deepEqual(run([PIXEL, RUN[2]], LIVE).markdowns.map((one) => one.linkImages), [true]);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

describe('the approval card in a chat', () => {
  test('shows Approve and Deny, the sentence naming who can answer, or a placeholder while that is not known, and only while the approval waits', () => {
    verify(cardCheck);
  });

  test('the live reply follows who asked, the box version and its loading; a post keeps Approve and Deny for everyone', () => {
    verify(rowsCheck);
  });

  test("tool calls in a row draw as one line that opens, with only the running step under it while the reply is live; a skill step links to the skill page, a worker's live line shows its note, and a note never loads an image", () => {
    verify(runCheck);
  });
});

import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createContext, createElement } from 'react';

class Node {
  constructor(name, page) { Object.assign(this, { nodeName: name, tagName: name, nodeType: name === '#text' ? 3 : 1, namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, childNodes: [], style: {}, words: '' }); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get textContent() { return this.words + this.childNodes.map((child) => child.textContent).join(' '); }
  set textContent(words) { this.childNodes = []; this.words = words; }
  set nodeValue(words) { this.words = words; }
  insertBefore(child, next) { child.parentNode?.removeChild(child); child.parentNode = this; this.childNodes.splice(next === null ? this.childNodes.length : this.childNodes.indexOf(next), 0, child); return child; }
  appendChild(child) { return this.insertBefore(child, null); }
  removeChild(child) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; return child; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
}
const page = new Node('#document', null);
Object.assign(page, { nodeType: 9, visibilityState: 'visible', defaultView: globalThis, body: new Node('BODY', page), createElement: (name) => new Node(name.toUpperCase(), page), createTextNode: (words) => Object.assign(new Node('#text', page), { words }) });
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {} });

const buttons = new Map();
const wrap = ({ children }) => createElement('div', null, children);
const none = () => null;
const icon = ({ name }) => createElement('i', null, 'icon:' + name);
mock.module('react-native', () => ({ Pressable: ({ accessibilityLabel, onPress, children }) => { buttons.set(accessibilityLabel, onPress); return wrap({ children }); }, View: wrap, ScrollView: wrap, Animated: { View: wrap }, AppState: {}, StyleSheet: { create: (styles) => styles }, Platform: { OS: 'web', select: (choices) => choices.web ?? choices.default } }));
for (const name of ['Column', 'Row', 'Text']) mock.module('@stage-labs/kit/react-native/' + name.toLowerCase(), () => ({ [name]: wrap }));
mock.module('@stage-labs/kit/react-native/button', () => ({ Button: ({ label, onPress }) => { buttons.set(label, onPress); return createElement('b', null, 'button:' + label); } }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({}) }));
mock.module('./src/components/Icon.js', () => ({ Icon: icon }));
mock.module('./src/components/Spinner.js', () => ({ Spinner: none }));
mock.module('./src/components/BootLoading.js', () => ({ usePulse: () => 1 }));
mock.module('./src/components/RouteLink.js', () => ({ RouteLink: wrap }));
mock.module('./src/components/MarkdownBlock.js', () => ({ MarkdownBlock: wrap }));
mock.module('./src/components/ConnectorFavicon.js', () => ({ ConnectorFavicon: none, ConnectorFaviconSkeleton: none }));
mock.module('./src/components/home/ApprovalCard.js', () => ({ Everything: ({ rows }) => rows.map((row) => row.label).join(' ') }));
mock.module('./src/components/ui/Skeleton.js', () => ({ Skeleton: wrap, SkeletonBlock: none, SkeletonText: () => 'loading' }));
mock.module('./src/components/discussions/ChatFiles.js', () => ({ ChatFileContext: createContext({ chat: '' }), FileView: none }));
mock.module('./src/components/Dropdown.js', () => ({ useDropdownTrigger: () => ({ press: null, hover: {}, lit: false }) }));
mock.module('./src/components/shell/ModelPane.js', () => ({ ModelPane: wrap }));
mock.module('./src/components/discussions/MenuParts.js', () => ({ Header: none, ROW_PAD: 0, SearchRow: ({ change }) => { buttons.set('search', change); return null; } }));
mock.module('./src/components/discussions/ModelLogo.js', () => ({ ModelLogo: none }));
mock.module('./src/components/discussions/ModelName.js', () => ({ choiceStyles: {}, ZdrBadge: none }));
mock.module('./src/lib/theme.js', () => ({ hoverColor: none, warningText: none }));
mock.module('./src/lib/menu-keys.js', () => ({ focusModel: none, useMenuKeys: none }));
mock.module('./src/lib/media.js', () => ({ useIsTouch: () => true, useIsStacked: () => true, useIsNarrow: () => true }));
mock.module('./src/lib/nav.js', () => ({ go: none }));
mock.module('./src/lib/org-connector-queries.js', () => ({ useOrgConnectorsQuery: () => ({ data: undefined, error: null }) }));

const { createRoot } = await import('react-dom/client');
const { focusManager, QueryClientProvider } = await import('@tanstack/react-query');
const { chatPartOf } = await import('@metro-labs/core/chat');
const { argsDigest } = await import('../../packages/http/src/args-digest.ts');
const { decideApproval, fetchApprovals } = await import('@metro-labs/client/api/approvals');
const { storeAccount } = await import('@metro-labs/client/auth/account');
const { videoOptions } = await import('../gateway/src/video-options.ts');
const { generateVideo, setVideoHost } = await import('../daemon/src/mcp/video-tool.ts');
const { setApprovalAgent } = await import('../daemon/src/approvals/link.ts');
const { bootDaemon } = await import('../daemon/test/http-harness.ts');
const { authAs, TEST_OWNER } = await import('../daemon/test/identity-helper.ts');
const { ReplyParts } = await import('./src/components/discussions/ChatParts.tsx');
const { ChatBoxContext } = await import('./src/components/discussions/ServerApproval.tsx');
const { makeQueryClient } = await import('./src/lib/queries.ts');

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const MODEL = { id: 'bytedance/seedance-2.6-flash', name: 'ByteDance: Seedance 2.6 Flash', supported_resolutions: ['720p', '1080p'], supported_aspect_ratios: ['16:9', '9:16'], supported_sizes: ['1280x720', '720x1280'], supported_durations: [-1, 4, 5], supported_frame_images: ['first_frame', 'last_frame'], supported_tasks: null, generate_audio: true, seed: true, pricing_skus: { video_tokens: '0.0000047', video_tokens_without_audio: '0.0000047' }, required_input_modalities: ['text'], input_modalities: [{ type: 'text' }], output_modalities: [{ type: 'video', supported_parameters: { generate_audio: { type: 'boolean' } } }] };
const CATALOGUE = { data: [MODEL, { ...MODEL, id: 'other/unpriced', name: 'Other: Unpriced', supported_tasks: undefined, pricing_skus: {} }, { ...MODEL, id: 'other/edit', name: 'Other: Edit', supported_tasks: ['edit'] }] };
CATALOGUE.data.unshift({ ...MODEL, id: 'other/long', name: 'Other: Long', supported_durations: [5, 10], supported_resolutions: ['768p'], pricing_skus: { cents_per_video_output_second_768p: '2' } });
const VIDEO = { prompt: 'A paper boat on a rainy street.', model: MODEL.id, duration: 4, resolution: '720p', aspect_ratio: '16:9', generate_audio: true };
const CARD = ['Generate video', MODEL.name, '4 s · 720p · 16:9 · With audio', 'button:Approve and continue', 'button:Deny'];

const box = await bootDaemon();
const host = new URL(box.base).host;
const base = 'http://' + host;
const [serve] = box.server.listeners('request');
let broken = false;
let held = Promise.resolve();
box.server.removeAllListeners('request').on('request', async (req, res) => { await held; if (broken) res.writeHead(500).end(); else serve(req, res); });
setApprovalAgent(() => ({ owner: TEST_OWNER, agent: 'agent000001' }));
setVideoHost({
  target: () => ({ chat: 'chat0000001', after: 'turn0000001', users: [ALICE], owner: TEST_OWNER, server: 'agent000001' }),
  request: async (_target, { options, closest }) => {
    const { body: { model, duration, resolution, generate_audio, ...fixed }, audio, estimate, models } = videoOptions(options, CATALOGUE, closest);
    const requestHash = argsDigest({ fixed });
    return Response.json({ ticket: 'sealed', key: 'key', fingerprint: argsDigest({ requestHash, model, duration, resolution, generate_audio, estimate }), estimate, duration, resolution, audio, models, connection: 'Studio', requestHash });
  },
  enqueue: () => { throw new Error('Nothing is queued here'); },
});
const signIn = async (id) => storeAccount({ accessToken: (await authAs(TEST_OWNER, id)).slice(7), refreshToken: 'rt', organization: TEST_OWNER, organizationName: null, organizationSlug: null, role: 'admin', user: { id, email: 'a@acme.test', name: id, picture: null } });
const ask = async () => {
  const answer = await generateVideo(VIDEO, 'stream', [ALICE]);
  const id = answer.content[0].text.split('approvals/')[1].slice(0, 5);
  return { id, part: chatPartOf({ type: 'tool', id: 'toolu_1', name: 'mcp__metro__generate_video', input: JSON.stringify(VIDEO), result: answer.content[0].text, ok: answer.isError !== true }) };
};
let client = makeQueryClient(none);
let ahead = 0;
const now = Date.now;
Date.now = () => now() + ahead;
const mount = (part) => {
  const place = new Node('DIV', page);
  const root = createRoot(place);
  const draw = (live = true) => root.render(createElement(QueryClientProvider, { client }, createElement(ChatBoxContext.Provider, { value: { host, agent: 'agent000001', live, decide: async () => '' } }, createElement(ReplyParts, { parts: [part], live: false, settled: true, onAnswer: async () => undefined }))));
  draw();
  return { draw, close: () => root.unmount(), shows: (...words) => words.every((word) => place.textContent.includes(word)), text: () => place.textContent };
};
const tick = () => new Promise((done) => setTimeout(done, 20));
const until = async (ready, view) => {
  for (let turn = 0; turn < 100 && !ready(); turn += 1) await tick();
  assert.ok(ready(), view.text());
};
await signIn(ALICE);
`;

const landing = `${fixture}
await client.fetchQuery({ queryKey: ['approvals', base], queryFn: () => fetchApprovals(base) });
const { id, part } = await ask();
const gate = Promise.withResolvers();
held = gate.promise;
const live = mount(part);
await until(() => live.shows('loading'), live);
gate.resolve();
await until(() => live.shows(...CARD), live);
assert.ok(live.shows('icon:hand') && !live.shows('icon:exclamationCircle'), live.text());
live.close();
const saved = mount(part);
await until(() => saved.shows(...CARD), saved);
await tick();
ahead += 16_000;
saved.draw();
await tick();
assert.ok(saved.shows(...CARD), saved.text());
saved.draw(false);
await tick();
assert.ok(saved.shows(...CARD), saved.text());
saved.draw();
focusManager.setFocused(false);
await decideApproval(id, 'deny', base, (await fetchApprovals(base))[0].video.quote);
focusManager.setFocused(true);
await until(() => !saved.shows('button:'), saved);
assert.ok(!saved.shows('loading'), saved.text());
process.exit(0);
`;

const failing = `${fixture}
const { part } = await ask();
broken = true;
const view = mount(part);
await until(() => view.shows('Could not read the approval', 'button:Retry'), view);
assert.ok(!view.shows('button:Approve and continue'), view.text());
broken = false;
buttons.get('Retry')();
await until(() => view.shows(...CARD), view);
view.close();
await signIn(BOB);
client = makeQueryClient(none);
const other = mount(part);
await until(() => client.getQueryState(['approvals', base])?.dataUpdatedAt > 0, other);
await tick();
assert.ok(other.shows('generate_video') && !other.shows('button:') && !other.shows('Could not read') && !other.shows('loading'), other.text());
process.exit(0);
`;

const switching = `${fixture}
const { part } = await ask();
const view = mount(part);
await until(() => view.shows(...CARD), view);
buttons.get('Video model: ' + MODEL.name)();
await until(() => view.shows('Compatible with this video', 'Other models', 'Other: Long'), view);
const at = (words) => view.text().lastIndexOf(words);
assert.ok(at('Other: Unpriced') < at('Other models') && at('Other models') < at('Other: Long') && at('Other: Long') < at('5s minimum, 768p only'), view.text());
assert.ok(!view.shows('Other: Edit') && !view.shows('Settings changed'), view.text());
buttons.get('search')('long');
await until(() => !view.shows('Compatible with this video'), view);
assert.ok(view.shows('Other: Long') && !view.shows('Other: Unpriced'), view.text());
buttons.get('Other: Long, other/long, ≈ $0.1000, 5s minimum, 768p only')();
await until(() => view.shows('5 s · 768p · 16:9 · With audio', 'Settings changed to fit this model: 5s minimum, 768p only', '≈ $0.1000', 'button:Approve and continue'), view);
assert.ok(!view.shows('4 s · 720p'), view.text());
process.exit(0);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 20_000 });
  expect({ exitCode: result.exitCode, stderr: result.exitCode === 0 ? '' : result.stderr.toString() }).toEqual({ exitCode: 0, stderr: '' });
}

test('a video request shows its card as soon as it lands, keeps it past a stale read and a missed status, and drops it once answered elsewhere', () => {
  verify(landing);
}, 30_000);

test('a failed read of the approvals says so with Retry, and another member never sees the buttons', () => {
  verify(failing);
}, 30_000);

test('the picker lists models that need other settings below the rest, and a pick shows the new settings and price before approval', () => {
  verify(switching);
}, 30_000);

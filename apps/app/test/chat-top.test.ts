import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
let texts = [];
let workerCurrent = { id: 'w1', title: 'Inspect logs', agent: 'a1', state: 'done' };
const wrap = ({ children }) => createElement('div', null, children);
const none = () => null;
const flat = (children) => (Array.isArray(children) ? children.join('') : String(children ?? ''));
mock.module('react-native', () => ({
  Pressable: wrap,
  StyleSheet: { create: (styles) => styles, flatten: (styles) => styles },
  TextInput: none,
  View: wrap,
  Platform: { OS: 'web', select: (choices) => choices.web ?? choices.default },
  Dimensions: { get: () => ({ width: 1280, height: 800 }), addEventListener: () => ({ remove: () => undefined }) },
}));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/text', () => ({
  Text: (props) => {
    texts.push({ text: flat(props.children), size: props.size, color: props.color });
    return wrap(props);
  },
}));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({
  useKitPalette: () => ({ border: '#282a2d', link: '#ffffff', sub: '#7a7a7e', danger: '#eb4c5b', bg: '#0e0f10' }),
}));
mock.module('@stage-labs/kit/tokens', () => ({ FONT_SIZE: { xl: 20 }, fontName: { sans: 'Calibre-Medium' } }));
mock.module('./src/components/Icon.js', () => ({ Icon: none }));
mock.module('./src/components/RouteLink.js', () => ({ RouteLink: wrap }));
mock.module('./src/components/Spinner.js', () => ({ Spinner: none }));
mock.module('./src/components/Tip.js', () => ({ PassiveTip: wrap }));
mock.module('./src/components/shell/RailTip.js', () => ({ underTip: () => undefined }));
mock.module('./src/components/shell/TopBar.js', () => ({ InBar: ({ title, action }) => createElement('div', null, title, action), useBar: () => null, useInBar: () => false }));
mock.module('./src/components/ui/RoundButton.js', () => ({ RoundButton: none }));
mock.module('./src/components/discussions/ChatMenu.js', () => ({ ChatMenu: none, useRenameChat: () => undefined }));
mock.module('./src/components/discussions/WorkerPath.js', () => ({ useWorkerAt: () => ({ path: ['w1'], current: workerCurrent, parent: null, pending: false, subs: [], tokens: null }) }));
mock.module('./src/lib/nav.js', () => ({ go: () => undefined }));
mock.module('./src/lib/chat-side-view.js', () => ({ keepSideOpen: () => undefined, sideKeptOpen: () => false }));
const { TopBar } = await import('./src/components/discussions/ChatTop.tsx');
const baseChat = {
  id: 'chat0000001',
  agent: 'agent000001',
  title: 'feat(wesh): take WESH Studio to production for NEW DROP shorts',
  createdBy: 'user0000001',
  shared: 'private',
  orgAccess: 'write',
  public: false,
  access: 'write',
  members: [],
  readers: [],
  roles: [],
  roleSharing: false,
  guests: [],
  pinned: false,
  manage: true,
  share: true,
  activity: null,
  tags: { project: null, status: null, priority: null, labels: [] },
  createdAt: 0,
  updatedAt: 0,
};
const draw = (chat, worker = false) => {
  texts = [];
  renderToStaticMarkup(createElement(TopBar, { chat, worker, sideOpen: false, onSide: () => undefined }));
  return texts;
};
`;

const breadcrumbCheck = `${fixture}
assert.deepEqual(draw({ ...baseChat, tags: { ...baseChat.tags, project: 'WESH' } }), [
  { text: 'WESH', size: 'xl', color: 'secondary' },
  { text: '/', size: 'xl', color: 'secondary' },
  { text: baseChat.title, size: 'xl', color: undefined },
]);
assert.deepEqual(draw(baseChat), [
  { text: baseChat.title, size: 'xl', color: undefined },
]);
assert.deepEqual(draw({ ...baseChat, tags: { ...baseChat.tags, project: 'WESH' } }, true), [
  { text: 'Inspect logs', size: 'xl', color: undefined },
]);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

describe('chat top bar project breadcrumb', () => {
  test('shows the project name and slash in secondary color at the title font size when a project is set, and omits them otherwise or in worker view', () => {
    verify(breadcrumbCheck);
  });
});

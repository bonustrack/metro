import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const fixture = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const IMAGE = { id: 'file0000001', name: 'chart.png', type: 'image/png', size: 4_200_000 };
const VIDEO = { id: 'file0000002', name: 'demo.mp4', type: 'video/mp4', size: 9_000_000 };
const PDF = { id: 'file0000003', name: 'report.pdf', type: 'application/pdf', size: 120_000 };
const BROKEN = 'Could not load this image. Tap to try again.';
let texts = [], labels = [], reads = [], media = [], waits = [];
let answer = { data: undefined, error: null };
const wrap = ({ children }) => createElement('div', null, children);
const none = () => null;
const flat = (children) => (Array.isArray(children) ? children.join('') : String(children ?? ''));
mock.module('react-native', () => ({ Pressable: (props) => { labels.push(props.accessibilityLabel); return wrap({ children: props.children }); }, StyleSheet: { create: (styles) => styles, flatten: (styles) => styles }, Platform: { OS: 'web', select: (choices) => choices.web ?? choices.default } }));
mock.module('@stage-labs/kit/react-native/card', () => ({ Card: wrap }));
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/row', () => ({ Row: wrap }));
mock.module('@stage-labs/kit/react-native/image', () => ({ Image: none, getImageSize: () => Promise.resolve({ width: 4, height: 3 }) }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: (props) => { texts.push(flat(props.children)); return wrap(props); } }));
mock.module('@stage-labs/kit/react-native/theme-context', () => ({ useKitPalette: () => ({ border: '#333333', link: '#3366ff', sub: '#888888', danger: '#ff3333', bg: '#000000' }), useKitScheme: () => 'dark' }));
mock.module('@tanstack/react-query', () => ({ useQuery: (options) => { reads.push(options.enabled); return { ...answer, refetch: () => Promise.resolve() }; }, useQueryClient: () => ({ fetchQuery: () => Promise.reject(new Error('not read')) }) }));
mock.module('./src/components/discussions/ImageWait.js', () => ({ ImageWait: (props) => { waits.push(props.preview); return null; }, FadeIn: wrap, layerStyles: { fill: {} } }));
mock.module('./src/components/Icon.js', () => ({ Icon: none }));
mock.module('./src/components/Spinner.js', () => ({ Spinner: none }));
mock.module('./src/components/discussions/ImageViewer.js', () => ({ ImageViewer: none }));
mock.module('./src/components/discussions/ChatMedia.js', () => ({ VideoFile: (props) => { media.push(props.file.name); return null; }, AudioFile: (props) => { media.push(props.file.name); return null; } }));
mock.module('./src/lib/chat-file-view.js', () => ({ fetchHeld: () => Promise.reject(new Error('not read')), saveHeld: () => Promise.resolve(), useHeldUri: () => undefined }));
mock.module('./src/lib/chat-watch.js', () => ({ refuseWatch: none }));
mock.module('./src/lib/queries.js', () => ({ orgKey: (...key) => key, queryError: (_err, fallback) => fallback }));
mock.module('./src/lib/theme.js', () => ({ shapeColor: () => '#222222' }));
const { ChatFileContext, FileView } = await import('./src/components/discussions/ChatFiles.tsx');
const { fileLine } = await import('./src/lib/chat-files.ts');
const draw = (file, source) => {
  texts = []; labels = []; reads = []; media = [];
  const view = createElement(FileView, { file });
  renderToStaticMarkup(source === undefined ? view : createElement(ChatFileContext.Provider, { value: source }, view));
  return { texts, labels, reads, media };
};
const card = (file) => ({ texts: [file.name, fileLine(file)], labels: [file.name + ', ' + fileLine(file)], reads: [], media: [] });
const BOX = { host: 'emma.agents.metro.box', chat: 'chat0000001', ticket: () => 'ticket' };
`;

const publicCheck = `${fixture}
answer = { data: undefined, error: new Error('This agent has no server.') };
for (const file of [IMAGE, VIDEO, PDF]) assert.deepEqual(draw(file), card(file), file.name);
assert.deepEqual(draw(IMAGE, { ...BOX, host: null }), card(IMAGE));
assert.ok(!draw(IMAGE).texts.includes(BROKEN));
`;

const readerCheck = `${fixture}
assert.deepEqual(draw(IMAGE, BOX), { texts: [], labels: ['Open chart.png'], reads: [true], media: [] });
assert.deepEqual(draw(IMAGE, { ...BOX, host: null, waiting: true }), { texts: [], labels: ['Open chart.png'], reads: [false], media: [] });
assert.deepEqual(draw(VIDEO, BOX).media, ['demo.mp4']);
assert.deepEqual(draw(PDF, BOX), { texts: [PDF.name, fileLine(PDF)], labels: ['Download report.pdf'], reads: [], media: [] });
waits = [];
draw(IMAGE, BOX);
draw({ ...IMAGE, width: 40, height: 30, preview: 'data:image/png;base64,AAAA' }, BOX);
assert.deepEqual(waits, [undefined, 'data:image/png;base64,AAAA']);
answer = { data: undefined, error: new Error('Metro returned 500.') };
assert.deepEqual(draw(IMAGE, BOX).texts, [IMAGE.name, BROKEN]);
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

describe('files in a chat the page cannot read from the agent server', () => {
  test('a public reader sees each file as a still file card, its name and kind, never an image tile, a read or the could not load words', () => {
    verify(publicCheck);
  });

  test('a page that reads from the agent server keeps the image tile, its placeholder while the server version loads, and the broken tile after a failed read', () => {
    verify(readerCheck);
  });
});

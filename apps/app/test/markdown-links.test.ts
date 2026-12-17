import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const none = () => null;
mock.module('react-native', () => ({ Platform: { OS: 'web', select: (choices) => choices.default }, StyleSheet: { create: (styles) => styles, flatten: (style) => style }, Text: none, View: none, TouchableWithoutFeedback: none, Dimensions: { get: () => ({ width: 0, height: 0 }) }, Linking: { openURL: () => Promise.resolve() } }));
mock.module('react-native-fit-image', () => ({ default: none }));

const { linkingMarkdown } = await import('./src/lib/markdown-links.ts');
const html = (text) => linkingMarkdown().renderInline(text);

assert.equal(html('**Preview mode is live!** https://wesh-studio.netlify.app'), '<strong>Preview mode is live!</strong> <a href="https://wesh-studio.netlify.app">https://wesh-studio.netlify.app</a>');
assert.equal(html('Go to https://metro.box/#/a/b?x=1. Then (http://x.io/a_b).'), 'Go to <a href="https://metro.box/#/a/b?x=1">https://metro.box/#/a/b?x=1</a>. Then (<a href="http://x.io/a_b">http://x.io/a_b</a>).');
assert.ok(html('write to mailto:a@example.com').includes('<a href="mailto:a@example.com">'));

for (const text of ['see server.ts and README.md', 'open example.com or www.example.com', 'ask a@example.com']) assert.equal(html(text), text);

for (const text of ['javascript:alert(1)', '//evil.example/x', 'ftp://files.example/x', 'file:///etc/passwd', 'data:text/html,hi', '[x](javascript:alert(1))']) assert.ok(!html(text).includes('<a '), text);
assert.equal(html('\\u0060https://in.code\\u0060'), '<code>https://in.code</code>');
assert.equal(html('[here](https://a.example)'), '<a href="https://a.example">here</a>');
assert.equal(html('https://a.example/<b>"x"'), '<a href="https://a.example/">https://a.example/</a>&lt;b&gt;“x”');
`;

test('a bare web address in chat text becomes a link; a file name, a bare domain, code and a script address stay text', () => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], { cwd, env: { ...process.env }, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});

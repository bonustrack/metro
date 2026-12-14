import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const platform = process.env.TEST_PLATFORM;
const opened = [];
const routed = [];
mock.module('react-native', () => ({ Platform: { OS: platform } }));
mock.module('./src/lib/open.js', () => ({ openExternal: (url) => opened.push(url) }));
mock.module('./src/lib/nav.js', () => ({ goHash: (hash) => routed.push(hash) }));

const { outLinkProps, pageLinkProps } = await import('./src/lib/link-props.ts');

const click = (held = {}) => {
  const event = { defaultPrevented: false, preventDefault() { event.defaultPrevented = true; }, ...held };
  return event;
};

const out = outLinkProps('https://example.com/post');
const page = pageLinkProps('#/stage/memory');
if (platform === 'web') {
  assert.deepEqual(out, { href: 'https://example.com/post', hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } });
  assert.equal(page.href, '#/stage/memory');
  const plain = click();
  page.onPress(plain);
  assert.equal(plain.defaultPrevented, true);
  assert.deepEqual(routed, ['#/stage/memory']);
  for (const key of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
    const held = click({ [key]: true });
    page.onPress(held);
    assert.equal(held.defaultPrevented, false);
  }
  assert.deepEqual(routed, ['#/stage/memory']);
} else {
  assert.deepEqual(Object.keys(out), ['onPress']);
  out.onPress();
  assert.deepEqual(opened, ['https://example.com/post']);
  assert.deepEqual(Object.keys(page), ['onPress']);
  page.onPress();
  assert.deepEqual(routed, ['#/stage/memory']);
}
assert.deepEqual(opened, platform === 'web' ? [] : ['https://example.com/post']);
`;

test.each(['web', 'android'])('%s: a link in text is a real anchor on the web and a press on the phone', (platform) => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], {
    cwd,
    env: { ...process.env, TEST_PLATFORM: platform },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 10_000,
  });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});

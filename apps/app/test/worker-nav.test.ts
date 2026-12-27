import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const gone = [];
mock.module('./src/lib/nav.js', () => ({ go: (target) => { gone.push(target); } }));
const { HeldWorkerContext, useWorkerNav } = await import('./src/lib/worker-nav.ts');
const navOf = (chat, held) => {
  let nav;
  const Probe = () => { nav = useWorkerNav(chat); return null; };
  renderToStaticMarkup(createElement(HeldWorkerContext.Provider, { value: held }, createElement(Probe)));
  return nav;
};
const saved = navOf('chat0000001', null);
assert.match(saved.to('a1/b2'), /chat0000001/);
saved.open('a1');
assert.deepEqual(gone, [{ kind: 'chat', id: 'chat0000001', worker: 'a1' }]);
const opened = [];
const kept = navOf('secret00001', (worker) => { opened.push(worker); });
const press = kept.to('a1/b2');
assert.equal(typeof press, 'function');
press();
kept.open(undefined);
assert.deepEqual(opened, ['a1/b2', undefined]);
assert.equal(gone.length, 1);
`;

test('a worker opens by a link in a saved chat, and in memory with no address in a private one', () => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});

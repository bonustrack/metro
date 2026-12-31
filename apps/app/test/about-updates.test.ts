import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

function run(check: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', check], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

test('About checks the deployed web entry, not the age of the commit or other scripts', () => {
  run(`
    import assert from 'node:assert/strict';
    import { webUpdateAvailable } from './src/lib/web-update.js';
    const entry = '/_expo/static/js/web/entry-';
    const script = (hash) => '<script src="' + entry + hash + '.js" defer></script>';
    globalThis.document = { scripts: [{ src: '/other.js' }, { src: 'https://metro.box' + entry + 'abc123.js' }] };
    let page = script('abc123');
    let status = 200;
    globalThis.fetch = async (url, options) => {
      assert.equal(url, '/');
      assert.equal(options.cache, 'no-store');
      assert.ok(options.signal);
      return new Response(page, { status });
    };
    assert.equal(await webUpdateAvailable(), false);
    page = script('def456');
    assert.equal(await webUpdateAvailable(), true);
    status = 503;
    await assert.rejects(webUpdateAvailable(), /503/);
    status = 200;
    page = '<html>offline</html>';
    await assert.rejects(webUpdateAvailable(), /bundle/);
    page = script('def456');
    globalThis.document.scripts = [];
    await assert.rejects(webUpdateAvailable(), /bundle/);
  `);
});

test('About downloads on request, skips a pending download, and never restarts after a failed fetch', () => {
  run(`
    import assert from 'node:assert/strict';
    import { mock } from 'bun:test';
    mock.module('expo-application', () => ({ applicationId: 'box.metro' }));
    mock.module('react-native', () => ({ AppState: {} }));
    const calls = [];
    let available = false;
    let failed = '';
    mock.module('expo-updates', () => ({
      isEnabled: true,
      checkForUpdateAsync: async () => {
        if (failed === 'check') throw new Error('offline');
        return { isAvailable: available };
      },
      fetchUpdateAsync: async () => {
        calls.push('fetch');
        if (failed === 'fetch') throw new Error('download');
        return { isNew: available };
      },
      reloadAsync: async () => {
        calls.push('reload');
        if (failed === 'reload') throw new Error('restart');
      },
    }));
    const { appUpdateAvailable, applyAppUpdate } = await import('./src/lib/app-update.js');
    assert.equal(await appUpdateAvailable(), false);
    available = true;
    assert.equal(await appUpdateAvailable(), true);
    assert.deepEqual(calls, []);
    await applyAppUpdate(false);
    assert.deepEqual(calls.splice(0), ['fetch', 'reload']);
    await applyAppUpdate(true);
    assert.deepEqual(calls.splice(0), ['reload']);
    available = false;
    await assert.rejects(applyAppUpdate(false));
    failed = 'fetch';
    await assert.rejects(applyAppUpdate(false), /download/);
    assert.deepEqual(calls.splice(0), ['fetch', 'fetch']);
    failed = 'check';
    await assert.rejects(appUpdateAvailable(), /offline/);
    failed = 'reload';
    await assert.rejects(applyAppUpdate(true), /restart/);
  `);
});

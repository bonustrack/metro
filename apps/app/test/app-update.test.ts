import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const scene = JSON.parse(process.env.TEST_SCENE);
mock.module('expo-application', () => ({ applicationId: scene.devClient ? 'box.metro.dev' : 'box.metro' }));
const calls = [];
let listener = null;
let removed = false;
mock.module('react-native', () => ({
  AppState: { addEventListener: (_name, heard) => { listener = heard; return { remove: () => { removed = true; } }; } },
}));
mock.module('expo-updates', () => ({
  isEnabled: scene.enabled,
  checkForUpdateAsync: () => { calls.push('check'); return Promise.resolve({ isAvailable: scene.available }); },
  fetchUpdateAsync: () => { calls.push('fetch'); return Promise.resolve({ isNew: scene.isNew }); },
  reloadAsync: () => { calls.push('reload'); return Promise.resolve(); },
}));

const { followAppUpdates } = await import('./src/lib/app-update.js');
let clock = 0;
const stop = followAppUpdates(() => clock);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
for (const step of scene.steps) {
  clock = step.at;
  if (listener !== null) listener(step.state);
  await settle();
}
assert.deepEqual(calls, scene.calls);
assert.equal(listener !== null, scene.enabled && !scene.devClient);
stop();
assert.equal(removed, scene.enabled && !scene.devClient);
`;

interface Step {
  at: number;
  state: 'active' | 'background';
}

interface Scene {
  devClient?: boolean;
  enabled: boolean;
  available: boolean;
  isNew: boolean;
  steps: Step[];
  calls: string[];
}

const MINUTE = 60_000;
const leave = (at: number): Step => ({ at, state: 'background' });
const open = (at: number): Step => ({ at, state: 'active' });
const base: Scene = { enabled: true, available: true, isNew: true, steps: [], calls: [] };

const scenes: Record<string, Partial<Scene>> = {
  'Metro Dev cannot check even when Expo updates are enabled': { devClient: true, steps: [leave(MINUTE), open(10 * MINUTE)] },
  'a build without updates, like the dev client or the web, follows nothing': { enabled: false, steps: [leave(MINUTE), open(10 * MINUTE)] },
  'coming back soon after the start asks nothing': { steps: [leave(MINUTE), open(2 * MINUTE)] },
  'coming back five minutes after the last check downloads the update, and it is not applied while the person is there': { steps: [leave(MINUTE), open(6 * MINUTE), leave(7 * MINUTE), open(7 * MINUTE + 30_000)], calls: ['check', 'fetch'] },
  'a downloaded update is applied on coming back after a minute away, and nothing is asked again before': { steps: [leave(MINUTE), open(6 * MINUTE), leave(7 * MINUTE), open(9 * MINUTE)], calls: ['check', 'fetch', 'reload'] },
  'when nothing is new, nothing is downloaded or applied, and the next check waits five minutes': { available: false, steps: [leave(MINUTE), open(6 * MINUTE), leave(7 * MINUTE), open(9 * MINUTE), leave(10 * MINUTE), open(12 * MINUTE)], calls: ['check', 'check'] },
  'a download that brought nothing new applies nothing': { isNew: false, steps: [leave(MINUTE), open(6 * MINUTE), leave(7 * MINUTE), open(9 * MINUTE)], calls: ['check', 'fetch'] },
};

test.each(Object.entries(scenes))('%s', (_name, scene) => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], {
    cwd,
    env: { ...process.env, TEST_SCENE: JSON.stringify({ ...base, ...scene }) },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 10_000,
  });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});

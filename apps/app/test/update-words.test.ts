import { describe, expect, test } from 'bun:test';
import { installedWords } from '../src/components/MetroVersion.tsx';

describe('what the page says after Update', () => {
  test('a box that waits for the workers of its chats says so, and that a restart now stops them', () => {
    const base = { updated: true, version: '0.1.0-beta.352', restarting: false, waiting: false };
    expect(installedWords({ ...base, restarting: true })).toBe('Installed 0.1.0-beta.352. Metro is running this version.');
    expect(installedWords({ ...base, waiting: true })).toBe('Installed 0.1.0-beta.352. Metro restarts on it by itself once the workers of its chats are done, 6 hours at most. Restarting now stops those workers.');
    expect(installedWords(base)).toBe('Installed 0.1.0-beta.352. Restart Metro to run this version.');
    expect(installedWords({ ...base, updated: false })).toBeNull();
  });
});

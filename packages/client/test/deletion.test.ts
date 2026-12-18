import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { deleteServer, deletionLines, toDeletionView, type Deletable } from '../src/api/deletion.js';
import { installTestAccount } from './account-fixture.js';

const ANSWER = { deletable: true, name: 'throwaway-47', host: 'throwaway-47.agents.metro.box' };

const view = (): Deletable => {
  const read = toDeletionView(ANSWER);
  if (!read.deletable) throw new Error('expected a deletable view');
  return read;
};

describe('what the delete dialog shows', () => {
  test('an answer is read, a refusal keeps its reason, and an answer with no name is refused', () => {
    expect(view()).toEqual({ deletable: true, name: 'throwaway-47', owner: null });
    expect(toDeletionView({ ...ANSWER, instanceId: 'i-0b0c0000000000001', volumes: [] })).toEqual({ deletable: true, name: 'throwaway-47', owner: null });
    expect(toDeletionView({ deletable: false, reason: 'not yours' })).toEqual({ deletable: false, reason: 'not yours' });
    expect(() => toDeletionView({ deletable: true })).toThrow('unexpected');
    expect(() => toDeletionView(null)).toThrow('unexpected');
  });

  test('only the agent entry is removed, and the machine keeps running', () => {
    expect(deletionLines(view())).toEqual(['Only the agent entry is removed.', 'throwaway-47 leaves your agent list. The machine where it is hosted keeps running.']);
  });

  test('the operator dialog names the organization the agent belongs to', () => {
    const owned = toDeletionView({ ...ANSWER, owner: 'org_01CLIENT00000000', organizationName: 'Anderra' });
    if (!owned.deletable) throw new Error('expected a deletable view');
    expect(view().owner).toBeNull();
    expect(owned.owner).toEqual({ id: 'org_01CLIENT00000000', name: 'Anderra' });
    const lines = deletionLines(owned);
    expect(lines[0]).toBe('It belongs to the organization Anderra (org_01CLIENT00000000).');
    expect(lines).toContain('throwaway-47 leaves the agent list of that organization. The machine where it is hosted keeps running.');
    expect(deletionLines({ ...owned, owner: { id: 'org_01CLIENT00000000', name: null } })[0]).toBe('It belongs to the organization org_01CLIENT00000000.');
  });
});

describe('the confirm', () => {
  const realFetch = globalThis.fetch;
  beforeAll(() => {
    installTestAccount();
  });
  afterAll(() => {
    clearAccount();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test('sends only the name the dialog showed', async () => {
    const sent: { url: string; body: unknown }[] = [];
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init?.body)) });
      return Promise.resolve(new Response(JSON.stringify({ deleted: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }) as typeof fetch;
    await deleteServer('srv00000001', view(), 'admin');
    expect(sent).toEqual([{ url: expect.stringContaining('/api/admin/servers/srv00000001/deletion') as unknown as string, body: { name: 'throwaway-47' } }]);
  });
});

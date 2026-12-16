import { describe, expect, test } from 'bun:test';
import type { BoxServer, Server } from '@metro-labs/client/api/servers';
import { machineAt, machineIn, machineName, machinesOf, machineState, usedBy } from '../src/lib/machines.ts';

const box = (id: string, more: Partial<BoxServer> = {}): BoxServer => ({ kind: 'box', id, host: `metro-${id}.tail17c4f8.ts.net`, name: null, addedAt: '', instanceId: null, launchedAt: null, avatar: null, slug: null, machine: true, ...more });
const remote: Server = { kind: 'remote', id: 'remote00001', host: null, name: 'Desk', addedAt: '', instanceId: null, launchedAt: null, avatar: null, slug: null };

describe('a machine is the server of an agent that has one', () => {
  test('it is named after its node, never the whole address', () => {
    expect(machineName(box('a35pwb'))).toBe('metro-a35pwb');
    expect(machineName({ host: 'localhost:8420' })).toBe('localhost:8420');
    expect(usedBy(box('a35pwb', { name: 'Emma' }))).toBe('Used by Emma');
  });

  test('the list holds only the machines this person may see, and never an agent without a server', () => {
    const servers: Server[] = [box('one'), box('two', { machine: false }), remote];
    expect(machinesOf(servers).map((server) => server.id)).toEqual(['one']);
    expect(machineIn(servers, 'two')?.machine).toBe(false);
    expect(machineIn([box('one', { slug: 'emma' })], 'emma')?.id).toBe('one');
    expect(machineIn(servers, 'remote00001')).toBeUndefined();
    expect(machineIn(servers, 'nobody')).toBeUndefined();
  });

  test('its state says Online, Updating, Stopped or Offline, and nothing before the box answered', () => {
    expect(machineState(undefined)).toBeNull();
    expect(machineState('live')).toEqual({ text: 'Online', tone: 'success' });
    expect(machineState('updating')?.text).toBe('Updating');
    expect(machineState('stopped')).toEqual({ text: 'Stopped', tone: 'danger' });
    expect(machineState('offline')).toEqual({ text: 'Offline', tone: 'danger' });
  });

  test('a tab has its own address, the overview none', () => {
    expect(machineAt('one')).toEqual({ kind: 'machine', id: 'one' });
    expect(machineAt('one', 'access')).toEqual({ kind: 'machine', id: 'one', tab: 'access' });
  });
});

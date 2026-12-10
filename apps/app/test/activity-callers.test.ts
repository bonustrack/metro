import { describe, expect, test } from 'bun:test';
import { OWN_ACCESS, type ActivityCall } from '@metro-labs/client/api/connector-activity';
import type { Member } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import { callerChoices, callerFace, knownCaller, peopleById } from '../src/lib/activity-callers.ts';
import { emptyCalls } from '../src/lib/call-stats.ts';

const EMMA: Server = { kind: 'box', id: 'agent000001', name: 'Emma', host: 'emma.tail0000.ts.net', addedAt: '', instanceId: null, launchedAt: null, avatar: null, slug: 'emma' };
const SAM: Member = { membershipId: 'om_1', userId: 'user_01SAM', email: 'sam@acme.test', name: 'Sam Sales', picture: 'https://img.test/sam.png', role: 'member' };

const call = (patch: Partial<ActivityCall>): ActivityCall => ({
  id: 'call0000001', agent: EMMA.id, user: null, agentName: 'Emma (then)', connector: null, connectorKey: 'notion', connectorName: 'Notion', connectorUrl: null, tool: 'search', toolTitle: null, outcome: 'ok', ms: 1, at: 1, kind: 'call', ...patch,
});

describe('who made a connector call', () => {
  test('the chips offer every agent and people with their own access, once there is an agent', () => {
    expect(callerChoices([])).toEqual([]);
    expect(callerChoices([EMMA]).map((choice) => [choice.id, choice.label])).toEqual([[null, 'All'], [EMMA.id, 'Emma'], [OWN_ACCESS, 'Own access']]);
    expect(knownCaller(OWN_ACCESS, [])).toBe(true);
    expect(knownCaller(null, [])).toBe(true);
    expect(knownCaller(EMMA.id, [EMMA])).toBe(true);
    expect(knownCaller('agent000009', [EMMA])).toBe(false);
  });

  test("an agent's call shows the agent, a person's call the person with their picture", () => {
    const servers = new Map([[EMMA.id, EMMA]]);
    const people = peopleById([SAM]);
    expect(callerFace(call({}), servers, people)).toMatchObject({ name: 'Emma', seed: EMMA.host, server: EMMA, person: false });
    expect(callerFace(call({ agent: 'agent000009' }), servers, people)).toMatchObject({ name: 'Emma (then)', server: undefined, person: false });
    const own = call({ agent: null, user: SAM.userId, agentName: 'Sam (then)' });
    expect(callerFace(own, servers, people)).toEqual({ name: 'Sam Sales', seed: SAM.userId, src: SAM.picture, server: undefined, person: true });
    expect(callerFace(own, servers, peopleById([{ ...SAM, name: null }])).name).toBe('sam@acme.test');
    expect(callerFace(own, servers, new Map()).name).toBe('Sam (then)');
    expect(callerFace({ ...own, agentName: null }, servers, new Map()).name).toBe('Removed member');
  });

  test('an empty list of own calls says so', () => {
    expect(emptyCalls(null, OWN_ACCESS)).toContain("No calls from people's own access yet");
    expect(emptyCalls('notion', OWN_ACCESS)).toBe('No calls to this connector yet.');
  });
});

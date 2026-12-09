import { describe, expect, test } from 'bun:test';
import { combineConnectorPolicies, connectorPoliciesBlocked, connectorPolicyOf, effectiveConnectorPolicy, openestConnectorPolicy, type ConnectorPolicy } from '../src/connector-policy.js';

type Access = 'allow' | 'ask' | 'deny';
const RULES: Access[] = ['allow', 'ask', 'deny'];
const rules = [undefined, ...RULES];
const rank = (value: Access): number => RULES.indexOf(value);
const policy = (read: Access | undefined, write: Access | undefined, tool: Access | undefined): ConnectorPolicy => ({ ...(read === undefined ? {} : { read }), ...(write === undefined ? {} : { write }), ...(tool === undefined ? {} : { tools: { same: tool } }) });
const access = (value: ConnectorPolicy, group: 'read' | 'write'): Access => value.tools?.same ?? value[group] ?? 'allow';

describe('organization and agent policy layers', () => {
  test('all group and named combinations enforce each layer, then take the stricter rule', () => {
    for (const read of rules) for (const write of rules) for (const tool of rules) {
      const organization = policy(read, write, tool);
      for (const agentRead of rules) for (const agentWrite of rules) for (const agentTool of rules) {
        const agent = policy(agentRead, agentWrite, agentTool);
        const legacy = combineConnectorPolicies(organization, agent);
        for (const group of ['read', 'write'] as const) {
          const row = { policy: legacy, policyLayers: { organization, agent } };
          const effective = effectiveConnectorPolicy(row, { same: group });
          const expected = Math.max(rank(access(organization, group)), rank(access(agent, group)));
          expect(rank(access(effective, group))).toBe(expected);
          expect(rank(access(legacy, group))).toBeGreaterThanOrEqual(expected);
        }
        expect(access(effectiveConnectorPolicy({ policy: legacy, policyLayers: { organization, agent } }, {}), 'write'))
          .toBe(access(effectiveConnectorPolicy({ policy: legacy, policyLayers: { organization, agent } }, { same: 'write' }), 'write'));
      }
    }
  });

  test('a missing catalogue defaults to write without overriding named organization restrictions', () => {
    const row = { policy: {}, policyLayers: { organization: { read: 'allow', write: 'ask', tools: { remove: 'deny' } }, agent: { tools: { remove: 'allow', unseen: 'allow' } } } } as const;
    expect(effectiveConnectorPolicy(row, {})).toMatchObject({ tools: { remove: 'deny', unseen: 'ask' } });
    expect(effectiveConnectorPolicy({ policy: { write: 'deny' } }, {})).toEqual({ write: 'deny' });
  });

  test('named exceptions are not mistaken for a fully blocked connector before discovery', () => {
    const layers = { organization: { read: 'deny', write: 'deny', tools: { same: 'allow' } }, agent: { read: 'deny' } } as const;
    expect(connectorPoliciesBlocked(layers)).toBe(false);
    expect(connectorPoliciesBlocked({ ...layers, agent: { tools: { same: 'deny' } } })).toBe(true);
    expect(connectorPoliciesBlocked({ organization: { read: 'deny' }, agent: { write: 'deny' } })).toBe(true);
  });

  test('disjoint maximum policy maps remain deliverable without losing modern named rules', () => {
    const organization: ConnectorPolicy = { tools: Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`org_${i}`, 'ask'])) };
    const agent: ConnectorPolicy = { tools: Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`agent_${i}`, 'deny'])) };
    const legacy = combineConnectorPolicies(organization, agent);
    expect(connectorPolicyOf(legacy)).toEqual({ read: 'deny', write: 'deny' });
    const effective = effectiveConnectorPolicy({ policy: legacy, policyLayers: { organization, agent } }, {});
    expect(Object.keys(effective.tools ?? {})).toHaveLength(4000);
    expect(effective.tools?.org_0).toBe('ask');
    expect(effective.tools?.agent_1999).toBe('deny');
  });

  test('prototype-named tools use only own rules and otherwise inherit their real group', () => {
    for (const name of ['toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf']) {
      for (const floor of ['ask', 'deny'] as const) {
        const organization: ConnectorPolicy = { write: floor, tools: { other: 'allow' } };
        const agent: ConnectorPolicy = { tools: { [name]: 'allow' } };
        const row = { policy: {}, policyLayers: { organization, agent } };
        for (const groups of [{}, { [name]: 'write' as const }, Object.setPrototypeOf({}, { [name]: 'read' })]) {
          expect(effectiveConnectorPolicy(row, groups).tools?.[name]).toBe(floor);
        }
        expect(effectiveConnectorPolicy(row, { [name]: 'read' }).tools?.[name]).toBe('allow');
        expect(combineConnectorPolicies(organization, agent).tools?.[name]).toBe(floor);
      }
      expect(connectorPoliciesBlocked({ organization: { read: 'deny', write: 'deny', tools: { other: 'deny' } }, agent: { tools: { [name]: 'allow' } } })).toBe(true);
    }
  });

  test('invalid fields and prototype keys are refused rather than weakening permissions', () => {
    for (const value of [null, [], { write: 'block' }, { delete: 'ask' }, { tools: null }, { tools: { send: true } }, { tools: { constructor: 'allow' } }, JSON.parse('{"tools":{"__proto__":"deny"}}') as unknown, JSON.parse('{"tools":{"__proto__":"allow"}}') as unknown]) {
      expect(() => connectorPolicyOf(value)).toThrow();
    }
  });

  test('the combined policy never weakens a group, and named overrides cannot bypass an assignment', () => {
    expect(combineConnectorPolicies({}, {})).toEqual({});
    expect(combineConnectorPolicies({ read: 'deny', write: 'ask' }, { read: 'allow', write: 'allow' })).toEqual({ read: 'deny', write: 'ask' });
    expect(combineConnectorPolicies({ tools: { send: 'allow', list: 'ask' } }, { write: 'deny' })).toEqual({ read: 'allow', write: 'deny', tools: { send: 'deny', list: 'deny' } });
    expect(combineConnectorPolicies({ tools: { send: 'deny' } }, { tools: { send: 'allow', list: 'ask' } })).toEqual({ read: 'allow', write: 'allow', tools: { send: 'deny', list: 'ask' } });
  });

  test('a neutral layer keeps every group and named rule of the other exactly', () => {
    const policies: ConnectorPolicy[] = [{}, { write: 'deny', tools: { special: 'ask' } }, { read: 'deny', write: 'deny', tools: { special: 'allow' } }, { read: 'ask', tools: { fetch: 'deny', write: 'allow' } }];
    for (const value of policies) {
      expect(combineConnectorPolicies(value, {})).toEqual(value);
      expect(combineConnectorPolicies({}, value)).toEqual(value);
      expect(combineConnectorPolicies(value, { read: 'allow', write: 'allow' })).toEqual(value);
    }
    expect(combineConnectorPolicies({ write: 'deny', tools: { special: 'ask' } }, { tools: { special: 'deny' } }).tools?.special).toBe('deny');
  });
});

describe('the grants that reach a person', () => {
  test('per group the most open grant wins, then the organization rule stays stricter', () => {
    const some = [policy(undefined, undefined, undefined), policy('ask', 'deny', undefined), policy('deny', 'allow', 'ask'), policy('allow', 'ask', 'deny')];
    for (const organization of some) for (const first of some) for (const second of some) {
      for (const group of ['read', 'write'] as const) {
        const effective = effectiveConnectorPolicy({ policy: {}, policyLayers: { organization, agent: {}, people: [first, second] } }, { same: group });
        const expected = Math.max(rank(access(organization, group)), Math.min(rank(access(first, group)), rank(access(second, group))));
        expect(rank(access(effective, group))).toBe(expected);
      }
    }
  });

  test('no readable grant leaves nothing, and a connector every grant blocks is blocked', () => {
    expect(openestConnectorPolicy([], {})).toEqual({ read: 'deny', write: 'deny' });
    expect(connectorPoliciesBlocked({ organization: {}, agent: {}, people: [] })).toBe(true);
    expect(connectorPoliciesBlocked({ organization: {}, agent: {}, people: [{ read: 'deny', write: 'deny' }, { read: 'deny', write: 'deny', tools: { same: 'deny' } }] })).toBe(true);
    expect(connectorPoliciesBlocked({ organization: {}, agent: {}, people: [{ read: 'deny', write: 'deny' }, { read: 'deny', write: 'deny', tools: { same: 'ask' } }] })).toBe(false);
    expect(connectorPoliciesBlocked({ organization: { read: 'deny', write: 'deny' }, agent: {}, people: [{}] })).toBe(true);
  });
});

describe('the people a chat answers', () => {
  test("each asker's grants merge most open, then the askers, the agent and the organization take the stricter rule", () => {
    const some = [policy(undefined, undefined, undefined), policy('ask', 'deny', undefined), policy('deny', 'allow', 'ask'), policy('allow', 'ask', 'deny')];
    for (const agent of some) for (const first of some) for (const second of some) for (const third of some) {
      for (const group of ['read', 'write'] as const) {
        const layers = { organization: {}, agent, askers: [[first, second], [third]] };
        const effective = effectiveConnectorPolicy({ policy: {}, policyLayers: layers }, { same: group });
        const expected = Math.max(rank(access(agent, group)), Math.min(rank(access(first, group)), rank(access(second, group))), rank(access(third, group)));
        expect(rank(access(effective, group))).toBe(expected);
      }
    }
  });

  test('an Ask of one asker beats an Allow of the agent, and a connector one asker may not use at all is blocked', () => {
    const layers = { organization: {}, agent: {}, askers: [[{ write: 'ask' as const }], [{}]] };
    expect(effectiveConnectorPolicy({ policy: {}, policyLayers: layers }, { update: 'write' }).tools).toBeUndefined();
    expect(effectiveConnectorPolicy({ policy: {}, policyLayers: layers }, { update: 'write' }).write).toBe('ask');
    expect(connectorPoliciesBlocked({ organization: {}, agent: {}, askers: [[{}], [{ read: 'deny', write: 'deny' }]] })).toBe(true);
    expect(connectorPoliciesBlocked({ organization: {}, agent: {}, askers: [[{}], [{ read: 'deny', write: 'deny' }, { read: 'ask' }]] })).toBe(false);
  });
});

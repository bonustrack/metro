import { describe, expect, test } from 'bun:test';
import { toModelAlerts } from '../src/api/agent-alerts.js';

describe('the agent alerts api.metro.box answers', () => {
  test('keeps the model alerts it can read and skips any other kind or shape', () => {
    expect(
      toModelAlerts({
        alerts: [
          { agent: 'agentlisa01', kind: 'model', since: 1_800_000_000_000, reason: 'rate_limited', failures: 42 },
          { agent: 'agentrosa01', kind: 'channel', since: 1_800_000_000_000, reason: 'logged_out', failures: 1 },
          { agent: 'agentemma01', kind: 'model', since: 'yesterday', reason: 'refused', failures: 3 },
          'nonsense',
        ],
      }),
    ).toEqual([{ agent: 'agentlisa01', since: 1_800_000_000_000, reason: 'rate_limited', failures: 42 }]);
    expect(toModelAlerts({ alerts: [] })).toEqual([]);
    expect(() => toModelAlerts({ error: 'no' })).toThrow('unexpected');
  });
});

import { describe, expect, test } from 'bun:test';
import { mayAddAgent } from '../src/lib/new-agent.ts';

describe('who sees New agent', () => {
  test('only an admin of the organization: a member, an unknown role or no account does not', () => {
    expect(mayAddAgent('admin')).toBe(true);
    for (const role of ['member', '', null, undefined]) expect(mayAddAgent(role)).toBe(false);
  });
});

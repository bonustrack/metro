import { describe, expect, test } from 'bun:test';
import { runnerLine, runnerMessage, runnerSetupOf } from '../src/runner-link.ts';
import { chatSessionIdOf, codexThreadOf } from '../src/session-paths.ts';

const base = { model: null, models: [], mode: 'auto', prompt: null };

describe('the runner setup of a Codex chat', () => {
  test('carries the runtime, the model and the effort, and drops a malformed one', () => {
    const setup = (codex: unknown): unknown => runnerSetupOf(runnerMessage(runnerLine('setup', { ...base, codex })) ?? {});
    expect(setup({ runtime: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' }, effort: 'max' })).toEqual({ ...base, codex: { runtime: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' }, effort: 'max' } });
    expect(setup({ runtime: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' }, effort: 'huge' })).toEqual({ ...base, codex: { runtime: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' } } });
    for (const bad of [{ runtime: 'agy', pick: { connection: 'connCodex01', model: 'gpt-x' } }, { runtime: 'codex', pick: { connection: 'short', model: 'gpt-x' } }, 'codex']) expect(setup(bad)).toEqual(base);
  });
});

describe("a chat's session", () => {
  test('is a Claude Code session id or codex:<thread id>, nothing else', () => {
    expect(chatSessionIdOf('3f2a9c1e-aaaa-bbbb')).toBe('3f2a9c1e-aaaa-bbbb');
    expect(chatSessionIdOf('codex:019b2c3e-1111-7222-8333-944455556666')).toBe('codex:019b2c3e-1111-7222-8333-944455556666');
    expect(codexThreadOf('codex:019b2c3e-1111-7222-8333-944455556666')).toBe('019b2c3e-1111-7222-8333-944455556666');
    for (const bad of ['codex:', 'codex:../x', 'agy:3f2a9c1e-aaaa', 'codex:codex:3f2a9c1e-aaaa', '../x', null]) expect(chatSessionIdOf(bad)).toBeNull();
    expect(codexThreadOf('3f2a9c1e-aaaa-bbbb')).toBeNull();
  });
});

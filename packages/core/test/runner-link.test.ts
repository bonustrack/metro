import { describe, expect, test } from 'bun:test';
import { runnerLine, runnerMessage, runnerSetupOf } from '../src/runner-link.ts';
import { agySessionOf, chatSessionIdOf, codexThreadOf } from '../src/session-paths.ts';

const base = { model: null, models: [], mode: 'auto', prompt: null };

describe('the runner setup of a Codex or agy chat', () => {
  test('carries the runtime, the model and the effort, and drops a malformed one', () => {
    const setup = (runtime: unknown): unknown => runnerSetupOf(runnerMessage(runnerLine('setup', { ...base, runtime })) ?? {});
    expect(setup({ name: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' }, effort: 'max' })).toEqual({ ...base, runtime: { name: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' }, effort: 'max' } });
    expect(setup({ name: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' }, effort: 'huge' })).toEqual({ ...base, runtime: { name: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' } } });
    expect(setup({ name: 'agy', pick: { connection: 'connGemini1', model: 'gemini-4-neon-high' } })).toEqual({ ...base, runtime: { name: 'agy', pick: { connection: 'connGemini1', model: 'gemini-4-neon-high' } } });
    for (const bad of [{ name: 'claude', pick: { connection: 'connCodex01', model: 'gpt-x' } }, { name: 'codex', pick: { connection: 'short', model: 'gpt-x' } }, 'codex']) expect(setup(bad)).toEqual(base);
  });
});

describe("a chat's session", () => {
  test('is a Claude Code session id, codex:<thread id> or agy:<conversation id>, nothing else', () => {
    expect(chatSessionIdOf('3f2a9c1e-aaaa-bbbb')).toBe('3f2a9c1e-aaaa-bbbb');
    expect(chatSessionIdOf('codex:019b2c3e-1111-7222-8333-944455556666')).toBe('codex:019b2c3e-1111-7222-8333-944455556666');
    expect(chatSessionIdOf('agy:2f1e0d9c-aaaa-bbbb')).toBe('agy:2f1e0d9c-aaaa-bbbb');
    expect(codexThreadOf('codex:019b2c3e-1111-7222-8333-944455556666')).toBe('019b2c3e-1111-7222-8333-944455556666');
    expect(agySessionOf('agy:2f1e0d9c-aaaa-bbbb')).toBe('2f1e0d9c-aaaa-bbbb');
    for (const bad of ['codex:', 'codex:../x', 'agy:', 'agy:../x', 'gemini:3f2a9c1e-aaaa', 'codex:codex:3f2a9c1e-aaaa', 'agy:codex:3f2a9c1e-aaaa', '../x', null]) expect(chatSessionIdOf(bad)).toBeNull();
    expect(codexThreadOf('3f2a9c1e-aaaa-bbbb')).toBeNull();
    expect(agySessionOf('codex:3f2a9c1e-aaaa-bbbb')).toBeNull();
  });
});

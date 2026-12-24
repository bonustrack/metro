import { describe, expect, test } from 'bun:test';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { WORKER_PROMPT } from '@metro-labs/core/runner-agents';
import { allowedOnly, WorkerModels } from '../src/worker-models.ts';

const main = 'codex:gpt-6.3-astra';
const other = 'openrouter:qwen/Qwen4:free';
const claude = 'claude-sonnet-5-5';
const session = { applyFlagSettings: () => Promise.resolve() };

function launch(options: Options, name: string, model?: string, prompt?: string) {
  const hook = options.hooks?.PreToolUse?.find((entry) => entry.matcher === 'Agent|Task')?.hooks[0];
  if (hook === undefined) throw new Error('missing worker check');
  const input = { subagent_type: name, run_in_background: true, model, prompt };
  return hook({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'id', session_id: 's', transcript_path: '', cwd: '', tool_input: input }, 'id', { signal: AbortSignal.timeout(1000) });
}

describe('ready-made Gateway workers', () => {
  test('only advertises exact, allowed route choices, with the default worker prompt and no tool override', () => {
    const models = [main, other, claude, other, 'bedrock:us.anthropic.claude-3:0', 'routeway:vendor-v4:free', 'openrouter:google/gemini-3'];
    const options = new WorkerModels().register({ model: main }, [...models, 'gemini:gemini-4', 'sonnet', 'unknown:x', 'openrouter:bad\nname']);
    const definitions = Object.values(options.agents ?? {});
    expect(definitions.map((agent) => agent.model)).toEqual([...new Set(models.slice(1))]);
    for (const agent of definitions) {
      expect(allowedOnly(main, models).availableModels).toContain(agent.model);
      expect(agent).toEqual({ model: agent.model, description: `Worker on ${agent.model === claude ? `anthropic:${claude}` : agent.model}`, prompt: WORKER_PROMPT, effort: 'xhigh' });
    }
    expect(new WorkerModels().register({}, [other])).toEqual({});
    expect(new WorkerModels().register({ model: main }, [main])).toEqual({ model: main });
  });

  test('keeps names stable and distinct for the same slug and bounds the list like the runner link', () => {
    const models = [other, 'openrouter:qwen-qwen4-free', ...Array.from({ length: 35 }, (_, n) => `openrouter:${'x'.repeat(80)}-${String(n)}`)];
    const workers = new WorkerModels();
    const agents = workers.register({ model: main }, models).agents ?? {};
    expect(Object.keys(agents)).toHaveLength(32);
    for (const name of Object.keys(agents)) expect(name).toMatch(/^metro-[a-z0-9-]{1,58}$/);
    expect(workers.register({ model: main }, models.slice(0, 32).reverse()).agents).toEqual(agents);
    expect(allowedOnly(main, models).availableModels).not.toContain(models[32]);
  });

  test('registers one catalog type and checks its exact choice at every launch, including after a model change', async () => {
    const checked: string[] = [];
    const check = (id: string): Promise<string | null> => {
      checked.push(id);
      return Promise.resolve(id === other ? null : 'Model unavailable');
    };
    const workers = new WorkerModels();
    const options = workers.register({ model: main }, [], { check });
    const type = 'metro-model';
    expect(Object.keys(options.agents ?? {})).toEqual([type]);
    expect(allowedOnly(main).availableModels).toContain(options.agents?.[type]?.model);
    const task = `Metro model: ${other}\nResearch`;
    const denied = { hookSpecificOutput: { permissionDecision: 'deny' } };
    expect(await launch(options, type, undefined, task)).toMatchObject(denied);
    await workers.apply(session, main, []);
    expect(await launch(options, type, 'opus', task)).toMatchObject(denied);
    expect(await launch(options, type, undefined, `First line\n${task}`)).toMatchObject(denied);
    expect(await launch(options, type, undefined, task)).toEqual({});
    await workers.apply(session, claude, []);
    expect(await launch(options, type, undefined, task)).toEqual({});
    expect(await launch(options, type, undefined, `Metro model: ${main}\nTask`)).toMatchObject(denied);
    expect(checked).toEqual([other, other, main]);
  });

  test('refuses stale types, overrides and failed settings rather than letting the SDK substitute another model', async () => {
    const workers = new WorkerModels();
    const options = workers.register({ model: main }, [other]);
    const name = Object.keys(options.agents ?? {})[0] ?? '';
    const denied = { hookSpecificOutput: { permissionDecision: 'deny' } };
    expect(await launch(options, name)).toMatchObject(denied);
    await workers.apply(session, main, [other]);
    expect(await launch(options, name)).toEqual({});
    expect(await launch(options, name, 'opus')).toMatchObject(denied);
    expect(await launch(options, 'worker', 'opus')).toEqual({});
    await workers.apply(session, main, [claude]);
    expect(await launch(options, name)).toMatchObject(denied);
    await workers.apply(session, other, [main, other]);
    expect(await launch(options, name)).toMatchObject(denied);
    await workers.apply(session, main, [other]);
    expect(await launch(options, name)).toEqual({});
    await expect(workers.apply({ applyFlagSettings: () => Promise.reject(new Error('failed')) }, main, [other])).rejects.toThrow('failed');
    expect(await launch(options, name)).toMatchObject(denied);
  });
});

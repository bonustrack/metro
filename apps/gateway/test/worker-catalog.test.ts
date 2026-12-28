import { describe, expect, test } from 'bun:test';
import { makeConnection } from '../../../packages/inference/test/model-fixture.ts';
import { searchWorkers, workerRoutes, workerStart } from '../src/worker-catalog.ts';

const router = makeConnection('openrouter', { apiKey: 'standin' });
const listed = (id: string) => ({ id, name: id });
const models = Array.from({ length: 512 }, (_, index) => listed(`vendor/model-${String(index)}`));
const large = [{ connection: router, models, error: null }];

describe('the worker catalog', () => {
  test('pages a large list without dropping the tail, and accepts the exact final choice', () => {
    const choices: string[] = [];
    let offset: number | null = 0;
    while (offset !== null && choices.length <= models.length) {
      const page = searchWorkers(large, { offset });
      expect(page.matches.length).toBeLessThanOrEqual(20);
      if (offset > 0) expect(page.leaders).toEqual([]);
      expect(page.total).toBe(models.length);
      choices.push(...page.matches.map((row) => row.choice));
      offset = page.next;
    }
    expect(choices).toEqual(models.map((m) => `openrouter:${m.id}`));
    const choice = 'openrouter:vendor/model-511';
    expect(searchWorkers(large, { query: 'OpenRouter MODEL-511' }).matches.map((row) => row.choice)).toEqual([choice]);
    expect(workerRoutes(large, choice)).toEqual([{ connection: router, model: 'vendor/model-511' }]);
  });

  test('uses the selector families and version comparisons, prefers a full model, and keeps other versions searchable', () => {
    const ids = ['openai/gpt-6.3-mini', 'openai/gpt-6.2', 'openai/gpt-6.10', 'anthropic/claude-haiku-5-5', 'anthropic/claude-opus-5-5', 'qwen/Qwen4:free'];
    const catalog = [{ connection: router, models: ids.map(listed), error: null }];
    expect(searchWorkers(catalog, {}).leaders.map((row) => [row.family, row.id])).toEqual([
      ['GPT', 'openai/gpt-6.10'], ['Claude', 'anthropic/claude-opus-5-5'], ['Qwen', 'qwen/Qwen4:free'],
    ]);
    expect(searchWorkers(catalog, { query: 'GPT' }).total).toBe(3);
    expect(workerRoutes(catalog, 'openrouter:qwen/Qwen4:free')[0]?.model).toBe('qwen/Qwen4:free');
    expect(() => workerRoutes(catalog, 'openrouter:qwen/qwen4:free')).toThrow('No other model');
  });

  test('never offers a non-ZDR endpoint through a ZDR account; combines duplicates only for the same exact model', () => {
    const restricted = { ...router, id: 'restricted1', zdr: true };
    const both = [{ ...listed('a'), zdr: false }, { ...listed('b'), zdr: true }];
    const only = [{ connection: restricted, models: both, error: null }];
    expect(searchWorkers(only, {}).matches.map((row) => row.id)).toEqual(['b']);
    expect(() => workerRoutes(only, 'openrouter:a')).toThrow('No available account');
    const all = [...only, { connection: router, models: both, error: null }];
    expect(searchWorkers(all, {}).total).toBe(2);
    expect(workerRoutes(all, 'openrouter:a').map((r) => r.connection.id)).toEqual([router.id]);
    expect(workerRoutes(all, 'openrouter:b').map((r) => r.connection.id)).toEqual([restricted.id, router.id]);
  });

  test('offers Gemini only to an agent with a runner, with the program each model runs in', () => {
    const gemini = makeConnection('gemini', { gemini: { accessToken: 'standin', project: 'p' } });
    const catalog = [{ connection: gemini, models: [listed('gemini-4-neon')], error: null }, { connection: router, models: [listed('a')], error: null }];
    const choice = 'gemini:gemini-4-neon';
    expect(searchWorkers(catalog, { query: choice }).matches[0]?.unavailable).toContain('agy');
    expect(() => workerRoutes(catalog, choice)).toThrow('agy');
    const found = searchWorkers(catalog, { runtimes: ['agy', 'claude'] });
    expect(found.notes).toEqual([]);
    expect(found.matches.map((row) => [row.choice, row.unavailable, row.runtime])).toEqual([[choice, null, 'agy'], ['openrouter:a', null, 'claude']]);
    expect(searchWorkers(catalog, { runtimes: ['agy', 'codex'] }).matches.map((row) => row.choice)).toEqual([choice]);
    expect(workerStart(catalog, choice)).toEqual({ choice, connection: gemini.id, model: 'gemini-4-neon', runtime: 'agy' });
    expect(() => workerStart(catalog, 'gemini:unknown')).toThrow('cannot answer now');
  });
});

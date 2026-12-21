import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentFilesCache, readAgentFiles, type AgentFiles } from '../src/chat/runner-agent-files.ts';

const CLAUDE = mkdtempSync(join(tmpdir(), 'metro-agent-files-'));
const agents = join(CLAUDE, 'agents');
mkdirSync(agents);
writeFileSync(join(agents, 'worker.md'), '---\nname: worker\ndescription: Does the work.\neffort: xhigh\nhooks:\n  Stop: run.sh\n---\nYou are a worker.\n');
writeFileSync(join(agents, 'broken.md'), 'no front matter');
writeFileSync(join(agents, 'notes.txt'), '---\nname: notes\ndescription: x\n---\nGo.');
writeFileSync(join(CLAUDE, 'settings.json'), JSON.stringify({ env: { MAX_MCP_OUTPUT_TOKENS: '60000', NODE_OPTIONS: '--require /tmp/x.js' } }));

afterAll(() => {
  rmSync(CLAUDE, { recursive: true, force: true });
});

const ONE: AgentFiles = { agents: [{ name: 'a', description: 'x', prompt: 'p' }], env: {} };
const TWO: AgentFiles = { agents: [{ name: 'b', description: 'x', prompt: 'p' }], env: {} };

describe("the box's agent definitions for runner chats", () => {
  test("are read from the agent's Claude Code folder, plain fields only, with the allowed settings env", async () => {
    expect(await readAgentFiles(CLAUDE)).toEqual({ agents: [{ name: 'worker', description: 'Does the work.', prompt: 'You are a worker.', effort: 'xhigh' }], env: { MAX_MCP_OUTPUT_TOKENS: '60000' } });
    expect(await readAgentFiles(join(CLAUDE, 'missing'))).toEqual({ agents: [], env: {} });
    expect(await readAgentFiles(null)).toEqual({ agents: [], env: {} });
  });

  test('are read again at most once a minute, and a failed read keeps the last ones', async () => {
    let now = 0;
    const answers: (() => Promise<AgentFiles>)[] = [() => Promise.resolve(ONE), () => Promise.reject(new Error('down')), () => Promise.resolve(TWO)];
    let reads = 0;
    const cache = new AgentFilesCache(() => (answers[reads++] ?? (() => Promise.resolve(TWO)))(), () => now);
    expect(cache.current()).toEqual({ agents: [], env: {} });
    await cache.refresh();
    expect(cache.current()).toEqual(ONE);
    now = 59_000;
    await cache.refresh();
    expect(reads).toBe(1);
    now = 61_000;
    await cache.refresh();
    expect([reads, cache.current()]).toEqual([2, ONE]);
    now = 122_000;
    await cache.refresh();
    expect([reads, cache.current()]).toEqual([3, TWO]);
  });
});

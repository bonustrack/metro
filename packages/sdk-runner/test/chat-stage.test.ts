import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import type { SessionLine } from '../src/chat-lines.ts';
import type { ChatMetro, OpenMetro } from '../src/chat-metro.ts';
import { ChatSession } from '../src/chat-session.ts';
import { runnerConfig } from '../src/config.ts';
import type { OpenSession } from '../src/runner.ts';
import { projectFolder } from '../src/session-store.ts';
import type { Staged } from '../src/stage.ts';

const HOME = mkdtempSync(join(tmpdir(), 'metro-chat-stage-'));
const cfg = runnerConfig({ METRO_RUNNER_MCP_URL: 'http://127.0.0.1:8420/mcp', METRO_AGENT_KEY: 'mk_x', HOME }, '/');
const KEPT = 'kept-on-the-box-0001';
const GONE = 'pruned-from-box-0001';
const link: ChatMetro = { tools: { config: { type: 'sdk', name: 'metro', instance: null as never }, threads: { hooks: [] }, readOnly: () => false, changed: () => undefined }, call: () => Promise.reject(new Error('no computer')), close: () => undefined };
const ask = (resume: string | null) => ({ id: 'msg00000001', chat: null, messages: [{ prompt: 'hi', from: null, files: [], missing: [] }], resume, effort: null, model: null });

mkdirSync(join(cfg.claudeDir, 'projects', projectFolder(cfg.cwd)), { recursive: true });
writeFileSync(join(cfg.claudeDir, 'projects', projectFolder(cfg.cwd), `${KEPT}.jsonl`), '{}\n');

afterAll(() => {
  rmSync(HOME, { recursive: true, force: true });
});

async function start(staged: Staged, resume: string | null, metro: OpenMetro = () => Promise.resolve(link)): Promise<{ opened: Options | null; out: SessionLine[] }> {
  const out: SessionLine[] = [];
  let opened: Options | null = null;
  const open: OpenSession = ({ options }) => {
    opened = options;
    throw new Error('opened');
  };
  const session = new ChatSession((line) => out.push(line), open, undefined, undefined, () => Promise.resolve(''), () => Promise.resolve(staged), metro);
  await session.run(cfg, ask(resume)).catch(() => undefined);
  return { opened, out };
}

describe('a chat whose session Metro could not give back', () => {
  test('is refused rather than answered in a fresh session when its transcript is not on the box', async () => {
    const { opened, out } = await start('failed', GONE);
    expect(opened).toBeNull();
    expect(out).toContainEqual(expect.objectContaining({ t: 'done', state: 'error', error: expect.stringContaining('Send it again') }));
  });

  test('resumes from the box when its transcript is there, and starts fresh only when Metro answered it does not hold it whole', async () => {
    expect((await start('failed', KEPT)).opened?.resume).toBe(KEPT);
    const fresh = await start('ok', GONE);
    expect(fresh.opened).not.toBeNull();
    expect(fresh.opened?.resume).toBeUndefined();
    expect((await start('failed', null)).opened?.resume).toBeUndefined();
  });

  test("does not start without Metro's tools when its link to the daemon cannot open", async () => {
    const { opened } = await start('ok', null, () => Promise.reject(new Error('the daemon did not answer')));
    expect(opened).toBeNull();
  });
});

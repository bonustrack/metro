import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const MAIN = join(import.meta.dir, '..', 'src', 'chat-main.ts');

test('the Claude chat process answers every request to take a message back, and a stop says nothing about the one that is gone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'metro-chat-main-'));
  const metro = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 60, fetch: (req) => new Promise<Response>((resolve) => { req.signal.addEventListener('abort', () => { resolve(new Response()); }); }) });
  const env = { PATH: process.env.PATH ?? '', HOME: home, METRO_RUNNER_MCP_URL: `http://127.0.0.1:${String(metro.port)}/mcp`, METRO_AGENT_KEY: 'mrk_chat_main_test_key_0000000000000000000000' };
  const child = spawn(process.execPath, [MAIN], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  const lines: Record<string, unknown>[] = [];
  createInterface({ input: child.stdout }).on('line', (line) => { lines.push(JSON.parse(line) as Record<string, unknown>); });
  const gone = new Promise<void>((resolve) => { child.on('close', () => { resolve(); }); });
  const of = (t: string): Record<string, unknown>[] => lines.filter((line) => line.t === t);
  const send = (...sent: Record<string, unknown>[]): void => { child.stdin.write(sent.map((line) => `${JSON.stringify(line)}\n`).join('')); };
  const until = async (check: () => boolean): Promise<void> => {
    for (let i = 0; i < 1000 && !check(); i += 1) await Bun.sleep(10);
    if (!check()) throw new Error(`waited too long; lines: ${JSON.stringify(lines)}`);
  };
  try {
    send(...['msg00000001', 'msg00000002', 'msg00000003'].map((id) => ({ t: 'turn', id, prompt: 'Hello', from: { name: 'Alice', email: null } })));
    send({ t: 'drop' }, ...['msg00000002', 'msg00000002', 'msg00000001', 'nobody'].map((id) => ({ t: 'drop', id })));
    await until(() => of('dropped').length === 4);
    expect(of('took').map((line) => line.r)).toEqual(['msg00000001', 'msg00000002', 'msg00000003']);
    expect(of('dropped')).toEqual([
      { t: 'dropped', r: 'msg00000002', ok: true },
      { t: 'dropped', r: 'msg00000002', ok: false },
      { t: 'dropped', r: 'msg00000001', ok: false },
      { t: 'dropped', r: 'nobody', ok: false },
    ]);
    send({ t: 'stop' }, { t: 'end' });
    await until(() => of('done').length === 2);
    expect(of('done').map((line) => [line.r, line.state])).toEqual([['msg00000003', 'stopped'], ['msg00000001', 'stopped']]);
  } finally {
    child.kill('SIGKILL');
    await gone;
    await metro.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
}, 20_000);

import { describe, expect, test } from 'bun:test';
import { stageChat, stageForRun, stageUrl } from '../src/stage.ts';

const cfg = { mcpUrl: 'http://127.0.0.1:8420/mcp/', key: 'mk_x' };

describe('asking the daemon to fetch a session before it resumes', () => {
  test('posts what to fetch with the agent key to the daemon next to its MCP address', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    await stageForRun(cfg, { main: true }, (url, init) => {
      seen.push({ url, init });
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    expect(stageUrl(cfg.mcpUrl)).toBe('http://127.0.0.1:8420/mcp/sessions/stage');
    expect(seen[0]?.url).toBe('http://127.0.0.1:8420/mcp/sessions/stage');
    expect(seen[0]?.init.method).toBe('POST');
    expect(seen[0]?.init.headers).toMatchObject({ authorization: 'Bearer mk_x' });
    expect(seen[0]?.init.body).toBe('{"main":true}');
  });

  test('a refusal, an older daemon or a network failure never stops the session from starting', async () => {
    await expect(stageForRun(cfg, { session: 's1-000000' }, () => Promise.resolve(new Response('', { status: 404 })))).resolves.toBeUndefined();
    await expect(stageForRun(cfg, { session: 's1-000000' }, () => Promise.resolve(new Response('', { status: 503 })))).resolves.toBeUndefined();
    await expect(stageForRun(cfg, { session: 's1-000000' }, () => Promise.reject(new TypeError('fetch failed')))).resolves.toBeUndefined();
  });

  test('a chat with no session to resume asks for nothing', async () => {
    await expect(stageChat(cfg, null)).resolves.toBeUndefined();
  });
});

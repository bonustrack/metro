import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Screen } from '../src/models/claude-screen.ts';
import { ClaudeLogins, claudeProgram, signInLinkIn, stageOf, startSignIn, tokenIn, type ClaudeSignIn } from '../src/models/claude-signin.ts';
import type { Caller } from '../src/models/deps.ts';
import { auth, bearer, request, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { json, provider, startApi, type Api, type Provider } from './org-models-fixture.ts';

const TOKEN = `sk-ant-oat01-${'Cl4u_-'.repeat(16)}AA`;
const LINK = 'https://claude.com/cai/oauth/authorize?code=true&client_id=c&state=abc';
const GOOD = 'good-code_123#state.abc~x';
const COUNT = 'POST https://api.anthropic.com/v1/messages/count_tokens';
const ESC = '\\033';

const script = (body: string): string => `#!/bin/sh
if [ -n "$METRO_LEAK_CHECK" ]; then exit 3; fi
if [ -n "$(/bin/ls -A "$PATH")" ]; then exit 4; fi
printf '${ESC}[2K${ESC}[1GOpening${ESC}[1Cbrowser${ESC}[1Cto${ESC}[1Csign${ESC}[1Cin\\n'
printf 'https://evil.example/oauth/authorize?state=abc\\n'
printf '${ESC}]8;;${LINK}\\007${LINK}${ESC}]8;;\\007\\n'
printf 'Paste code here if prompted > '
read code
${body}
`;

const ANSWER = `if [ "$code" = "${GOOD}" ]; then printf '\\n${ESC}[33m${TOKEN}${ESC}[39m\\nStore this token securely.\\n'; exit 0; fi
printf '\\nOAuth error: Request failed with status code 400 Press Enter to retry.'
read again
exit 1`;

const LONG_GOOD = `${'A1b2C3d4E5'.repeat(9)}#${'s9T8u7V6w5'.repeat(4)}`;

const PASTE_AWARE = `process.stdin.setRawMode(true);
process.stdout.write(${JSON.stringify(`${LINK}\nPaste code here if prompted > `)});
let typed = '';
process.stdin.on('data', (chunk) => {
  const text = chunk.toString();
  if (text !== '\\r') {
    typed += text.split('\\r').join('');
    return;
  }
  process.stdout.write(typed === ${JSON.stringify(LONG_GOOD)} ? ${JSON.stringify(`\n${TOKEN}\nStore this token securely.\n`)} : ${JSON.stringify('\nOAuth error: Request failed with status code 400\n')});
});
`;

let dir = '';
const fake = (name: string, body: string): string[] => {
  const path = join(dir, name);
  writeFileSync(path, script(body));
  chmodSync(path, 0o755);
  return [path];
};
const plain = (name: string, body: string): string[] => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return [path];
};
const pasteAware = (): string[] => {
  const path = join(dir, 'paste-aware.ts');
  writeFileSync(path, PASTE_AWARE);
  return [process.execPath, path];
};
const homes = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith('metro-claude-signin-'));

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-claude-fake-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const manifest = (path: string): Record<string, Record<string, string> | undefined> => JSON.parse(readFileSync(join(import.meta.dir, path), 'utf8')) as Record<string, Record<string, string> | undefined>;

test('api.metro.box runs the Claude Code the boxes run: one SDK version in both places', () => {
  const pin = manifest('../../../packages/sdk-runner/package.json').dependencies?.['@anthropic-ai/claude-agent-sdk'];
  expect(manifest('../package.json').optionalDependencies).toEqual({
    '@anthropic-ai/claude-agent-sdk-darwin-arm64': pin,
    '@anthropic-ai/claude-agent-sdk-linux-x64': pin,
  });
  expect(claudeProgram()).toEndWith('/claude');
});

const E = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

const drawn = (...chunks: string[]): string => {
  const screen = new Screen(200, 10);
  for (const chunk of chunks) screen.write(chunk);
  return screen.text();
};

describe('reading the screen Claude Code draws', () => {
  test('column jumps leave blanks, a row is redrawn in place, and escapes leave no text', () => {
    expect(drawn(`${E}[1mThis${E}[22m${E}[6Gwill${E}[11Gguide`)).toBe('This will guide');
    expect(drawn(`see ${E}]8;;https://x${BEL}here${E}]8;;${BEL}!`)).toBe('see here!');
    expect(drawn('old line here\r\n', `${E}[1A${E}[2G${E}[K`, 'k')).toBe('ok\n');
    expect(drawn(`a${E}[`, '3Gb')).toBe('a b');
    expect(drawn(`ab${E}7\r\nnext`, `${E}8c`)).toBe('abc\nnext');
    expect(drawn(`${E}(Bx${E}[2J`, 'y')).toBe(' y');
  });

  test('only a Claude or Anthropic link counts', () => {
    expect(signInLinkIn('see https://evil.example/a then https://claude.com.evil.example/b')).toBeNull();
    expect(signInLinkIn(`go to ${LINK}.`)).toBe(LINK);
    expect(signInLinkIn('https://platform.claude.com/oauth/x')).toBe('https://platform.claude.com/oauth/x');
  });

  test('a token counts only once the line after it is drawn, even when only the changed cells were redrawn', () => {
    expect(tokenIn(`${TOKEN}\nStore this token securely.`)).toBe(TOKEN);
    expect(tokenIn(`${TOKEN}\n`)).toBeNull();
    expect(tokenIn(`Store this token\n${TOKEN}`)).toBeNull();
    expect(tokenIn('sk-ant-oat01-short\nStore this token')).toBeNull();
    const redrawn = drawn(`${TOKEN.slice(0, 20)}${'Z'.repeat(TOKEN.length - 20)}\r\n`, `${E}[1A${E}[21G${TOKEN.slice(20)}\r\n\r\n${E}[2mStore this token securely.${E}[22m`);
    expect(tokenIn(redrawn)).toBe(TOKEN);
  });

  test('a sign-in that times out says how far Claude Code got, never what it showed', () => {
    expect(stageOf('Long-lived authentication token created successfully!')).toBe('the token screen showed but its token was not read');
    expect(stageOf('Processing authentication…')).toBe('Claude Code was still processing the code');
    expect(stageOf('')).toBe('Claude Code showed nothing new after the code');
  });
});

describe('a sign-in run', () => {
  test('answers the Claude link, types the code, returns the token, then leaves nothing behind', async () => {
    const before = homes().length;
    process.env.METRO_LEAK_CHECK = '1';
    const run = startSignIn(fake('ok.sh', ANSWER));
    delete process.env.METRO_LEAK_CHECK;
    expect(await run.link).toBe(LINK);
    expect(await run.answer(GOOD)).toBe(TOKEN);
    run.stop();
    expect(homes().length).toBe(before);
  });

  test('a long code is typed first and Enter pressed after, since Claude Code takes text that arrives with its Enter as a paste', async () => {
    const run = startSignIn(pasteAware());
    expect(await run.link).toBe(LINK);
    expect(await run.answer(LONG_GOOD)).toBe(TOKEN);
    run.stop();
  });

  test('a code Claude refuses, a stop, or a program that ends early is an error and never a token', async () => {
    const refused = startSignIn(fake('ok.sh', ANSWER));
    await refused.link;
    const asked = Date.now();
    const refusal = await refused.answer('wrong-code#abcdefgh').then(() => 'a token', (err: unknown) => (err instanceof Error ? err.message : 'not an error'));
    expect(refusal).toBe('Claude refused the code');
    expect(Date.now() - asked).toBeLessThan(5_000);
    refused.stop();
    const stopped = startSignIn(fake('ok.sh', ANSWER));
    stopped.stop();
    await expect(stopped.link).rejects.toThrow('stopped');
    const early = startSignIn(plain('early.sh', 'exit 2'));
    await expect(early.link).rejects.toThrow('ended the sign-in');
    early.stop();
  });

  test('a program that cannot start throws and leaves no folder', () => {
    const before = homes().length;
    expect(() => startSignIn([join(tmpdir(), 'metro-no-such-claude')])).toThrow();
    expect(homes().length).toBe(before);
  });
});

const fakeRun = (): ClaudeSignIn & { stopped: boolean } => {
  const run = { stopped: false, link: Promise.resolve(LINK), answer: () => Promise.resolve(TOKEN), stop: () => { run.stopped = true; } };
  return run;
};

const caller = (owner: string, userId: string): Caller => ({ owner, session: { userId, role: 'admin' } }) as unknown as Caller;

describe('the sign-ins in memory', () => {
  test('one per person, three at most, only its starter finishes it, and an old one is stopped', async () => {
    const runs: ReturnType<typeof fakeRun>[] = [];
    const logins = new ClaudeLogins(() => {
      const run = fakeRun();
      runs.push(run);
      return run;
    }, 50);
    const first = logins.begin('org_a', 'user_a', null);
    logins.begin('org_a', 'user_a', null);
    expect(runs[0]?.stopped).toBe(true);
    logins.begin('org_a', 'user_b', null);
    const third = logins.begin('org_b', 'user_c', null);
    expect(() => logins.begin('org_b', 'user_d', null)).toThrow('too many Claude sign-ins');
    expect(() => new ClaudeLogins(() => { throw new Error('no claude here'); }).begin('org_a', 'user_a', null)).toThrow('did not start the sign-in');
    expect(() => logins.take(first.ticket, caller('org_a', 'user_a'))).toThrow('expired or already finished');
    expect(() => logins.take(third.ticket, caller('org_b', 'user_x'))).toThrow('expired or already finished');
    expect(logins.take(third.ticket, caller('org_b', 'user_c')).run).toBe(third.run);
    await Bun.sleep(80);
    expect(runs.filter((run) => !run.stopped)).toEqual([runs[3]]);
  });
});

describe('signing in to Claude through api.metro.box', () => {
  let held: TestDb;
  let api: Api;
  let vendor: Provider;
  let command: string[] = [];
  let now = Date.parse('2026-12-19T08:00:00.000Z');

  const call = async (method: string, path: string, body?: unknown, authorization?: string): Promise<Response> => {
    now += 1;
    return request(`${api.base}${path}`, method, authorization ?? (await auth(TEST_OWNER)), body);
  };

  beforeAll(async () => {
    held = await testDb();
    vendor = provider();
    api = await startApi(() => held.db, () => now, vendor.fetch, () => startSignIn(command));
  }, PGLITE_START_MS);

  beforeEach(async () => {
    now += 60_000;
    command = fake('ok.sh', ANSWER);
    vendor.sent.length = 0;
    vendor.replies.clear();
    vendor.replies.set(COUNT, (sent) => (sent.headers.get('authorization') === `Bearer ${TOKEN}` ? json({ input_tokens: 8 }) : json({ error: 'unexpected' }, 401)));
    await held.reset();
  }, PGLITE_STEP_MS);

  afterAll(async () => {
    await api.close();
    await held.close();
  });

  const begin = async (body: unknown = {}): Promise<{ id: string; url: string }> => {
    const res = await call('POST', '/api/models/claude/login', body);
    expect(res.status).toBe(200);
    return (await res.json()) as { id: string; url: string };
  };

  test('the link, then the code, makes a checked Claude subscription and no answer carries the token', async () => {
    const started = await begin();
    expect(started.url).toBe(LINK);
    const bad = await call('POST', `/api/models/claude/login/${started.id}`, { code: 'has space' });
    expect(bad.status).toBe(400);
    const done = await call('POST', `/api/models/claude/login/${started.id}`, { code: ` ${GOOD} ` });
    expect(done.status).toBe(200);
    const text = await done.text();
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text)).toMatchObject({ connection: { provider: 'anthropic', label: 'Claude subscription', subscription: true } });
    expect(vendor.sent.filter((sent) => sent.url.endsWith('/v1/messages/count_tokens'))).toHaveLength(1);
    expect((await call('POST', `/api/models/claude/login/${started.id}`, { code: GOOD })).status).toBe(404);
  });

  test('a refused code is a 400 that says to start again, and nothing is saved', async () => {
    const started = await begin();
    const res = await call('POST', `/api/models/claude/login/${started.id}`, { code: 'wrong-code#abcdefgh' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain('Sign in with Claude again');
    expect(((await (await call('GET', '/api/models')).json()) as { connections: unknown[] }).connections).toHaveLength(0);
  });

  test('signing in again replaces the token of that subscription only, and someone else cannot finish it', async () => {
    const first = await begin();
    const made = (await (await call('POST', `/api/models/claude/login/${first.id}`, { code: GOOD })).json()) as { connection: { id: string } };
    const again = await begin({ connection: made.connection.id });
    const other = await bearer({ org_id: TEST_OWNER, role: 'admin', sub: 'user_01OTHER' });
    expect((await call('POST', `/api/models/claude/login/${again.id}`, { code: GOOD }, other)).status).toBe(404);
    expect((await call('POST', `/api/models/claude/login/${again.id}`, { code: GOOD })).status).toBe(200);
    const keyed = (await (await call('POST', '/api/models', { provider: 'openrouter', apiKey: 'sk-or-v1-key' })).json()) as { connection: { id: string } };
    expect((await call('POST', '/api/models/claude/login', { connection: keyed.connection.id })).status).toBe(404);
    expect((await call('POST', '/api/models/claude/login', {}, await auth(TEST_STRANGER, 'member'))).status).toBe(403);
  });

  test('a Claude Code that offers no link is a 503 and is stopped', async () => {
    command = plain('silent.sh', 'exit 0');
    const res = await call('POST', '/api/models/claude/login');
    expect(res.status).toBe(503);
  });
});

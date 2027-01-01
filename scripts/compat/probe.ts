import { accountScopeIdentity, storeAccount } from '../../packages/client/src/auth/account.ts';
import { configurePlatform, memoryKeyValue } from '../../packages/client/src/platform.ts';
import { dashboardSource, DASHBOARD_SINCE } from '../../packages/client/src/api/dashboard-source.ts';
import { dashboardKey, emptyReading, type DashboardRow } from '../../packages/client/src/api/dashboard.ts';
import { baseFromSegment, setCurrentServer } from '../../packages/client/src/auth/daemon.ts';
import * as approvals from '../../packages/client/src/api/approvals.ts';
import * as box from '../../packages/client/src/api/claude-box.ts';
import * as claude from '../../packages/client/src/api/claude.ts';
import * as client from '../../packages/client/src/api/client.ts';
import * as machine from '../../packages/client/src/api/machine.ts';
import * as mode from '../../packages/client/src/api/mode.ts';
import * as model from '../../packages/client/src/api/model.ts';
import { olderThan } from '../../packages/client/src/api/version.ts';
import * as term from '../../packages/client/src/api/terminal.ts';
import * as schedules from '../../packages/client/src/api/schedules.ts';
import { browserSocketUrl, CHAT_BROWSER_SINCE, CHAT_NOW_SINCE, CHAT_STREAM_SINCE, CHAT_WITHDRAW_SINCE, nowTurn, streamLive, streamTurn, withdrawTurn } from '../../packages/client/src/api/chat-turns.ts';

const need = (name: string): string => {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`${name} is not set`);
  return v;
};

const host = need('COMPAT_HOST');
const token = need('COMPAT_TOKEN');
const org = need('COMPAT_ORG');
const agent = need('COMPAT_AGENT');

const noApi = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ error: 'not found' }, { status: 404 }) });
configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue(), apiBase: `http://127.0.0.1:${String(noApi.port)}` });
storeAccount({
  accessToken: token,
  refreshToken: 'compat',
  organization: org,
  organizationName: null,
  organizationSlug: null,
  role: 'admin',
  user: { id: 'user_01ABC', email: null, name: null, picture: null },
});
setCurrentServer({ id: 'compat00001', host });

let failed = 0;
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function ok<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    const out = await fn();
    console.log(`ok   ${name}`);
    return out;
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${message(err)}`);
    return undefined;
  }
}

async function refused(name: string, want: RegExp, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
    failed += 1;
    console.log(`FAIL ${name}: succeeded, expected a refusal matching ${String(want)}`);
  } catch (err) {
    if (want.test(message(err))) console.log(`ok   ${name} (refused: ${message(err)})`);
    else {
      failed += 1;
      console.log(`FAIL ${name}: ${message(err)}`);
    }
  }
}

const daemonMode = await ok('fetchMode', () => mode.fetchMode());
await ok('fetchSession', () => client.fetchSession());
await refused('enrollment rejects an invalid ticket before changing identity', /enrolling needs the ticket/, () => client.call({
  method: 'POST', base: `${baseFromSegment(host)}/api/enrollment`, redirect: 'error',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: 'invalid' }),
}));
await ok('fetchAgent', async () => {
  const listed = await client.fetchAgent();
  if (listed?.id !== agent) throw new Error(`the agent list names ${listed?.id ?? 'no agent'}, not ${agent}`);
});
await ok('fetchMachine', () => machine.fetchMachine());
if (!olderThan(daemonMode?.version ?? null, machine.MACHINE_USAGE_SINCE)) await ok('fetchMachineUsage', () => machine.fetchMachineUsage(host));
await ok('terminalStatus', () => term.terminalStatus());
await ok('mintTerminalTicket', () => term.mintTerminalTicket('metro'));

const dashboard = dashboardSource(accountScopeIdentity(), () => true);
const dashboardAgent = { id: agent, host, name: null, slug: null, avatar: null };
const dashboardRow: DashboardRow = {
  key: dashboardKey(org, dashboardAgent), agent: dashboardAgent,
  organization: { id: org, name: null, role: 'admin', slug: null, avatar: null, agents: [dashboardAgent] },
  mode: emptyReading(), session: emptyReading(), model: emptyReading(),
};
await ok('dashboard reported mode and version', () => dashboard.mode(dashboardRow, new AbortController().signal));
for (const read of ['session', 'model'] as const) await ok(`dashboard ${read} snapshot or explicit upgrade notice`, async () => {
  try {
    await dashboard[read](dashboardRow, token, new AbortController().signal);
    if (olderThan(daemonMode?.version ?? null, DASHBOARD_SINCE)) throw new Error('An old daemon was not gated.');
  } catch (error) {
    if (!(error instanceof client.NotFoundError) || !olderThan(daemonMode?.version ?? null, DASHBOARD_SINCE)) throw error;
  }
});

await ok('fetchClaudeSession', () => box.fetchClaudeSession());
await ok('controlClaudeSession autostart', () => box.controlClaudeSession({ autostart: false }));
const setup = await ok('fetchClaudeSetup', () => box.fetchClaudeSetup());
await ok('setClaudePrivacy', () => box.setClaudePrivacy(true));
await ok('setClaudePermissionMode', () => box.setClaudePermissionMode('auto'));
await ok('setClaudeSystemPrompt', () => box.setClaudeSystemPrompt('compat'));
await ok('setClaudeSystemPrompt clear', () => box.setClaudeSystemPrompt(''));
if (typeof setup?.liveEvents === 'boolean') {
  await ok('setClaudeLiveEvents off', () => box.setClaudeLiveEvents(false));
  await ok('setClaudeLiveEvents on', () => box.setClaudeLiveEvents(true));
}
if (typeof setup?.memoryRoutine === 'boolean') {
  await ok('setClaudeMemoryRoutine off', () => box.setClaudeMemoryRoutine(false));
  await ok('setClaudeMemoryRoutine on', () => box.setClaudeMemoryRoutine(true));
}
await ok('fetchSchedules', () => schedules.fetchSchedules());
const settings = await ok('fetchClaudeSettings', () => claude.fetchClaudeSettings());
const first = settings?.[0];
if (first !== undefined)
  await ok('saveClaudeSettings', () => claude.saveClaudeSettings(first.id, first.text === '' ? '{}' : first.text, first.modifiedAt));

await ok('fetchApprovals', () => approvals.fetchApprovals());
await refused('decideApproval on an id nobody asked', /no such approval/, () => approvals.decideApproval('zzzzz', 'deny'));
await refused('a video pick never answers an older approval', /decision is|no such approval/, () => approvals.selectVideoModel('zzzzz', baseFromSegment(host), 'old', 'test/model'));

if (!olderThan(daemonMode?.version ?? null, CHAT_STREAM_SINCE)) {
  const quiet = { onView: () => false };
  await refused('streamTurn refuses a stale chat ticket', /fresh ticket/, () => streamTurn(host, 'msg00000001', 'stale', 0, new AbortController().signal, quiet));
  await refused('streamLive refuses a stale chat ticket', /fresh ticket/, () => streamLive(host, 'stale', -1, new AbortController().signal, quiet));
}
if (!olderThan(daemonMode?.version ?? null, CHAT_BROWSER_SINCE)) await refused('browserSocketUrl refuses a stale chat ticket', /fresh ticket/, () => browserSocketUrl(host, 'stale', 'session0001'));
if (!olderThan(daemonMode?.version ?? null, CHAT_NOW_SINCE)) await refused('nowTurn refuses a stale chat ticket', /fresh ticket/, () => nowTurn(host, 'msg00000001', 'stale'));
if (!olderThan(daemonMode?.version ?? null, CHAT_WITHDRAW_SINCE)) await refused('withdrawTurn refuses a stale chat ticket', /fresh ticket/, () => withdrawTurn(host, 'msg00000001', 'stale'));

await ok('fetchModel', () => model.fetchModel());
await ok('syncModel', () => model.syncModel());

console.log(failed === 0 ? 'compat: every call passed' : `compat: ${String(failed)} call(s) failed`);
process.exit(failed === 0 ? 0 : 1);

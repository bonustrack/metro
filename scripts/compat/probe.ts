import { accountScopeIdentity, storeAccount } from '../../packages/client/src/auth/account.ts';
import { configurePlatform, memoryKeyValue } from '../../packages/client/src/platform.ts';
import { dashboardSource, DASHBOARD_SINCE } from '../../packages/client/src/api/dashboard-source.ts';
import { dashboardKey, emptyReading, type DashboardRow } from '../../packages/client/src/api/dashboard.ts';
import { baseFromSegment, setCurrentServer } from '../../packages/client/src/auth/daemon.ts';
import * as approvals from '../../packages/client/src/api/approvals.ts';
import * as attach from '../../packages/client/src/api/attach.ts';
import * as session from '../../packages/client/src/api/attach-session.ts';
import * as pairAgain from '../../packages/client/src/api/pair-again.ts';
import * as forward from '../../packages/client/src/api/forward.ts';
import * as bundle from '../../packages/client/src/api/bundle.ts';
import * as box from '../../packages/client/src/api/claude-box.ts';
import * as claude from '../../packages/client/src/api/claude.ts';
import * as client from '../../packages/client/src/api/client.ts';
import * as machine from '../../packages/client/src/api/machine.ts';
import * as mode from '../../packages/client/src/api/mode.ts';
import * as model from '../../packages/client/src/api/model.ts';
import { olderThan } from '../../packages/client/src/api/version.ts';
import * as term from '../../packages/client/src/api/terminal.ts';
import type { Section } from '../../packages/client/src/export/pack.ts';
import * as transfer from '../../packages/client/src/export/transfer.ts';
import * as schedules from '../../packages/client/src/api/schedules.ts';
import * as voice from '../../packages/client/src/api/voice.ts';
import { getRunEvents, RUN_EVENTS_SINCE } from '../../packages/client/src/api/run-events.js';
import { CHAT_STREAM_SINCE, streamLive, streamTurn } from '../../packages/client/src/api/chat-turns.ts';

const need = (name: string): string => {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`${name} is not set`);
  return v;
};

const host = need('COMPAT_HOST');
const token = need('COMPAT_TOKEN');
const org = need('COMPAT_ORG');
const account = need('COMPAT_ACCOUNT');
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
const stations = await ok('fetchStations', async () => {
  const view = await client.fetchStations();
  if (view.agent?.id !== agent) throw new Error(`the agent list names ${view.agent?.id ?? 'no agent'}, not ${agent}`);
  return view;
});
if (!olderThan(daemonMode?.version ?? null, RUN_EVENTS_SINCE)) {
  const events = await ok('getRunEvents', () => getRunEvents(agent, { limit: 10 }));
  if (events !== undefined) await ok('getRunEvents cursor', () => getRunEvents(agent, { limit: 10, cursor: events.cursor }));
}
await ok('fetchMachine', () => machine.fetchMachine());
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

if (!olderThan(daemonMode?.version ?? null, CHAT_STREAM_SINCE)) {
  const quiet = { onView: () => false };
  await refused('streamTurn refuses a stale chat ticket', /fresh ticket/, () => streamTurn(host, 'msg00000001', 'stale', 0, new AbortController().signal, quiet));
  await refused('streamLive refuses a stale chat ticket', /fresh ticket/, () => streamLive(host, 'stale', -1, new AbortController().signal, quiet));
}

await ok('fetchModel', () => model.fetchModel());
await ok('syncModel', () => model.syncModel());

await ok('setAllowlist', () => attach.setAllowlist(agent, 'threema', account, ['*ABCDEFG']));
await ok('setAccountEnabled off', () => attach.setAccountEnabled(agent, 'threema', account, false));
await ok('setAccountEnabled on', () => attach.setAccountEnabled(agent, 'threema', account, true));
await ok('fetchRecentSenders', () => attach.fetchRecentSenders(agent, 'threema', account));
await refused('lookupSender on threema', /resolve|look/i, () => attach.lookupSender(agent, 'threema', account, '+33600000000'));
await refused('accountName on threema', /name/i, () => attach.accountName(agent, 'threema', account));
await refused('startAttach webhook', /webhook|public/i, () => attach.startAttach(agent, 'webhook', {}));
if (stations?.pairAgain.includes('whatsapp') === true) {
  await refused('startPairAgain on a station that cannot', /cannot pair again/, () => pairAgain.startPairAgain(agent, 'threema', account, {}));
  await refused('startPairAgain unknown WhatsApp channel', /no such channel/i, () => pairAgain.startPairAgain(agent, 'whatsapp', 'cmpGone0001', {}));
}
if (stations?.forwardsUpdates.includes('telegram-bot') === true) {
  await refused('setForward on a station that cannot', /cannot forward/, () => forward.setForward(agent, 'threema', account, 'https://example.com/hook'));
  await refused('setForward unknown Telegram bot channel', /no such account/i, () => forward.setForward(agent, 'telegram-bot', 'cmpGone0001', 'https://example.com/hook'));
  await refused('clearForward unknown Telegram bot channel', /no such account/i, () => forward.clearForward(agent, 'telegram-bot', 'cmpGone0001'));
}
await refused('pollAttachSession unknown', /not found|no such|unknown|expired/i, () =>
  session.pollAttachSession(agent, 'as_AAAAAAAAAAAAAAAAAAAAAA'),
);

await ok('fetchBundle', () => bundle.fetchBundle(agent));
await ok('restoreBundle', () => bundle.restoreBundle({ version: 1, mode: 'append', agent: { id: agent, name: '', stations: [] } }));
await refused('restoreBundle foreign agent', /already|agent/i, () =>
  bundle.restoreBundle({ version: 1, mode: 'append', agent: { id: 'zzzzzzzzzzz', name: '', stations: [] } }),
);
const skillHome = { agent, admin: true };
const gathered = await ok('gatherPayload', () => transfer.gatherPayload({ id: agent, name: '' }, new Set<Section>(['channels']), new Date().toISOString(), skillHome));
if (gathered !== undefined)
  await ok('applyPayload', () => transfer.applyPayload(gathered.payload, new Set<Section>(['channels']), 'overwrite', { id: agent, name: '' }, skillHome));

await ok('detachAccount', () => attach.detachAccount(agent, 'threema', account));

const hasVoice = (await fetch(`http://${host}/api/voice`, { method: 'DELETE' })).status === 405;
if (hasVoice) {
  await ok('fetchVoice', () => voice.fetchVoice());
  await ok('saveVoice', () => voice.saveVoice({ apiKey: 'compat-key', voiceId: 'compat', language: 'en', enabled: false }));
}

const hasRunnerLogin = (await fetch(`http://${host}/api/runner/login`, { method: 'PUT' })).status === 405;
if (hasRunnerLogin) {
  const runnerLogin = `${baseFromSegment(host)}/api/runner/login`;
  await refused('runner sign-in status with no runner', /no runner/, () => client.call({ method: 'GET', base: runnerLogin }));
  await refused('runner sign-in start with no runner', /no runner/, () => client.call({ method: 'POST', base: runnerLogin }));
  await refused('runner sign-in code with no runner', /no runner/, () => client.call({
    method: 'POST', base: `${runnerLogin}/code`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'compat' }),
  }));
  await refused('runner sign-out with no runner', /no runner/, () => client.call({ method: 'DELETE', base: runnerLogin }));
}

console.log(failed === 0 ? 'compat: every call passed' : `compat: ${String(failed)} call(s) failed`);
process.exit(failed === 0 ? 0 : 1);

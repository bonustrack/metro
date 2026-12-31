import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Server } from 'node:http';
import { userSelf } from '@metro-labs/core/events';
import { setTrainCallBackend } from '../stations/train-call.js';
import { errMsg, log, logFatalSync } from '@metro-labs/core/log';
import { acquireLock, STATE_DIR, trainsDir } from './paths.js';
import { installCrashGuard, markDaemonReady } from './crash-guard.js';
import { METRO_VERSION } from '@metro-labs/core/version';
import { publicBaseUrl, webhookPort } from '../files/attach-serve.js';
import { localConnectHint, publicConnectHint } from './connect-hint.js';
import { TrainSupervisor } from '../stations/supervisor.js';
import {
  makeEmit,
  startWebhookServer,
  trainEventToMetroEvent,
} from '../routes/http.js';
import { agentsDir, fileSource } from '../agents/files.js';
import { stopMcpServer, watchMcpServer } from '../mcp-server/link.js';
import { stopConnectorEvents, watchConnectorEvents } from '../mcp-server/event-link.js';
import { connectorEventTaker } from '../channels/connector-event.js';
import { refreshConnectorTools, watchConnectorTools } from '../mcp-server/connector-tools.js';
import { setAnnouncedFile } from '../mcp-server/announced.js';
import { setChatMarksFile } from '../mcp-server/chat-marks.js';
import { chatWorkerPool, installWorkers } from './chat-workers.js';
import { noteChatCall } from '../mcp-server/chat-askers.js';
import { VideoJobs } from '../gateway/video-jobs.js';
import { currentVideoTarget, saveVideo, videoIdentity, videoRequest } from '../gateway/video-client.js';
import { setVideoHost } from '../mcp/video-tool.js';
import { installChatTools } from './chat-tool-hosts.js';
import { LAST_CHAT_FILE, removeOldOwnerChat, setLastChatFile } from '../channels/last-chat.js';
import { holdServerApproval } from '../mcp/server-approvals.js';
import { removeConnectorLeftovers } from '../connectors/leftovers.js';
import { removeMailLeftovers } from './mail-leftovers.js';
import { runningAsRoot } from '../metro-user/privilege.js';
import { prepareAgentRunner, provisionAgentUser } from '../agent-user/provision.js';
import { agentUserMissing, claudeHome } from '../agent-user/user.js';
import { tryPythonCommand } from '../agent-user/python-command.js';
import { viewStamp } from '../agent-user/view.js';
import { blockImds } from '../metro-user/imds.js';
import { followRelease } from '../metro-user/root-follow.js';
import { sessionOnThisVersion, unwatchSession, watchSession } from '../claude/session.js';
import { liveEvents, tryClaudeSetup } from '../claude/setup.js';
import { startMemoryGuard } from '../claude/memory-guard.js';
import { tryMemoryRun } from '../claude/memory-routine.js';
import { removeGitHubSkillsLeftovers } from '../claude/github-leftovers.js';
import { removeSkillsLeftovers } from '../claude/skills-leftovers.js';
import { claudeDir } from '../claude/files.js';
import { cliPackageDir, skillsDir } from '../claude/cli-files.js';
import { startAgentMemory, stopAgentMemory } from '../agent-memory/agent-memory.js';
import { oldCopyHome } from '../agent-memory/old-copy.js';
import { handleMemoryEndpoint } from '../mcp/memory-endpoint.js';
import { handleRulesEndpoint } from '../mcp/rules-endpoint.js';
import { applyLocalOwner } from './local-owner.js';
import { installBearerSessions } from '../routes/bearer.js';
import { bearerSession, type KeySource } from '@metro-labs/http/user-token';
import type { ChatApiDeps } from '../chat/api.js';
import { ChatFiles, startChatFileReaper } from '../chat/files.js';
import { ChatGate } from '../chat/tickets.js';
import { ChatSessions } from '../chat/sessions.js';
import { moveOldChatSessions } from '../chat/sessions-move.js';
import { setStreamEnded } from '../chat/stream-ended.js';
import { ChatTurns } from '../chat/turns.js';
import { WorkersReport } from '../chat/workers-report.js';
import { signalChatTurn, spawnChatTurn } from '../claude/chat-process.js';
import { chatGone, enrolledServer, postChatFollowUp, postChatReply, postChatTags, postChatTitle, postChatWorkers, postLimited, replyRefused } from '../connectors/chat-reply.js';
import { ensureLocalAgent, localOwner } from '../agents/file-admin.js';
import { ensureRunnerKey } from '../agents/runner-key.js';
import { runnerSpawner, runtimeSetupFor } from '../chat/runner-setup.js';
import { setRunnerKey } from '../agents/keys.js';
import { ensureStationDeps } from '../stations/runtime-deps.js';
import { localSessionApis } from '../routes/local-mode.js';
import type { SessionApis } from '../routes/session-apis.js';
import { announceToolList, createMetroMcp } from '../mcp/index.js';
import { startPromptExpiry } from '../approvals/pending.js';
import { approvalAgentOf, setApprovalAgent } from '../approvals/link.js';
import { gatherAccountsForAgents } from '../mcp/accounts.js';
import { stationToolGroups } from '../mcp/tool-catalog.js';
import {
  accountStationCapabilities,
  forgetOrphans,
  stationByName,
} from '../stations/registry.js';
import { prepareAccount } from '../stations/attach.js';
import { knownAccounts, soleAgent } from '../agents/map.js';
import { materializeFrom, reloadFrom } from '../stations/materialize.js';
import type { StationName } from '@metro-labs/core/station-names';
import { startUploadReaper } from '../files/upload-store.js';
import { ATTACH_SWEEP_MS, attachMaxBytes, attachTtlMs, startAttachReaper } from '../files/attach-reaper.js';
import { startOrgModels, stopOrgModels } from '../gateway/org-models.js';
import { watchModelChanges } from '../gateway/effective.js';
import { removeModelLeftovers } from '../gateway/model-leftovers.js';
import { readAgentKey } from '../connectors/agent-key.js';
import { METRO_API } from '../connectors/metro-api.js';
import { rowNames, stopRowNames, watchRowNames } from '../connectors/row-names.js';
import { chatSessionStore } from '../sessions/client.js';
import { mainCut, sessionsInUse, stagingOf, startSessionSaving, stopSessionSaving } from '../sessions/start.js';
import { Backfill } from '../sessions/backfill.js';
import { CutRestart } from '../sessions/cut-restart.js';
import { SessionOffsets } from '../sessions/offsets.js';
import { handleSessionsEndpoint } from '../mcp/sessions-endpoint.js';
import { removeVoiceLeftovers } from './voice-leftovers.js';
import { watchRestartRequest } from '../server/restart-request.js';

installCrashGuard();
acquireLock(join(STATE_DIR, '.tail-lock'));
setAnnouncedFile(join(agentsDir(), 'mcp-approvals.json'));
setChatMarksFile(join(agentsDir(), 'chat-approvals.json'));
setLastChatFile(join(agentsDir(), LAST_CHAT_FILE));
setApprovalAgent(() => approvalAgentOf(localOwner(), readAgentKey()?.enrollment, rowNames()));

log.info({ self: userSelf() }, 'user identity');

process.stdout.on('error', (err) => {
  if ((err as NodeJS.ErrnoException).code !== 'EPIPE')
    log.warn({ err: errMsg(err) }, 'stdout error');
});

const supervisor = new TrainSupervisor();
const emit = makeEmit();

supervisor.onTrainEvent((env, train) => {
  const entry = trainEventToMetroEvent(env, train);
  if (entry) emit(entry);
});

let webhookServer: Server | null = null;

setTrainCallBackend((train, action, args) =>
  supervisor.call(train, action, args),
);

function announceLocalEndpoint(): void {
  const given = publicBaseUrl();
  const hint = given === null ? localConnectHint(webhookPort(), localOwner()) : publicConnectHint(given, localOwner());
  process.stderr.write(`\n${hint}`);
}

async function syncStations(station: StationName): Promise<void> {
  const { removed } = await reloadFrom(fileSource);
  if (stationByName(station)?.hasTrain === false) return;
  if (removed.includes(station)) await supervisor.stopTrain(station);
  else {
    ensureStationDeps(station);
    supervisor.requestReload(station);
  }
}

const chatSessionCalls = chatSessionStore(METRO_API, () => readAgentKey());
const chatSessions = new ChatSessions(chatSessionCalls);
const chatFiles = new ChatFiles(() => (agentUserMissing() ? null : join(claudeHome() ?? homedir(), 'chat-files')));

const chatWorkers = new WorkersReport((chat, running) => postChatWorkers(chat, running));
let liveJobs: (stream: string) => number = () => 0;
const runner = runnerSpawner(() => sessionPlaces.root());
const chatTurns: ChatTurns = new ChatTurns({ pool: () => workerPool, unfinished: join(agentsDir(), 'chat-unfinished.json'), spawn: () => spawnChatTurn(), signal: signalChatTurn, runner: { spawn: (runtime) => runner.spawn({ runtime }), takes: (input) => (runner.configured() ? runtimeSetupFor(input) : null) }, history: chatSessionCalls.history, liveJobs: (stream) => liveJobs(stream), removeEphemeral: (chat) => { chatFiles.removeEphemeral(chat); }, sessions: chatSessions, post: (saved) => postChatReply(saved), followUp: (saved) => postChatFollowUp(saved), share: (input) => chatFiles.share(input), store: (input) => chatFiles.store(input), rename: (chat, title) => postChatTitle(chat, title), tags: (chat, change) => postChatTags(chat, change), asked: noteChatCall, workers: chatWorkers.note, refused: replyRefused, gone: chatGone, limited: postLimited, setup: viewStamp, now: () => Date.now() });
const workerPool = chatWorkerPool(() => chatTurns, runner);
const videos = new VideoJobs({
  dir: join(STATE_DIR, 'video-jobs'), now: Date.now, current: currentVideoTarget, request: videoRequest, save: saveVideo,
  share: (input) => chatFiles.share(input), post: (post) => postChatFollowUp(post), refused: replyRefused,
});
setVideoHost({
  target: (stream) => {
    const identity = videoIdentity();
    const turn = chatTurns.videoTurn(stream);
    return identity === null || turn === null ? null : { ...identity, ...turn };
  },
  request: videoRequest,
  enqueue: (target, key, ticket) => videos.enqueue(target, key, ticket),
});
installWorkers(chatTurns, workerPool, runner);
const browsers = installChatTools(chatTurns, chatFiles);

function chatApi(keys: KeySource): ChatApiDeps {
  return {
    gate: new ChatGate({ keys, owner: localOwner, server: () => enrolledServer(), now: () => Date.now(), outsider: async (req) => (await bearerSession(req, keys))?.userId ?? null }),
    turns: chatTurns,
    browsers,
    files: chatFiles,
  };
}

const chatsWorking = (): boolean => chatTurns.workingCount() + workerPool.count() > 0;
const restartMetro = (): void => {
  exitCode = RESTART_EXIT;
  onShutdown();
};

function sessionApis(setLiveEvents: (on: boolean) => void, chat: ChatApiDeps): SessionApis {
  const apis = localSessionApis({
      syncStations,
      reloadAgents: async () => {
        await reloadFrom(fileSource);
      },
      restart: restartMetro,
      chatsWorking,
      chatAskers: chatTurns.askersOf, workers: workerPool,
      privateChat: chatTurns.isEphemeral, privateSpent: chatTurns.privateSpent,
      runner: () => runner.configured(),
      stop: () => {
        exitCode = HOLD_EXIT;
        onShutdown();
      },
      gatherAccounts: gatherAccountsForAgents,
      capabilities: accountStationCapabilities,
      toolGroups: stationToolGroups,
      prepareAccount,
      liveEvents: setLiveEvents,
    });
  const rules = { packageFile: join(skillsDir(cliPackageDir()), 'METRO.md') };
  return { ...apis, chatApi: chat, agentEndpoints: (req, res) => handleMemoryEndpoint(req, res) || handleRulesEndpoint(req, res, rules) || handleSessionsEndpoint(req, res, stagingRoutes) };
}


async function main(): Promise<void> {
  removeConnectorLeftovers();
  removeModelLeftovers();
  removeMailLeftovers();
  removeVoiceLeftovers();
  removeGitHubSkillsLeftovers();
  removeSkillsLeftovers();
  removeOldOwnerChat(STATE_DIR);
  applyLocalOwner();
  const signingKeys = installBearerSessions(agentsDir(), localOwner, process.env, () => enrolledServer());
  log.info({ agent: await ensureLocalAgent() }, 'local daemon: agent');
  makeRunnerKey();
  await materializeFrom(fileSource);
  ensureStationDeps();
  forgetOrphans(knownAccounts());
  supervisor.start();
  const models = startOrgModels({ owner: localOwner, key: () => readAgentKey(), api: METRO_API });
  watchRowNames({ owner: localOwner, key: () => readAgentKey(), api: METRO_API });
  moveOldChatSessions(agentsDir(), chatSessions).catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'chat: the old chat sessions file could not be moved to Metro');
  });
  const metroMcp = await createMetroMcp({ liveEvents: liveEvents(), publish: emit, jobEnded: (stream, job) => { chatTurns.jobEnded(stream, job); workerPool.jobEnded(stream, job); } });
  liveJobs = metroMcp.liveJobs;
  setStreamEnded((stream) => { browsers.endStream(stream); metroMcp.endStream(stream); });
  watchModelChanges(models, metroMcp.switchModel);
  webhookServer = await startWebhookServer(
    emit,
    sessionApis(metroMcp.setLiveEvents, chatApi(signingKeys)),
    metroMcp.httpHandler,
    true,
  );
  metroMcp.startInbound();
  watchRestartRequest(STATE_DIR, { restart: restartMetro, busy: chatsWorking });
  startPromptExpiry();
  startUploadReaper();
  startAttachReaper();
  videos.start();
  startChatFileReaper(chatFiles, attachTtlMs, attachMaxBytes, ATTACH_SWEEP_MS);
  watchMcpServer({
    owner: localOwner,
    hold: holdServerApproval,
    registered: () => {
      refreshConnectorTools().catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'mcp-server: the connector tools could not be read after the token was registered');
      });
    },
  });
  watchConnectorEvents({ owner: localOwner, take: connectorEventTaker(emit, liveEvents, soleAgent) });
  watchConnectorTools();
  startSessionSaving({ ...sessionPlaces, chatOf: (session) => chatSessions.chatOf(session), liveSessions: () => chatTurns.liveChats().flatMap((chat) => chatSessions.of(chat) ?? []) });
  announceLocalEndpoint();
  log.info(
    { trainsDir: trainsDir(), mcp: '/', version: METRO_VERSION },
    'dispatcher ready',
  );
  markDaemonReady();
  startClaude().catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'claude: could not start the Claude Code side');
  });
}

function makeRunnerKey(): void {
  try {
    setRunnerKey(ensureRunnerKey(agentsDir()));
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'runner: the runner key could not be made, so no runner can reach this daemon');
  }
}

const sessionPlaces = {
  offsets: new SessionOffsets(() => join(agentsDir(), 'session-offsets.json')),
  key: () => readAgentKey(),
  api: METRO_API,
  root: () => join(claudeDir(), 'projects', agentHome().replace(/[^A-Za-z0-9]/g, '-')),
  ledgerPath: () => join(agentHome(), '.metro', 'agent-session.json'),
};

const backfill = new Backfill({ inUse: sessionsInUse });
const stagingRoutes = stagingOf(sessionPlaces, backfill);

function agentHome(): string {
  return claudeHome() ?? homedir();
}

let stopMemoryGuard: () => void = () => undefined;

async function startClaude(): Promise<void> {
  if (runningAsRoot()) {
    log.error('claude: Metro runs as root, so Claude Code never starts here; reinstall Metro as the metro user');
    return;
  }
  const agentUser = provisionAgentUser();
  if (agentUser !== 'off') log.info({ agentUser }, 'agent-user: Claude Code runs as its own user');
  if (agentUser === 'failed') return;
  if (agentUser === 'ready') {
    blockImds();
    followRelease();
    tryPythonCommand();
  }
  watchAgentMemory();
  tryClaudeSetup();
  tryMemoryRun();
  if (agentUser === 'ready') {
    stopMemoryGuard = startMemoryGuard();
    await prepareAgentRunner();
  }
  chatTurns.restore();
  workerPool.restore();
  watchSession({ cut: new CutRestart(mainCut) });
}

function watchAgentMemory(): void {
  startAgentMemory({
    owner: localOwner,
    key: () => readAgentKey(),
    api: METRO_API,
    agents: agentsDir(),
    claude: claudeDir(),
    home: claudeHome() ?? homedir(),
    copyHome: oldCopyHome(),
    copyUnused: () => sessionOnThisVersion(),
    onMoved: () => {
      announceToolList();
      tryClaudeSetup();
    },
  });
}

const SHUTDOWN_TIMEOUT_MS = 3_000;
const CHAT_CLOSE_MS = 30_000;
const CHATS_RESTARTED = 'Metro restarted on this server and stopped the workers of this chat. The agent goes on with their work in a moment.';
const CHATS_STOPPED = 'Metro stopped on this server and stopped the workers of this chat. The agent goes on with their work once Metro is back.';
const CHATS_HELD = 'Metro was stopped on this server, so the workers of this chat stopped. Their work is not finished.';
const RESTART_EXIT = 75;
const HOLD_EXIT = 76;
let exitCode = 0;
let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('dispatcher shutting down');
  workerPool.close(exitCode === HOLD_EXIT);
  const closingBrowsers = browsers.stop();
  const closingChats = chatTurns.closeAll(exitCode === RESTART_EXIT ? CHATS_RESTARTED : exitCode === HOLD_EXIT ? CHATS_HELD : CHATS_STOPPED, CHAT_CLOSE_MS, exitCode === HOLD_EXIT);
  stopMcpServer().catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'mcp-server: could not stop the approval relay');
  });
  stopConnectorEvents().catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'mcp-server: could not stop the connector event loop');
  });
  stopOrgModels();
  stopAgentMemory();
  stopRowNames();
  stopSessionSaving();
  stopMemoryGuard();
  backfill.stop();
  unwatchSession();
  if (webhookServer) {
    const server = webhookServer;
    await Promise.race([
      new Promise<void>((r) => {
        server.close(() => {
          r();
        });
      }),
      new Promise<void>((r) => {
        setTimeout(r, SHUTDOWN_TIMEOUT_MS).unref();
      }),
    ]);
  }
  await Promise.all([closingChats, closingBrowsers]);
  await supervisor.stop();
  process.exit(exitCode);
}
const onShutdown = (): void => {
  shutdown().catch((err: unknown) => {
    log.error({ err: errMsg(err) }, 'dispatcher: shutdown failed');
    process.exit(1);
  });
};
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, onShutdown);

await main().catch((err: unknown) => {
  logFatalSync({ err: errMsg(err) }, 'dispatcher failed to start');
  process.exit(1);
});

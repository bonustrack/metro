import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { handleModeRequest, type ModeInfo } from '@metro-labs/http/mode-api';
import { filled } from '@metro-labs/http/user-token';
import { handleAuthApiRequest } from './auth/routes.js';
import { handleMembersApiRequest } from './auth/members.js';
import { handleAccessApiRequest, type AccessApiDeps } from './access/api.js';
import { handleAdminApiRequest, type AdminApiDeps } from './admin.js';
import { Drain } from './drain.js';
import { announceStateKey, stateKeyFrom } from './auth/state-seal.js';
import { metroDirectory } from './auth/directory.js';
import { announceAccounts, configuredProviders, readProviders, signInChoices } from './auth/providers.js';
import { announceSigningKeys, handleJwksRequest, readSigningKeys } from './auth/signing-keys.js';
import {
  addRemoteAgentForOwner,
  addServerForOwner,
  deleteServerForOwner,
  deleteServerRow,
  deletionRowById,
  deletionRowForOwner,
  listAllServers,
  listServersForOwner,
  ownerOf,
  renameServerForOwner,
  setAvatarForOwner, moveServerForOwner } from './db/servers.js';
import { handleDeletionApiRequest, type DeletionApiDeps } from './deletion.js';
import { handleServersApiRequest, type ServersApiDeps } from './servers.js';
import { dbOrganizations } from './db/organizations.js';
import { organizationDeletionStore } from './db/organization-deletion.js';
import { dbUsers } from './db/users.js';
import { getDb } from './db/client.js';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNames } from '@metro-labs/connectors/db/agent-names';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { handleEnrollmentRequest, type EnrollmentDeps } from './agents/enrollment.js';
import { handleRemoteAgentsRequest, type RemoteAgentsApiDeps } from './agents/remote-api.js';
import { handleAgentAlertsRequest, type AgentAlertsDeps } from './agents/alerts-api.js';
import { handleOauthGrantsRequest } from './agents/oauth-grants-api.js';
import { handlePushDevicesRequest, type PushDevicesDeps } from './push-devices.js';
import { startPhonePush } from './push/start.js';
import { handleRoutinesRequest, routinesDeps, startRoutines } from './routines/api.js';
import type { RoutinesDeps } from './routines/runs.js';
import { EnrollTickets, OwnerTickets } from './agents/tickets.js';
import { announceConnectorsSetup, readConnectorsSetup } from '@metro-labs/connectors/setup';
import { handleConnectorsApiRequest, type ConnectorsApiDeps } from './connectors/api.js';
import { copyOrganizations } from './organization-copy.js';
import { egressFetch } from '@metro-labs/connectors/egress';
import { Favicons } from '@metro-labs/connectors/favicons';
import { handleIconRequest } from './icons.js';
import { declaredIcons, saveToolListing } from '@metro-labs/connectors/db/connector-tools';
import type { Handoff, SignInState } from './connectors/sign-in.js';
import { orgConnectorStore } from '@metro-labs/connectors/db/connectors';
import { mcpCallStore } from '@metro-labs/connectors/db/mcp-calls';
import { modelUsageStore } from '@metro-labs/connectors/db/model-call-stats';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { orgModelStore } from '@metro-labs/connectors/db/models';
import { modelDeliveryStore } from '@metro-labs/connectors/db/model-delivery';
import { handleModelsApiRequest } from './models/api.js';
import { handleAgentModelsRequest, type AgentModelsDeps } from './models/agent-api.js';
import { ClaudeLogins } from './models/claude-signin.js';
import { codexLogins, deviceLogins, geminiLogins, openrouterLogins, type ModelsDeps } from './models/deps.js';
import { agentsReached } from '@metro-labs/connectors/db/agent-access';
import { ListCache } from '@metro-labs/connectors/list-cache';
import { OPENROUTER_CALLBACK } from './models/openrouter-login.js';
import { handleChatsApiRequest, type ChatsApiDeps } from './chats/api.js';
import { AgentDispatch } from './chats/dispatch.js';
import { handleSharedChatsRequest } from './chats/shared.js';
import { handleAgentChatsRequest, type AgentChatsDeps } from './chats/agent-api.js';
import { handleAgentSessionsRequest, type AgentSessionsDeps } from './sessions/agent-api.js';
import { handleSessionImportRequest } from './sessions/import-api.js';
import { handleSessionPagesRequest, type SessionPagesDeps } from './sessions/page-api.js';
import { startSessionTimes } from './sessions/times.js';
import { handleSkillsApiRequest, type SkillsApiDeps } from './skills/api.js';
import { startSkillsLoop } from './skills/loop.js';
import { handleMemoryApiRequest, type MemoryApiDeps } from './memory/api.js';
import { handleRolesApiRequest, type RolesApiDeps } from './roles/api.js';
import { accessReader } from './roles/access.js';
import { machineGate } from './roles/machine.js';
import { handleAgentMemoryRequest, type AgentMemoryDeps } from './memory/agent-api.js';
import { moveAgentMemory } from './memory/move.js';
import { handleLiveRequest, liveService } from './live/api.js';
import { handleNewsRequest } from './news.js';

const PORT = Number(process.env.METRO_WEBHOOK_PORT) || 8420;
const HOST = process.env.METRO_HTTP_HOST ?? '127.0.0.1';

const providers = readProviders();
const choices = signInChoices(providers);
const mode = (): ModeInfo & typeof choices => ({ mode: 'hosted', owner: null, version: METRO_VERSION, ...choices });
const authKeys = readSigningKeys();
const keys = authKeys;
const directory = metroDirectory(getDb);
const connectorsSetup = readConnectorsSetup();
const stateKey = stateKeyFrom(authKeys.signer?.privateKey ?? null, connectorsSetup.key);
const live = liveService(getDb, () => Date.now());
const authApi = {
  directory,
  db: getDb,
  signing: authKeys,
  providers,
  stateKey,
  keys,
  slugs: dbOrganizations,
  orgAvatars: dbOrganizations,
  users: dbUsers,
  agentsOf: async (organization: string, user: string) => {
    const [rows, mine] = await Promise.all([listServersForOwner(organization), agentsReached(getDb(), organization, user)]);
    return rows.filter((row) => mine.includes(row.id));
  },
  signedOut: (sessionId: string) => {
    live.hub.endSession(sessionId);
  },
};
const adminApi: AdminApiDeps = {
  ...authApi,
  agents: listAllServers,
  deletion: { lookup: deletionRowById, remove: deleteServerRow },
  organizationDeletion: organizationDeletionStore(getDb),
  reports: { db: getDb, seal: () => connectorsSetup.key },
};
const machineAccess = accessReader(getDb);
const gate = machineGate(machineAccess);
const serversApi: ServersApiDeps = {
  list: listServersForOwner,
  add: addServerForOwner,
  addRemote: addRemoteAgentForOwner,
  rename: renameServerForOwner,
  remove: deleteServerForOwner,
  avatar: setAvatarForOwner,
  move: (session, id, body) => moveServerForOwner(session, id, body, directory, (tx, agent, from, to) => moveAgentMemory(tx, connectorsSetup.key, agent, from, to)),
  keys,
  access: machineAccess,
};
const deletionApi: DeletionApiDeps = { lookup: deletionRowForOwner, remove: (owner, id) => deleteServerRow(ownerOf(owner), id), keys, gate };

const enrollmentApi: EnrollmentDeps = {
  keys,
  tickets: new EnrollTickets(),
  store: agentKeyStore(getDb),
  names: (owner, agent) => agentNames(getDb(), owner, agent),
  auth: new AgentAuth(filled(process.env.METRO_API_HOST) ?? 'api.metro.box', () => Date.now()),
  now: () => Date.now(),
};

const connectorsApi: ConnectorsApiDeps = {
  key: () => connectorsSetup.key,
  organizations: (userId) => copyOrganizations(directory, userId),
  keys,
  store: orgConnectorStore(getDb),
  calls: mcpCallStore(getDb),
  access: accessReader(getDb),
  fetch: egressFetch(),
  httpsOnly: true,
  callbackUrl: 'https://api.metro.box/api/connectors/callback',
  saveListing: (connector, server) => saveToolListing(getDb(), connector, { ...server, listedAt: Date.now(), failure: null, failedAt: 0 }),
  states: new OwnerTickets<SignInState>((state) => state.connector, { what: 'connector sign-ins' }),
  handoffs: new OwnerTickets<Handoff>((handoff) => handoff.connector, { what: 'connector sign-ins', ttlMs: 5 * 60_000 }),
  now: () => Date.now(),
};

const modelStore = orgModelStore(getDb);

const modelsApi: ModelsDeps = {
  key: () => connectorsSetup.key,
  keys,
  store: modelStore,
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
  openrouterCallback: process.env.METRO_OPENROUTER_CALLBACK ?? OPENROUTER_CALLBACK,
  codexLogins: codexLogins(),
  devices: deviceLogins(),
  openrouterLogins: openrouterLogins(),
  geminiLogins: geminiLogins(),
  claudeLogins: new ClaudeLogins(),
  usage: modelUsageStore(getDb),
  lists: new ListCache(() => Date.now()),
  access: accessReader(getDb),
};

const agentModelsApi: AgentModelsDeps = {
  key: () => connectorsSetup.key,
  identities: enrollmentApi.store,
  nonces: agentNonceStore(getDb, () => Date.now()),
  auth: enrollmentApi.auth,
  store: modelStore,
  delivery: modelDeliveryStore(getDb),
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
};

const boxesApi = routinesDeps({
  keys,
  db: getDb,
  seal: () => connectorsSetup.key,
  signer: () => authKeys.signer,
  now: () => Date.now(),
  live: live.hub,
}, authKeys);
const dispatch = new AgentDispatch(boxesApi);
const routinesApi: RoutinesDeps = { ...boxesApi, agents: dispatch };
const chatsApi: ChatsApiDeps = routinesApi;

const agentChatsApi: AgentChatsDeps = {
  ...chatsApi,
  identities: enrollmentApi.store,
  nonces: agentModelsApi.nonces,
  auth: enrollmentApi.auth,
};

const agentSessionsApi: AgentSessionsDeps = {
  db: getDb,
  seal: () => connectorsSetup.key,
  now: () => Date.now(),
  identities: enrollmentApi.store,
  nonces: agentModelsApi.nonces,
  auth: enrollmentApi.auth,
};

const sessionPagesApi: SessionPagesDeps = { keys, db: getDb, seal: () => connectorsSetup.key, now: () => Date.now() };

const skillsApi: SkillsApiDeps = {
  keys,
  organizations: (userId) => copyOrganizations(directory, userId),
  db: getDb,
  seal: () => connectorsSetup.key,
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
};

const memoryApi: MemoryApiDeps = { keys, db: getDb, seal: () => connectorsSetup.key, now: () => Date.now() };
const rolesApi: RolesApiDeps = { keys, db: getDb, now: () => Date.now() };

const agentMemoryApi: AgentMemoryDeps = {
  ...memoryApi,
  identities: enrollmentApi.store,
  nonces: agentModelsApi.nonces,
  auth: enrollmentApi.auth,
};

const remoteAgentsApi: RemoteAgentsApiDeps = { keys, db: getDb, now: () => Date.now(), seal: () => connectorsSetup.key };

const alertsApi: AgentAlertsDeps = { keys, db: getDb, now: () => Date.now() };

const accessApi: AccessApiDeps = { keys, db: getDb, now: () => Date.now(), seal: () => connectorsSetup.key };

const pushDevicesApi: PushDevicesDeps = { keys, db: getDb, now: () => Date.now() };

function handleHealth(req: IncomingMessage, res: ServerResponse, draining: boolean): boolean {
  const path = (req.url ?? '').split('?')[0];
  if (path !== '/health' && path !== '/healthz') return false;
  res
    .writeHead(draining ? 503 : 200, { 'content-type': 'application/json' })
    .end(JSON.stringify({ status: draining ? 'stopping' : 'ok', version: METRO_VERSION, uptime: Math.round(process.uptime()) }));
  return true;
}

const icons = { favicons: new Favicons(egressFetch(), () => Date.now()), declared: (origin: string) => declaredIcons(getDb(), origin), now: () => Date.now() };

const HANDLERS: ((req: IncomingMessage, res: ServerResponse) => boolean)[] = [
  (req, res) => handleJwksRequest(req, res, authKeys),
  (req, res) => handleIconRequest(req, res, icons),
  (req, res) => handleModeRequest(req, res, mode),
  (req, res) => handleAuthApiRequest(req, res, authApi),
  (req, res) => handleLiveRequest(req, res, { keys, hub: live.hub }),
  (req, res) => handleNewsRequest(req, res, { keys, db: getDb }),
  (req, res) => handleAccessApiRequest(req, res, accessApi),
  (req, res) => handleMembersApiRequest(req, res, authApi),
  (req, res) => handleAdminApiRequest(req, res, adminApi),
  (req, res) => handleDeletionApiRequest(req, res, deletionApi),
  (req, res) => handleEnrollmentRequest(req, res, enrollmentApi),
  (req, res) => handleAgentModelsRequest(req, res, agentModelsApi),
  (req, res) => handleAgentChatsRequest(req, res, agentChatsApi),
  (req, res) => handleAgentSessionsRequest(req, res, agentSessionsApi),
  (req, res) => handleSessionImportRequest(req, res, sessionPagesApi),
  (req, res) => handleSessionPagesRequest(req, res, sessionPagesApi),
  (req, res) => handleSharedChatsRequest(req, res, chatsApi),
  (req, res) => handleChatsApiRequest(req, res, chatsApi),
  (req, res) => handleRoutinesRequest(req, res, routinesApi),
  (req, res) => handleSkillsApiRequest(req, res, skillsApi),
  (req, res) => handleAgentMemoryRequest(req, res, agentMemoryApi),
  (req, res) => handleMemoryApiRequest(req, res, memoryApi),
  (req, res) => handleRolesApiRequest(req, res, rolesApi),
  (req, res) => handleAgentAlertsRequest(req, res, alertsApi),
  (req, res) => handleRemoteAgentsRequest(req, res, remoteAgentsApi),
  (req, res) => handleOauthGrantsRequest(req, res, remoteAgentsApi),
  (req, res) => handlePushDevicesRequest(req, res, pushDevicesApi),
  (req, res) => handleConnectorsApiRequest(req, res, connectorsApi),
  (req, res) => handleModelsApiRequest(req, res, modelsApi),
  (req, res) => handleServersApiRequest(req, res, serversApi),
];

function handleApiRequest(req: IncomingMessage, res: ServerResponse): void {
  if (HANDLERS.some((handle) => handle(req, res))) return;
  res.writeHead(404).end();
}

const server = createServer();
const drain = new Drain(server, (code) => process.exit(code), () => { live.hub.endAll(); });

server.on('request', (req: IncomingMessage, res: ServerResponse) => {
  drain.track(res);
  if (drain.draining) res.setHeader('connection', 'close');
  try {
    if (!handleHealth(req, res, drain.draining)) handleApiRequest(req, res);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'api: request failed');
    if (!res.headersSent) res.writeHead(500).end();
  }
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { drain.start(); });

server.listen(PORT, HOST, () => {
  announceConnectorsSetup(connectorsSetup);
  announceSigningKeys(authKeys);
  announceAccounts(configuredProviders(providers), authKeys.signer !== null);
  announceStateKey(stateKey);
  log.info({ host: HOST, port: PORT, version: METRO_VERSION }, 'api ready');
  startPhonePush(getDb, async (owner) => (await directory.listMembers(owner)).map((member) => member.userId));
  startRoutines(routinesApi);
  dispatch.start();
  startSkillsLoop(skillsApi);
  startSessionTimes({ db: getDb, seal: () => connectorsSetup.key });
  live.start();
});

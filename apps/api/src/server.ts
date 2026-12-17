import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { handleModeRequest, type ModeInfo } from '@metro-labs/http/mode-api';
import { filled } from '@metro-labs/http/user-token';
import { handleAuthApiRequest } from './auth/routes.js';
import { handleMembersApiRequest } from './auth/members.js';
import { handleAccessApiRequest, type AccessApiDeps } from './access/api.js';
import { handleAdminApiRequest, type AdminApiDeps } from './admin.js';
import { announceStateKey, stateKeyFrom } from './auth/state-seal.js';
import { metroDirectory } from './auth/directory.js';
import { announceAccounts, configuredProviders, readProviders, signInChoices } from './auth/providers.js';
import { announceSigningKeys, handleJwksRequest, readSigningKeys } from './auth/signing-keys.js';
import {
  addLaunchedServer,
  addRemoteAgentForOwner,
  addServerForOwner,
  deleteServerForOwner,
  deleteServerRow,
  deletionRowById,
  deletionRowForOwner,
  instanceForOwner,
  launchForOwner,
  listAllServers,
  listServersForOwner,
  ownerOf,
  renameServerForOwner,
  setAvatarForOwner, moveServerForOwner } from './db/servers.js';
import { announceLaunchConfig, readLaunchConfig } from './launch-config.js';
import { bootView, launchBox } from './aws/launch.js';
import { describeInstance, describeInstanceTypes, describeRegions } from './aws/ec2.js';
import { access } from './aws/access.js';
import { callerIdentity } from './aws/sts.js';
import { publishTemplate, templatesOf } from './aws/templates.js';
import { describeInstanceFacts, listInstances, tagInstance } from './aws/teardown.js';
import { dbAws } from './db/aws.js';
import { handleAwsConnectionsRequest, type AwsConnectionsDeps } from './aws-connections.js';
import { handleServerLinkRequest, type ServerLinkDeps } from './server-link.js';
import { gbMonthPrice, hourlyPrice } from './aws/pricing.js';
import { LIVE_RESIZE } from './aws/resize.js';
import { LIVE_DELETION } from './aws/deletion.js';
import { LIVE_GROW } from './aws/grow.js';
import { handleLaunchApiRequest, type LaunchApiDeps } from './launch.js';
import { handleSizeApiRequest, resizing, type SizeApiDeps } from './size.js';
import { handleDeletionApiRequest, type DeletionApiDeps } from './deletion.js';
import { growing, handleStorageApiRequest, type StorageApiDeps } from './storage.js';
import { handleServersApiRequest, type ServersApiDeps } from './servers.js';
import { handleUsageApiRequest, LIVE_METRICS, type MetricsCore, type UsageApiDeps } from './usage.js';
import { handleLatestApiRequest, type LatestApiDeps } from './usage-latest.js';
import { usageRowForOwner, usageRowsForOwner } from './db/usage.js';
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
import { dropPushTokens, pushTokensOf } from './db/push-devices.js';
import { PushSender } from './push/sender.js';
import { startPushOutbox } from './push/outbox.js';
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
import { codexLogins, deviceLogins, geminiLogins, openrouterLogins, type ModelsDeps } from './models/deps.js';
import { ListCache } from './models/list-cache.js';
import { OPENROUTER_CALLBACK } from './models/openrouter-login.js';
import { randomBytes } from 'node:crypto';
import { handleChatsApiRequest, type ChatsApiDeps } from './chats/api.js';
import { handleSharedChatsRequest } from './chats/shared.js';
import { handleAgentChatsRequest, type AgentChatsDeps } from './chats/agent-api.js';
import { handleAgentSessionsRequest, sessionSavers, type AgentSessionsDeps } from './sessions/agent-api.js';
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
  agentsOf: listServersForOwner,
};
const changing = (region: string, instanceId: string): boolean => resizing(region, instanceId) || growing(region, instanceId);
const deletionCore = { config: () => readLaunchConfig(), resizing: changing, aws: LIVE_DELETION };
const metricsCore: MetricsCore = { config: () => readLaunchConfig(), aws: LIVE_METRICS, now: () => Date.now() };
const adminApi: AdminApiDeps = {
  ...authApi,
  agents: listAllServers,
  deletion: { ...deletionCore, lookup: deletionRowById, remove: deleteServerRow },
  organizationDeletion: organizationDeletionStore(getDb),
};
const machineAccess = accessReader(getDb);
const gate = machineGate(machineAccess);
const usageApi: UsageApiDeps = { ...metricsCore, lookup: usageRowForOwner, keys, gate };
const latestApi: LatestApiDeps = { ...metricsCore, rows: usageRowsForOwner, keys, access: machineAccess };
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
const launchApi: LaunchApiDeps = {
  config: () => readLaunchConfig(),
  launch: (input) => launchBox(input),
  regions: describeRegions,
  state: describeInstance,
  boot: bootView,
  record: addLaunchedServer,
  lookup: launchForOwner,
  now: () => Date.now(),
  keys,
  gate,
};

const sizeApi: SizeApiDeps = {
  config: () => readLaunchConfig(),
  lookup: instanceForOwner,
  aws: LIVE_RESIZE,
  sizes: { types: describeInstanceTypes, price: hourlyPrice, now: () => Date.now() },
  growing,
  keys,
  gate,
};

const storageApi: StorageApiDeps = {
  config: () => readLaunchConfig(),
  lookup: deletionRowForOwner,
  aws: LIVE_GROW,
  price: gbMonthPrice,
  resizing,
  keys,
  gate,
};

const deletionApi: DeletionApiDeps = { ...deletionCore, lookup: deletionRowForOwner, remove: (owner, id) => deleteServerRow(ownerOf(owner), id), keys, gate };

const awsApi: AwsConnectionsDeps = {
  config: () => readLaunchConfig(),
  templates: () => templatesOf(process.env.METRO_AWS_TEMPLATES ?? ''),
  store: dbAws,
  access,
  aws: { caller: callerIdentity, regions: describeRegions, instances: listInstances, publish: publishTemplate },
  externalId: () => randomBytes(24).toString('base64url'),
  now: () => Date.now(),
  keys,
};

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

const chatsApi: ChatsApiDeps = {
  keys,
  db: getDb,
  seal: () => connectorsSetup.key,
  signer: () => authKeys.signer,
  now: () => Date.now(),
};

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
  saves: sessionSavers(process.env.METRO_SESSIONS_AGENTS),
  identities: enrollmentApi.store,
  nonces: agentModelsApi.nonces,
  auth: enrollmentApi.auth,
};

const sessionPagesApi: SessionPagesDeps = { keys, db: getDb, seal: () => connectorsSetup.key, now: () => Date.now(), saves: agentSessionsApi.saves };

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

const linkApi: ServerLinkDeps = {
  config: () => readLaunchConfig(),
  lookup: deletionRowForOwner,
  store: dbAws,
  access,
  aws: { describe: describeInstanceFacts, tag: tagInstance },
  keys,
  gate,
};

function handleHealth(req: IncomingMessage, res: ServerResponse): boolean {
  const path = (req.url ?? '').split('?')[0];
  if (path !== '/health' && path !== '/healthz') return false;
  res
    .writeHead(200, { 'content-type': 'application/json' })
    .end(JSON.stringify({ status: 'ok', version: METRO_VERSION, uptime: Math.round(process.uptime()) }));
  return true;
}

const icons = { favicons: new Favicons(egressFetch(), () => Date.now()), declared: (origin: string) => declaredIcons(getDb(), origin), now: () => Date.now() };

const HANDLERS: ((req: IncomingMessage, res: ServerResponse) => boolean)[] = [
  handleHealth,
  (req, res) => handleJwksRequest(req, res, authKeys),
  (req, res) => handleIconRequest(req, res, icons),
  (req, res) => handleModeRequest(req, res, mode),
  (req, res) => handleAuthApiRequest(req, res, authApi),
  (req, res) => handleAccessApiRequest(req, res, accessApi),
  (req, res) => handleMembersApiRequest(req, res, authApi),
  (req, res) => handleAdminApiRequest(req, res, adminApi),
  (req, res) => handleSizeApiRequest(req, res, sizeApi),
  (req, res) => handleStorageApiRequest(req, res, storageApi),
  (req, res) => handleDeletionApiRequest(req, res, deletionApi),
  (req, res) => handleUsageApiRequest(req, res, usageApi),
  (req, res) => handleServerLinkRequest(req, res, linkApi),
  (req, res) => handleAwsConnectionsRequest(req, res, awsApi),
  (req, res) => handleLatestApiRequest(req, res, latestApi),
  (req, res) => handleEnrollmentRequest(req, res, enrollmentApi),
  (req, res) => handleAgentModelsRequest(req, res, agentModelsApi),
  (req, res) => handleAgentChatsRequest(req, res, agentChatsApi),
  (req, res) => handleAgentSessionsRequest(req, res, agentSessionsApi),
  (req, res) => handleSessionImportRequest(req, res, sessionPagesApi),
  (req, res) => handleSessionPagesRequest(req, res, sessionPagesApi),
  (req, res) => handleSharedChatsRequest(req, res, chatsApi),
  (req, res) => handleChatsApiRequest(req, res, chatsApi),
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
  (req, res) => handleLaunchApiRequest(req, res, launchApi),
];

function handleApiRequest(req: IncomingMessage, res: ServerResponse): void {
  if (HANDLERS.some((handle) => handle(req, res))) return;
  res.writeHead(404).end();
}

const server = createServer((req, res) => {
  try {
    handleApiRequest(req, res);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'api: request failed');
    if (!res.headersSent) res.writeHead(500).end();
  }
});

function startPhonePush(): void {
  const accessToken = filled(process.env.EXPO_ACCESS_TOKEN);
  const sender = new PushSender({
    fetch: (url, init) => fetch(url, init),
    accessToken,
    members: async (owner) => (await directory.listMembers(owner)).map((member) => member.userId),
    devices: { tokensOf: (users) => pushTokensOf(getDb(), users), drop: (tokens) => dropPushTokens(getDb(), tokens) },
    now: () => Date.now(),
  });
  startPushOutbox({ db: getDb, sender, now: () => Date.now() });
  log.info({ expoAccessToken: accessToken !== null }, 'api: phone notifications are on');
}

server.listen(PORT, HOST, () => {
  announceLaunchConfig(readLaunchConfig());
  announceConnectorsSetup(connectorsSetup);
  announceSigningKeys(authKeys);
  announceAccounts(configuredProviders(providers), authKeys.signer !== null);
  announceStateKey(stateKey);
  log.info({ host: HOST, port: PORT, version: METRO_VERSION }, 'api ready');
  startPhonePush();
  startSkillsLoop(skillsApi);
  startSessionTimes({ db: getDb, seal: () => connectorsSetup.key });
});

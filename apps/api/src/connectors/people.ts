import { putNewest } from '@metro-labs/core/bounded';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import type { FetchLike } from '@metro-labs/core/stations/oauth';
import { ApiError } from '@metro-labs/http/api-error';
import { withRemoteTools, type RemoteCall } from '@metro-labs/http/connector-tools';
import { parsePublicConnectorUrl } from '@metro-labs/http/connector-public-url';
import type { ProfileTool } from '@metro-labs/http/mcp-events';
import { senderListOf } from '@metro-labs/http/sender-list';
import { connectorAuthOf, plainAccount, publicIcons } from '@metro-labs/connectors/catalogue';
import { catalogueCredential, catalogueSecret } from '@metro-labs/connectors/catalogue-auth';
import type { ConnectorRow } from '@metro-labs/connectors/db/connectors';
import type { ConnectorSecret } from '@metro-labs/connectors/model';
import { sealingKey } from '@metro-labs/connectors/setup';
import type { ActionDeps } from './actions.js';

const PEOPLE_MAX = 50;
const AT_ONCE = 4;
const BUDGET_MS = 8_000;
const KEPT_MS = 600_000;
const KEPT_MAX = 2_000;
const TEXT_MAX = 200;
const AVATAR_MAX = 2_048;

export interface SenderCard {
  id: string;
  name?: string;
  handle?: string;
  avatar?: string;
}

const kept = new Map<string, { card: SenderCard; until: number }>();

function textOf(value: unknown, secret: ConnectorSecret): string | null {
  const text = typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, TEXT_MAX) : '';
  return text === '' ? null : plainAccount(text, secret);
}

function avatarOf(value: unknown, secret: ConnectorSecret): string | null {
  if (typeof value !== 'string' || value.length > AVATAR_MAX || !value.startsWith('https://') || !URL.canParse(value)) return null;
  return publicIcons([{ src: value }], secret)[0]?.src ?? null;
}

function cardOf(id: string, result: Record<string, unknown> | null, secret: ConnectorSecret): SenderCard | null {
  const shown = result?.structuredContent;
  if (result?.isError === true || !isRecord(shown)) return null;
  const username = textOf(shown.username, secret);
  const parts = {
    name: textOf(shown.name, secret),
    handle: username === null || username.startsWith('@') ? username : `@${username}`,
    avatar: avatarOf(shown.avatar, secret),
  };
  const known = Object.fromEntries(Object.entries(parts).filter(([, value]) => value !== null));
  return Object.keys(known).length === 0 ? null : { id, ...known };
}

const keyOf = (row: ConnectorRow, profile: ProfileTool, id: string): string => JSON.stringify([row.id, row.authGeneration, profile.tool, profile.argument, id]);

interface Lookup {
  call: RemoteCall;
  row: ConnectorRow;
  secret: ConnectorSecret;
  profile: ProfileTool;
  now: () => number;
}

async function lookUp({ call, row, secret, profile, now }: Lookup, ids: string[]): Promise<void> {
  const waiting = [...ids];
  const next = async (): Promise<void> => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      const card = cardOf(id, await call(profile.tool, { [profile.argument]: id }).catch(() => null), secret);
      if (card !== null) putNewest(kept, keyOf(row, profile, id), { card, until: now() + KEPT_MS }, KEPT_MAX);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, ids.length) }, next));
}

const bounded = (fetchImpl: FetchLike): FetchLike => {
  const deadline = AbortSignal.timeout(BUDGET_MS);
  return (url, init) => fetchImpl(url, { ...init, signal: init?.signal === undefined || init.signal === null ? deadline : AbortSignal.any([deadline, init.signal]) });
};

async function ask(deps: ActionDeps, owner: string, id: string, profile: ProfileTool, ids: string[]): Promise<void> {
  const limited = { ...deps, fetch: bounded(deps.fetch) };
  const row = await catalogueCredential(limited, owner, id);
  const secret = catalogueSecret(sealingKey(deps), row, deps.now());
  await withRemoteTools(parsePublicConnectorUrl(secret.targetUrl), connectorAuthOf(secret), limited.fetch, (call) => lookUp({ call, row, secret, profile, now: deps.now }, ids));
}

export async function connectorPeople(deps: ActionDeps, owner: string, id: string, agent: string): Promise<{ senders: SenderCard[] }> {
  const { connectors, assignments } = await deps.store.list(owner);
  const row = connectors.find((one) => one.id === id);
  const held = assignments.find((one) => one.connector === id && one.agent === agent);
  if (row === undefined || held === undefined) throw new ApiError('that agent does not have this connector', 404);
  const ids = (senderListOf(held.senders) ?? []).filter((entry) => entry !== '*' && !entry.startsWith('@')).slice(0, PEOPLE_MAX);
  const profile = ids.length === 0 ? undefined : (await deps.store.offered([id])).get(id)?.find((event) => event.sender?.profile !== undefined)?.sender?.profile;
  if (profile === undefined) return { senders: [] };
  const known = (entry: string): SenderCard | null => {
    const found = kept.get(keyOf(row, profile, entry));
    return found === undefined || found.until <= deps.now() ? null : found.card;
  };
  const missing = ids.filter((entry) => known(entry) === null);
  if (missing.length > 0)
    await ask(deps, owner, id, profile, missing).catch((err: unknown) => {
      log.warn({ owner, connector: id, reason: err instanceof ApiError ? err.status : 'failed' }, 'org-connectors: the connector could not say who these people are');
    });
  return { senders: ids.flatMap((entry) => known(entry) ?? []) };
}

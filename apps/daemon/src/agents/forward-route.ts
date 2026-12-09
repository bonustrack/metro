import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import type { StationName } from '@metro-labs/core/station-names';
import { ApiError } from '@metro-labs/http/api-error';
import { bodyField, readJsonBody, requireAdmin, sendJson, type ApiSession } from '@metro-labs/http/api-http';
import { parsePublicConnectorUrl } from '@metro-labs/http/connector-public-url';
import { stationByName } from '../stations/registry.js';
import type { OneTimeSecret } from '../stations/attach.js';

export interface Forward {
  url: string;
  secret: string;
}

export type SetForward = (agentId: string, station: StationName, accountId: string, forward: Forward | null) => Promise<void>;

interface ForwardDeps {
  setForward: SetForward;
  syncStations: (station: StationName) => Promise<void>;
}

const SECRET_NOTE =
  'Metro sends it in the X-Telegram-Bot-Api-Secret-Token header of every update, as Telegram does. ' +
  'It is shown once, here, and is never returned by any API again. Setting forwarding again makes a new one.';

function forwardUrl(raw: unknown): URL {
  try {
    return parsePublicConnectorUrl(typeof raw === 'string' ? raw.trim() : raw);
  } catch {
    throw new ApiError('the url must be a public https address, with no user name, password or fragment', 400);
  }
}

const applied = (deps: ForwardDeps, station: StationName): Promise<boolean> =>
  deps.syncStations(station).then(
    () => true,
    (err: unknown) => {
      log.warn({ station, err: errMsg(err) }, 'account-api: station reload failed, forwarding changes at the next boot');
      return false;
    },
  );

export async function handleForward(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ForwardDeps,
  agentId: string,
  target: { station: StationName; accountId: string },
  session: ApiSession | undefined,
): Promise<void> {
  if (session === undefined) throw new ApiError('unauthorized', 401);
  requireAdmin(session);
  const { station, accountId } = target;
  if (stationByName(station)?.forwardsUpdates !== true) throw new ApiError(`${station} cannot forward updates`, 400);
  const where = { agentId, station, accountId };
  if (req.method === 'DELETE') {
    await deps.setForward(agentId, station, accountId, null);
    log.info({ agentId, station, account: accountId }, 'account-api: update forwarding removed');
    sendJson(req, res, 200, { ...where, forward: null, activated: await applied(deps, station) });
    return;
  }
  const url = forwardUrl(bodyField(await readJsonBody(req), 'url'));
  const value = randomBytes(48).toString('base64url');
  await deps.setForward(agentId, station, accountId, { url: url.href, secret: value });
  log.info({ agentId, station, account: accountId, host: url.host }, 'account-api: update forwarding set');
  const secret: OneTimeSecret = { label: 'Secret token', value, note: SECRET_NOTE };
  sendJson(req, res, 200, { ...where, forward: { host: url.host }, secret, activated: await applied(deps, station) });
}

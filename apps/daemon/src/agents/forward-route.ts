import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import type { StationName } from '@metro-labs/core/station-names';
import { ApiError } from '@metro-labs/http/api-error';
import { bodyField, readJsonBody, sendJson } from '@metro-labs/http/api-http';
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

const URL_MAX = 2048;

const SECRET_NOTE =
  'Metro sends it in the X-Telegram-Bot-Api-Secret-Token header of every update, as Telegram does. ' +
  'It is shown once, here, and is never returned by any API again. Setting forwarding again makes a new one.';

function forwardUrl(raw: unknown): URL {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') throw new ApiError('a url is required', 400);
  if (text.length > URL_MAX) throw new ApiError(`the url is longer than ${String(URL_MAX)} characters`, 400);
  if (!URL.canParse(text)) throw new ApiError('that is not a url', 400);
  const url = new URL(text);
  if (url.protocol !== 'https:') throw new ApiError('the url must start with https://', 400);
  if (url.username !== '' || url.password !== '') throw new ApiError('the url must not carry a user name or password', 400);
  return url;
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
): Promise<void> {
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

import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { modelDetailOf } from '@metro-labs/connectors/model-secret';
import { AGAIN, NOT_STARTED } from './claude-signin.js';
import { modelKey, type Caller, type ModelsDeps } from './deps.js';
import { bad, connectionArg } from './input.js';
import { createModel, patchModel } from './manage.js';
import type { ConnectionView } from './view.js';

const CODE_RE = /^[A-Za-z0-9._~#-]{8,1024}$/;

async function subscription(deps: ModelsDeps, owner: string, id: string): Promise<void> {
  const row = await deps.store.find(owner, id);
  if (row?.provider !== 'anthropic' || modelDetailOf(row.detail).subscription !== true) throw new ApiError('no such Claude subscription', 404);
}

export async function beginClaudeLogin(deps: ModelsDeps, caller: Caller, body: unknown): Promise<{ id: string; url: string }> {
  modelKey(deps);
  const connection = connectionArg(body);
  if (connection !== null) await subscription(deps, caller.owner, connection);
  const { ticket, run } = deps.claudeLogins.begin(caller.owner, caller.session.userId, connection);
  try {
    return { id: ticket, url: await run.link };
  } catch (err) {
    deps.claudeLogins.end(ticket);
    log.warn({ err: errMsg(err) }, 'models: Claude Code did not start a sign-in');
    throw new ApiError(NOT_STARTED, 503);
  }
}

function codeOf(body: unknown): string {
  const raw = isRecord(body) && typeof body.code === 'string' ? body.code.trim() : '';
  if (!CODE_RE.test(raw)) throw bad('Paste the code the Claude page shows after you approve, all of it.');
  return raw;
}

export async function finishClaudeLogin(deps: ModelsDeps, caller: Caller, ticket: string, body: unknown): Promise<{ connection: ConnectionView }> {
  const code = codeOf(body);
  const pending = deps.claudeLogins.take(ticket, caller);
  let token: string;
  try {
    token = await pending.run.answer(code);
  } catch (err) {
    log.info({ err: errMsg(err) }, 'models: a Claude sign-in ended without a token');
    throw new ApiError(`Claude did not accept that code; ${AGAIN} and paste the new code`, 400);
  } finally {
    pending.run.stop();
  }
  return pending.connection === null ? createModel(deps, caller, { provider: 'anthropic', label: '', claudeToken: token }) : patchModel(deps, caller, pending.connection, { claudeToken: token });
}

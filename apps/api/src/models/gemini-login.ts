import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { pkcePair } from '@metro-labs/core/stations/oauth';
import { ApiError } from '@metro-labs/http/api-error';
import type { ModelConnectionRow } from '@metro-labs/connectors/db/models';
import { exchangeGeminiCode, geminiAuthorizeUrl, geminiEmail } from '@metro-labs/connectors/gemini-tokens';
import { isGeminiProject, modelDetailOf, modelDetailText, sealModelSecret, type GeminiSecret, type ModelDetail } from '@metro-labs/connectors/model-secret';
import { refused } from './codex-login.js';
import { isoNow, modelKey, type Caller, type GeminiPending, type ModelsDeps } from './deps.js';
import { onboardGemini } from './gemini-setup.js';
import { bad, connectionArg, creator, labelFor, newModelRow, pastedQuery } from './input.js';
import { roomFor } from './manage.js';
import { connectionView, type ConnectionView } from './view.js';

const AGAIN = 'press Sign in with Google again';
const OTHER_ACCOUNT = 'This is another Google account than the one this connection signed in with. Add a new connection for it.';

const noSuchGemini = (): ApiError => new ApiError('no such Gemini connection', 404);

function projectArg(body: unknown): string | null {
  const raw = isRecord(body) ? body.project : undefined;
  if (raw === undefined || raw === null || raw === '') return null;
  const project = typeof raw === 'string' ? raw.trim() : raw;
  if (!isGeminiProject(project)) throw bad('That is not a Google Cloud project id: 6 to 30 lowercase letters, digits and dashes, starting with a letter.');
  return project;
}

async function heldEmail(deps: ModelsDeps, owner: string, id: string): Promise<string | null> {
  const row = await deps.store.find(owner, id);
  if (row?.provider !== 'gemini') throw noSuchGemini();
  return modelDetailOf(row.detail).email ?? null;
}

export async function beginGeminiLogin(deps: ModelsDeps, caller: Caller, body: unknown): Promise<{ authorizeUrl: string }> {
  modelKey(deps);
  const connection = connectionArg(body);
  const project = projectArg(body);
  const email = connection === null ? null : await heldEmail(deps, caller.owner, connection);
  const { verifier, challenge } = pkcePair();
  const pending: GeminiPending = { owner: caller.owner, userId: caller.session.userId, connection, verifier, project };
  const { ticket: state } = deps.geminiLogins.mint(pending, deps.now());
  return { authorizeUrl: geminiAuthorizeUrl(state, challenge, email) };
}

function parseCallback(raw: string): { code: string; state: string } {
  const query = pastedQuery(raw);
  const param = (name: string): string => query.get(name)?.trim() ?? '';
  const error = param('error');
  if (error === 'access_denied') throw bad('you did not allow the sign-in, so nothing was saved');
  if (error !== '') throw bad(`Google stopped the sign-in (${error}); ${AGAIN}`);
  const found = { code: param('code'), state: param('state') };
  if (found.code === '' || found.state === '') throw bad('paste the whole address the browser landed on; it carries code= and state=');
  return found;
}

function takePending(deps: ModelsDeps, caller: Caller, state: string): GeminiPending {
  const started = deps.geminiLogins.peek(state, deps.now());
  if (started === undefined) throw bad(`this sign-in link has expired or was started elsewhere; ${AGAIN}`);
  if (started.owner !== caller.owner || started.userId !== caller.session.userId) throw new ApiError('This sign-in was started by someone else, so it cannot finish here.', 403);
  deps.geminiLogins.take(state, deps.now());
  return started;
}

interface SignedIn {
  secret: GeminiSecret;
  detail: ModelDetail;
}

const sameAccount = (held: string | undefined, now: string | undefined): boolean => held === undefined || now === undefined || held.toLowerCase() === now.toLowerCase();

async function saveGemini(deps: ModelsDeps, caller: Caller, connection: string | null, signedIn: SignedIn): Promise<{ connection: ConnectionView }> {
  const key = modelKey(deps);
  const at = isoNow(deps);
  const detail = modelDetailText({ ...signedIn.detail, signedInAt: at });
  if (connection === null) {
    const taken = await roomFor(deps, caller.owner);
    const row = newModelRow(creator(caller), 'gemini', labelFor(taken, 'gemini', ''), at);
    const made: ModelConnectionRow = { ...row, secret: sealModelSecret(key, row, signedIn.secret), detail };
    await deps.store.create(made);
    log.info({ owner: caller.owner, id: made.id }, 'models: Gemini connected');
    return { connection: connectionView(made) };
  }
  const saved = await deps.store.edit(caller.owner, connection, at, (row) => {
    if (row.provider !== 'gemini') throw noSuchGemini();
    if (!sameAccount(modelDetailOf(row.detail).email, signedIn.detail.email)) throw new ApiError(OTHER_ACCOUNT, 409);
    return { change: { secret: sealModelSecret(key, row, signedIn.secret), detail }, credential: true };
  });
  log.info({ owner: caller.owner, id: saved.id }, 'models: Gemini signed in again');
  return { connection: connectionView(saved) };
}

export async function finishGeminiLogin(deps: ModelsDeps, caller: Caller, body: unknown): Promise<{ connection: ConnectionView }> {
  modelKey(deps);
  const { code, state } = parseCallback(isRecord(body) && typeof body.url === 'string' ? body.url : '');
  const started = takePending(deps, caller, state);
  const grant = await exchangeGeminiCode(code, started.verifier, deps.fetch, deps.now()).catch(refused);
  const [email, onboarded] = await Promise.all([geminiEmail(grant.accessToken, deps.fetch), onboardGemini(grant.accessToken, started.project, deps.fetch)]);
  const detail: ModelDetail = { ...(email === null ? {} : { email }), ...(onboarded.tier === null ? {} : { plan: onboarded.tier }) };
  return saveGemini(deps, caller, started.connection, { secret: { kind: 'gemini', ...grant, project: onboarded.project }, detail });
}

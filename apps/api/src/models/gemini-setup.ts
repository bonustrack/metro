import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import type { FetchLike } from '@metro-labs/core/stations/oauth';
import { ApiError } from '@metro-labs/http/api-error';
import { clientHeaders, clientMetadata, methodUrl, operationUrl, setupBases } from '@metro-labs/http/antigravity';
import { nonEmpty } from '@metro-labs/connectors/codex-tokens';
import { bad } from './input.js';

const FREE_TIER = 'free-tier';
const CALL_TIMEOUT_MS = 20_000;
const POLL_MS = 3000;
const POLL_MAX = 15;
const NO_PROJECT = 'This account holds a Code Assist licence but Google named no project for it: enter the id of the Google Cloud project that carries the licence and sign in again.';
const NO_ASSIGNMENT = 'Google did not assign a Code Assist project to this account: enter the id of the Google Cloud project that carries your licence and sign in again.';

const REASONS: Record<string, string> = {
  DASHER_USER: 'this is a Google Workspace account, and the individual plan needs a personal Google account',
  NON_USER_ACCOUNT: 'this is not a user account',
  RESTRICTED_AGE: 'the account does not meet the age requirement',
  UNSUPPORTED_LOCATION: 'Google does not offer this plan where the account is located',
  UNKNOWN_LOCATION: 'Google could not tell where this account is located',
  RESTRICTED_NETWORK: 'Google restricts the network Metro calls from',
  INELIGIBLE_ACCOUNT: 'Google marks this account as not eligible',
  UNSUPPORTED_CLIENT: 'Google no longer serves the client Metro presents, and nothing in Metro can fix that',
};

interface Onboarded {
  project: string;
  tier: string | null;
}

type Answer = Record<string, unknown>;

class Retryable extends Error {}

const headers = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json', ...clientHeaders() });

async function callOne(base: string, method: string, token: string, body: unknown, fetchImpl: FetchLike): Promise<Answer> {
  let res: Response;
  try {
    res = await fetchImpl(methodUrl(base, method), { method: 'POST', headers: headers(token), body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  } catch {
    throw new Retryable('Metro could not reach Google Code Assist. Try again in a moment.');
  }
  const answer: unknown = await res.json().catch(() => null);
  if (res.ok) return isRecord(answer) ? answer : {};
  const said = (isRecord(answer) && isRecord(answer.error) ? nonEmpty(answer.error.message) : null) ?? `Google Code Assist answered ${String(res.status)} on ${method}`;
  throw res.status >= 500 ? new Retryable(said) : bad(said);
}

async function call(bases: string[], method: string, token: string, body: unknown, fetchImpl: FetchLike): Promise<Answer> {
  let last = 'Metro could not reach Google Code Assist. Try again in a moment.';
  for (const base of bases) {
    try {
      return await callOne(base, method, token, body, fetchImpl);
    } catch (err) {
      if (!(err instanceof Retryable)) throw err;
      last = err.message;
    }
  }
  throw new ApiError(last, 503);
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitOperation(base: string, token: string, first: Answer, fetchImpl: FetchLike): Promise<Answer> {
  let op = first;
  for (let i = 0; op.done !== true && i < POLL_MAX; i += 1) {
    const name = nonEmpty(op.name);
    if (name === null) break;
    await wait(POLL_MS);
    const res = await fetchImpl(operationUrl(base, name), { headers: headers(token), redirect: 'manual', signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const answer: unknown = await res.json().catch(() => null);
    op = isRecord(answer) ? answer : {};
  }
  return op;
}

const records = (value: unknown): Answer[] => (Array.isArray(value) ? value.filter(isRecord) : []);

function refuseIneligible(load: Answer): void {
  if (isRecord(load.currentTier)) return;
  const tiers = records(load.ineligibleTiers);
  if (tiers.length === 0) return;
  const validation = tiers.find((tier) => tier.reasonCode === 'VALIDATION_REQUIRED' && nonEmpty(tier.validationUrl) !== null);
  if (validation !== undefined) throw bad(`Google asks you to validate the account first: open ${nonEmpty(validation.validationUrl) ?? ''} and then sign in again.`);
  const said = tiers.map((tier) => {
    const code = nonEmpty(tier.reasonCode) ?? 'UNKNOWN';
    return `${nonEmpty(tier.reasonMessage) ?? 'not eligible'} (${code}: ${REASONS[code] ?? 'no known reason'})`;
  });
  throw bad(`Google refused this account: ${said.join('; ')}`);
}

const tierName = (tier: unknown): string | null => (isRecord(tier) ? (nonEmpty(tier.name) ?? nonEmpty(tier.id)) : null);

function summary(load: Answer): Answer {
  return {
    current: isRecord(load.currentTier) ? nonEmpty(load.currentTier.id) : null,
    paid: isRecord(load.paidTier) ? nonEmpty(load.paidTier.id) : null,
    allowed: records(load.allowedTiers).map((tier) => `${nonEmpty(tier.id) ?? '?'}${tier.isDefault === true ? '*' : ''}`),
    ineligible: records(load.ineligibleTiers).map((tier) => `${nonEmpty(tier.tierId) ?? '?'}:${nonEmpty(tier.reasonCode) ?? '?'}`),
  };
}

function assignedProject(op: Answer): string | null {
  const response = isRecord(op.response) ? op.response : {};
  return isRecord(response.cloudaicompanionProject) ? nonEmpty(response.cloudaicompanionProject.id) : null;
}

async function onboardNew(load: Answer, token: string, project: string | null, bases: string[], fetchImpl: FetchLike): Promise<Onboarded> {
  const wanted = records(load.allowedTiers).find((tier) => tier.isDefault === true);
  const tierId = nonEmpty(wanted?.id) ?? FREE_TIER;
  const body = { tierId, metadata: clientMetadata(tierId !== FREE_TIER && project !== null ? project : null) };
  const first = await call(bases, 'onboardUser', token, body, fetchImpl);
  const op = await waitOperation(bases[0] ?? '', token, first, fetchImpl);
  const assigned = assignedProject(op) ?? project;
  if (assigned === null) throw bad(NO_ASSIGNMENT);
  return { project: assigned, tier: tierName(wanted) ?? tierId };
}

export async function onboardGemini(token: string, project: string | null, fetchImpl: FetchLike): Promise<Onboarded> {
  const bases = setupBases();
  const asked = { metadata: clientMetadata(project), mode: 1, ...(project === null ? {} : { cloudaicompanionProject: project }) };
  const load = await call(bases, 'loadCodeAssist', token, asked, fetchImpl);
  log.info(summary(load), 'models: Google Code Assist answered the Gemini sign-in');
  refuseIneligible(load);
  if (!isRecord(load.currentTier)) return onboardNew(load, token, project, [...bases].reverse(), fetchImpl);
  const known = nonEmpty(load.cloudaicompanionProject) ?? project;
  if (known === null) throw bad(NO_PROJECT);
  return { project: known, tier: tierName(load.paidTier) ?? tierName(load.currentTier) };
}

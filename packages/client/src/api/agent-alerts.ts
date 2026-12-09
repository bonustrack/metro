import { builtInDaemon } from '../auth/daemon.js';
import { isRecord } from '../read.js';
import { NotFoundError } from './client.js';
import { orgCall } from './org-connectors.js';

export interface ModelAlert {
  agent: string;
  since: number;
  reason: string;
  failures: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function modelAlertOf(raw: unknown): ModelAlert | null {
  if (!isRecord(raw) || raw.kind !== 'model' || typeof raw.agent !== 'string' || typeof raw.reason !== 'string') return null;
  if (!finite(raw.since) || !finite(raw.failures)) return null;
  return { agent: raw.agent, since: raw.since, reason: raw.reason, failures: raw.failures };
}

export function toModelAlerts(body: unknown): ModelAlert[] {
  if (!isRecord(body) || !Array.isArray(body.alerts)) throw new Error('Metro returned an unexpected response.');
  return body.alerts.flatMap((raw) => {
    const alert = modelAlertOf(raw);
    return alert === null ? [] : [alert];
  });
}

export async function fetchModelAlerts(): Promise<ModelAlert[]> {
  try {
    return toModelAlerts(await orgCall({ method: 'GET', base: `${builtInDaemon()}/api/agents/alerts` }));
  } catch (err) {
    if (err instanceof NotFoundError) return [];
    throw err;
  }
}

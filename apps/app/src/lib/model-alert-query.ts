import { useQuery } from '@tanstack/react-query';
import { fetchModelAlerts, type ModelAlert } from '@metro-labs/client/api/agent-alerts';
import { accountScopeIdentity, activeAccount } from '@metro-labs/client/auth/account';
import { alertOf, alertsShown } from './model-alerts.js';
import { orgKey } from './queries.js';
import { useSharedPoll } from './shared-poll.js';

const ALERTS_POLL_MS = 60_000;

export type AlertLookup = (agent: string) => ModelAlert | null | undefined;

export function useModelAlerts(): AlertLookup {
  const shown = alertsShown(activeAccount()?.role);
  const key = orgKey('agent-alerts', String(accountScopeIdentity()));
  useSharedPoll(shown ? [key] : [], ALERTS_POLL_MS);
  const read = useQuery({ queryKey: key, queryFn: fetchModelAlerts, enabled: shown, staleTime: 30_000, retry: false });
  return (agent) => alertOf({ shown, alerts: read.data, failed: read.error !== null }, agent);
}

export function useModelAlert(agent: string | null): ModelAlert | null | undefined {
  const lookup = useModelAlerts();
  return agent === null ? null : lookup(agent);
}

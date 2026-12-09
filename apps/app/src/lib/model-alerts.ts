import type { ModelAlert } from '@metro-labs/client/api/agent-alerts';
import type { Selection } from '@metro-labs/client/selection';
import { sameDay } from './chat-words.js';

const REASON_WORDS: Record<string, string> = {
  rate_limited: "over the plan's limit or rate limit",
  refused: 'the provider refused the account',
  provider_error: 'the provider had errors',
  no_route: 'no model is set up',
};

export interface AlertRead {
  shown: boolean;
  alerts: ModelAlert[] | undefined;
  failed: boolean;
}

export interface AlertWords {
  line: string;
  title: string;
  note: string;
}

export const alertsShown = (role: string | null | undefined): boolean => role === 'admin';

export function alertOf(read: AlertRead, agent: string): ModelAlert | null | undefined {
  if (!read.shown) return null;
  if (read.alerts !== undefined) return read.alerts.find((alert) => alert.agent === agent) ?? null;
  return read.failed ? null : undefined;
}

export const alertTarget = (project: string): Selection => ({ kind: 'model', project });

const reasonWords = (reason: string): string | null => REASON_WORDS[reason] ?? null;

export function sinceWords(since: number, now: number): string {
  const time = new Date(since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay(since, now)) return time;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(since, yesterday.getTime())) return `yesterday ${time}`;
  return `${new Date(since).toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

const callsWords = (count: number): string => (count === 1 ? '1 call has' : `${String(count)} calls have`);

export function alertWords(alert: ModelAlert, now: number): AlertWords {
  const since = sinceWords(alert.since, now);
  const reason = reasonWords(alert.reason);
  const why = reason === null ? '' : `: ${reason}`;
  return {
    line: `Model calls failing since ${since}${why}`,
    title: 'Model calls failing',
    note: `${callsWords(alert.failures)} failed since ${since}${why}.`,
  };
}

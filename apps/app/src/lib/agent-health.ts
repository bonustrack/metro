import type { ModelAlert } from '@metro-labs/client/api/agent-alerts';
import type { ClaudeSessionStatus } from '@metro-labs/client/api/claude-box';
import type { ChannelTrouble } from '@metro-labs/client/api/pair-again';
import type { Selection } from '@metro-labs/client/selection';
import { alertTarget } from './model-alerts.js';

interface Problems {
  trouble: ChannelTrouble | null;
  alert: ModelAlert | null;
}

const NO_PROBLEMS: Problems = { trouble: null, alert: null };

export function healthFix(state: string | undefined, session: ClaudeSessionStatus | undefined, project: string, { trouble, alert }: Problems = NO_PROBLEMS): Selection | undefined {
  if (state === 'stopped') return { kind: 'machine', id: project };
  if (state !== 'live') return undefined;
  if (session !== undefined && !session.running) return { kind: 'claude', project };
  if (alert !== null) return alertTarget(project);
  return trouble === null ? undefined : { kind: 'station', project, accountId: trouble.accountId };
}

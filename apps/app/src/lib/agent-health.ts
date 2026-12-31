import type { ModelAlert } from '@metro-labs/client/api/agent-alerts';
import type { ClaudeSessionStatus } from '@metro-labs/client/api/claude-box';
import type { Selection } from '@metro-labs/client/selection';
import { alertTarget } from './model-alerts.js';

export function healthFix(state: string | undefined, session: ClaudeSessionStatus | undefined, project: string, alert: ModelAlert | null = null): Selection | undefined {
  if (state === 'stopped') return { kind: 'machine', id: project };
  if (state !== 'live') return undefined;
  if (session !== undefined && !session.running) return { kind: 'claude', project };
  return alert === null ? undefined : alertTarget(project);
}

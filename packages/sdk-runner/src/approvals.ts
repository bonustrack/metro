import { approvalId } from '@metro-labs/core/ids';
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { log } from '@metro-labs/core/log';
import type { Asker } from './link.js';

const DENIED = 'The owner did not approve this.';

export interface ApprovalAsk { tool: string; worker: string | null }
type ApprovalWatch = (id: string, ask: ApprovalAsk | null) => void;

export function approvalsThrough(asker: Asker, waiting: ApprovalWatch = () => undefined): CanUseTool {
  return async (tool, input, options) => {
    const { signal } = options;
    const id = approvalId();
    const worker = options.agentID ?? null;
    log.info({ tool, id, worker }, 'sdk-runner: a tool waits for the owner’s approval');
    waiting(id, { tool, worker });
    const behavior = await asker.ask(
      {
        request_id: id,
        tool_name: tool,
        description: [options.description ?? options.title, options.decisionReason].filter(Boolean).join('. '),
        input_preview: JSON.stringify(input),
      },
      signal,
    ).finally(() => { waiting(id, null); });
    log.info({ tool, id, behavior }, 'sdk-runner: the owner answered');
    return behavior === 'allow' && !signal.aborted ? { behavior, updatedInput: input } : { behavior: 'deny', message: DENIED };
  };
}

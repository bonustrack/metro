import { newId } from '@metro-labs/core/ids';
import type { Database } from '@metro-labs/connectors/db/database';
import { CALL_NAME_MAX, recordCall, type CallKind } from '@metro-labs/connectors/db/mcp-calls';
import { quietWrites } from './quiet-writes.js';

const KEY_MAX = 128;
const OUTCOME_MAX = 32;
const MS_MAX = 2_147_483_647;

interface CallRecord {
  connector: string | null;
  connectorKey: string;
  connectorName: string | null;
  tool: string;
  outcome: string;
  ms: number;
  at: number;
  kind?: CallKind;
}

interface CallAgent {
  owner: string;
  agent: string;
}

export interface CallRecorder {
  record: (identity: CallAgent, call: CallRecord) => void;
}

const clampMs = (ms: number): number => Math.min(MS_MAX, Math.max(0, Math.round(ms)));

export function callRecorder(db: () => Database): CallRecorder {
  const run = quietWrites({ table: 'mcp_calls', plural: 'calls', one: 'a call' });
  return {
    record: (identity, call) => {
      run(async () => {
        await recordCall(db(), {
          id: newId(),
          owner: identity.owner,
          agent: identity.agent,
          connector: call.connector,
          connectorKey: call.connectorKey.slice(0, KEY_MAX),
          connectorName: call.connectorName?.slice(0, CALL_NAME_MAX) ?? null,
          tool: call.tool.slice(0, KEY_MAX),
          outcome: call.outcome.slice(0, OUTCOME_MAX),
          ms: clampMs(call.ms),
          at: call.at,
          ...(call.kind === undefined ? {} : { kind: call.kind }),
        });
      });
    },
  };
}

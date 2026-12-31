import type { MetroEvent } from '@metro-labs/core/events';
import { log } from '@metro-labs/core/log';
import { Line } from '@metro-labs/core/lines';
import { soleAgent } from '../agents/load.js';
import { eventInScope } from '../agents/scope.js';
import { metroNotice } from '../channels/notice.js';

export interface OwnerRoute {
  promptLine: (requestId: string) => string | undefined;
  knownLine: () => string | undefined;
  publish: (event: MetroEvent) => void;
}

let route: OwnerRoute | undefined;

export function connectOwnerRoute(next: OwnerRoute | undefined): void {
  route = next;
}

export const ownerPromptLine = (requestId: string): string | undefined => route?.promptLine(requestId);

export function tellAgent(text: string, preferred: string | undefined): void {
  const agent = soleAgent();
  if (route === undefined || agent === null) {
    log.warn('approvals: no agent session is known to tell the answer to');
    return;
  }
  const own = new Set([agent.id]);
  const line = [preferred, route.knownLine()].find((known) => known !== undefined && eventInScope(own, known));
  route.publish(metroNotice(line ?? Line.agent(agent.id), text));
}

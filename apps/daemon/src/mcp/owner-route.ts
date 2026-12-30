import type { MetroEvent } from '@metro-labs/core/events';
import { log } from '@metro-labs/core/log';
import { Line } from '@metro-labs/core/lines';
import { agentIdForLine, lineReceives, soleAgent } from '../agents/map.js';
import { metroNotice } from '../channels/notice.js';

export interface OwnerRoute {
  promptLine: (requestId: string) => string | undefined;
  knownLine: () => string | undefined;
  live: () => boolean;
  publish: (event: MetroEvent) => void;
}

let route: OwnerRoute | undefined;

export function connectOwnerRoute(next: OwnerRoute | undefined): void {
  route = next;
}

export const ownerPromptLine = (requestId: string): string | undefined => route?.promptLine(requestId);

const hasAgent = (line: string): boolean => {
  const chat = Line.parseConnectorChat(line);
  return chat === null ? agentIdForLine(line) !== undefined : chat.agentId === soleAgent()?.id;
};

const reachable = (line: string | undefined): line is string => line !== undefined && hasAgent(line) && lineReceives(line);

const noticeLine = (preferred: string | undefined): string | undefined => [preferred, route?.knownLine()].find(reachable);

export const canTellAgent = (preferred: string | undefined): boolean => route?.live() === true && noticeLine(preferred) !== undefined;

export function tellAgent(text: string, preferred: string | undefined): void {
  const line = noticeLine(preferred);
  if (route === undefined || line === undefined) log.warn('approvals: no chat is known to tell the agent the answer');
  else route.publish(metroNotice(line, text));
}

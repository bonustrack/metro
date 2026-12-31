import { Line } from '@metro-labs/core/lines';

export function eventInScope(allowed: ReadonlySet<string>, line: string): boolean {
  const owner = Line.parseConnector(line) ?? Line.parseConnectorChat(line) ?? Line.parseAgent(line);
  return owner !== null && allowed.has(owner.agentId);
}

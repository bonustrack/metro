export type Line = string & { readonly __line: unique symbol };
export const asLine = (s: string): Line => s as Line;

const PREFIX = 'metro://';
const CONNECTOR = 'connector';
const AGENT = 'agent';
const CONNECTOR_CHAT_RE = /^metro:\/\/connector\/([^/]+)\/([^/]+)\/chat\/([^/]+)$/;
const AGENT_RE = /^metro:\/\/agent\/([^/]+)$/;

export const Line = {
  parse(line: Line | string): { station: string; path: string[] } | null {
    if (!line.startsWith(PREFIX)) return null;
    const rest = line.slice(PREFIX.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) return null;
    const path = rest
      .slice(slash + 1)
      .split('/')
      .filter(Boolean);
    return path.length ? { station: rest.slice(0, slash), path } : null;
  },
  station: (line: Line | string): string | null =>
    Line.parse(line)?.station ?? null,

  agent: (agentId: string): Line => asLine(`${PREFIX}${AGENT}/${agentId}`),
  parseAgent: (line: Line | string): { agentId: string } | null => {
    const agentId = AGENT_RE.exec(line)?.[1];
    return agentId === undefined ? null : { agentId };
  },
  connector: (agentId: string, connectorId: string): Line => asLine(`${PREFIX}${CONNECTOR}/${agentId}/${connectorId}`),
  parseConnector(line: Line | string): { agentId: string; connectorId: string } | null {
    const p = Line.parse(line);
    if (p?.station !== CONNECTOR || p.path.length !== 2 || line !== `${PREFIX}${CONNECTOR}/${p.path.join('/')}`) return null;
    const [agentId, connectorId] = p.path;
    return agentId === undefined || connectorId === undefined ? null : { agentId, connectorId };
  },
  connectorChat: (agentId: string, connectorId: string, chat: string): Line => asLine(`${PREFIX}${CONNECTOR}/${agentId}/${connectorId}/chat/${encodeURIComponent(chat)}`),
  parseConnectorChat(line: Line | string): { agentId: string; connectorId: string; chat: string } | null {
    const match = CONNECTOR_CHAT_RE.exec(line);
    if (match === null) return null;
    const [, agentId = '', connectorId = '', encoded = ''] = match;
    try {
      return { agentId, connectorId, chat: decodeURIComponent(encoded) };
    } catch {
      return null;
    }
  },
};

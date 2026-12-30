export type Line = string & { readonly __line: unique symbol };
export const asLine = (s: string): Line => s as Line;

const PREFIX = 'metro://';
const CONNECTOR = 'connector';
const CONNECTOR_CHAT_RE = /^metro:\/\/connector\/([^/]+)\/([^/]+)\/chat\/([^/]+)$/;

function parseAccountScoped(
  line: Line | string,
  station: string,
  validate?: (resource: string) => boolean,
): { accountId: string; resource: string } | null {
  const p = Line.parse(line);
  if (p?.station !== station || p.path.length !== 2) return null;
  const [accountId, resource] = p.path;
  if (accountId === undefined || resource === undefined) return null;
  if (validate && !validate(resource)) return null;
  return { accountId, resource };
}

const isSnowflake = (s: string): boolean => /^\d+$/.test(s);
const isThreemaResource = (s: string): boolean =>
  /^(?:[A-Z0-9]{8}|\*[A-Z0-9]{7})(?:-[0-9a-f]{16})?$/i.test(s);
const isSignedInt = (s: string): boolean => /^-?\d+$/.test(s);

const topicPart = (topicId: string | undefined): { topicId?: number } | null => {
  if (topicId === undefined) return {};
  return isSnowflake(topicId) ? { topicId: Number(topicId) } : null;
};

type TelegramStation = 'telegram' | 'telegram-bot';

function parseTelegramLine(
  line: Line | string,
  station: TelegramStation,
): { accountId: string; chatId: number; topicId?: number } | null {
  const p = Line.parse(line);
  if (p?.station !== station) return null;
  const [accountId, chatId, topicId, ...extra] = p.path;
  if (accountId === undefined || chatId === undefined || extra.length > 0) return null;
  if (!isSignedInt(chatId)) return null;
  const topic = topicPart(topicId);
  return topic === null ? null : { accountId, chatId: Number(chatId), ...topic };
}

export const Line = {
  webhook: (endpointId: string): Line => asLine(`${PREFIX}webhook/${endpointId}`),
  telegram: (station: TelegramStation, accountId: string, chatId: number | string, topicId?: number): Line =>
    asLine(`${PREFIX}${station}/${accountId}/${chatId}${topicId !== undefined ? `/${topicId}` : ''}`),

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
  isLocal: (line: Line | string): boolean => Line.station(line) === 'claude',

  connector: (agentId: string, connectorId: string): Line => asLine(`${PREFIX}${CONNECTOR}/${agentId}/${connectorId}`),
  isConnector: (line: Line | string): boolean => line === `${PREFIX}${CONNECTOR}` || line.startsWith(`${PREFIX}${CONNECTOR}/`),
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

  parseXmtp: (line: Line | string) => parseAccountScoped(line, 'xmtp'),

  parseDiscord: (line: Line | string) =>
    parseAccountScoped(line, 'discord-bot', isSnowflake),

  parseTelegram: (line: Line | string) => parseTelegramLine(line, 'telegram-bot'),

  parseTelegramUser: (line: Line | string) => parseTelegramLine(line, 'telegram'),

  parseWhatsapp: (line: Line | string) =>
    parseAccountScoped(line, 'whatsapp', (s) => s.includes('@')),

  parseThreema: (line: Line | string) =>
    parseAccountScoped(line, 'threema', isThreemaResource),
};

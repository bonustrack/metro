import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { MetroEvent } from '@metro-labs/core/events';
import { connectorEventChat, connectorEventMeta, isConnectorEvent } from './connector-event.js';
import { isMetroNotice } from './notice.js';

interface InboundDeps {
  mcp: Server;
  log: (...a: unknown[]) => void;
  lastChat?: { line: string | undefined; note: (line: string) => void };
}

function metaOf(event: MetroEvent): Record<string, string> | null {
  if (isConnectorEvent(event)) return connectorEventMeta(event);
  if (isMetroNotice(event)) return { line: event.line, from: event.from, station: event.station, ts: event.ts };
  return null;
}

export class InboundRelay {
  private lastLine: string | undefined;

  constructor(private readonly deps: InboundDeps) {
    this.lastLine = deps.lastChat?.line;
  }

  get knownLine(): string | undefined {
    return this.lastLine;
  }

  async handleEvent(event: MetroEvent): Promise<void> {
    const meta = metaOf(event);
    if (meta === null) {
      this.deps.log('drop: neither a connector event nor a metro notice', event.id);
      return;
    }
    const chat = connectorEventChat(event);
    if (chat !== null) {
      this.lastLine = chat;
      this.deps.lastChat?.note(chat);
    }
    await this.deps.mcp.notification({ method: 'notifications/claude/channel', params: { content: event.text ?? '', meta } });
  }
}

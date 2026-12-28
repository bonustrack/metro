import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { errMsg } from '@metro-labs/core/log';
import { CHAT_MCP_INSTRUCTIONS, MCP_INSTRUCTIONS } from './instructions.js';
import { registerToolHandlers } from './tool-dispatch.js';
import type { JobEnd } from '@metro-labs/core/chat-job';
import { computerFor, type ComputerMode, type ComputerSession } from '../computer/session.js';
import { channelLog, sessionTransport } from './session.js';

export const SIDE_MAX = 48;
export const SIDE_IDLE_MS = 10 * 60_000;

export interface SideMark {
  chat?: boolean;
  computer?: ComputerMode | null;
  stream?: string | null;
  tools?: boolean;
  ephemeral?: boolean;
}

export type JobEnded = (stream: string, job: JobEnd) => void;

interface Settled {
  chat: boolean;
  computer: ComputerMode | null;
  stream: string | null;
  chatTools: boolean;
  ephemeral: boolean;
}

function settled(mark: SideMark): Settled {
  const chat = mark.chat === true;
  const stream = mark.stream ?? null;
  const ephemeral = chat && mark.ephemeral === true;
  return { chat, computer: mark.computer ?? null, stream, chatTools: chat && mark.tools === true && stream !== null, ephemeral };
}

interface Side {
  server: Server;
  transport: StreamableHTTPServerTransport;
  usedAt: number;
  busy: number;
  stream: string | null;
  machine: ComputerSession | undefined;
}

const held = (side: Side): boolean => side.busy > 0 || (side.stream !== null && (side.machine?.jobs.live ?? 0) > 0);

export class SideSessions {
  private readonly open = new Map<string, Side>();
  private readonly byTransport = new WeakMap<StreamableHTTPServerTransport, Side>();
  private readonly starting = new Map<string, Promise<StreamableHTTPServerTransport>>();

  constructor(
    private readonly onSent: (messageId: string) => void,
    private readonly now: () => number = Date.now,
    private readonly jobEnded: JobEnded = () => undefined,
  ) {}

  get size(): number {
    return this.open.size;
  }

  liveJobs(stream: string): number {
    return [...this.open.values()].reduce((sum, side) => sum + (side.stream === stream ? (side.machine?.jobs.live ?? 0) : 0), 0);
  }

  readonly endStream = (stream: string): void => {
    for (const [id, side] of this.open) {
      if (side.stream !== stream) continue;
      this.drop(id).catch((err: unknown) => {
        channelLog('session: closing the side session of an ended chat process failed', errMsg(err));
      });
    }
  };

  find(id: string): StreamableHTTPServerTransport | undefined {
    this.sweep();
    const side = this.open.get(id);
    if (side === undefined) return undefined;
    side.usedAt = this.now();
    return side.transport;
  }

  start(adoptId?: string, mark: SideMark = {}): Promise<StreamableHTTPServerTransport> {
    if (adoptId !== undefined) {
      const pending = this.starting.get(adoptId);
      if (pending !== undefined) return pending;
    }
    const id = adoptId ?? randomUUID();
    const started = this.create(id, adoptId !== undefined, mark).finally(() => {
      this.starting.delete(id);
    });
    this.starting.set(id, started);
    return started;
  }

  serving(transport: StreamableHTTPServerTransport, res: ServerResponse): void {
    const side = this.byTransport.get(transport);
    if (side === undefined) return;
    side.busy += 1;
    side.usedAt = this.now();
    res.once('close', () => {
      side.busy -= 1;
      side.usedAt = this.now();
    });
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.open.keys()].map((id) => this.drop(id)));
  }

  private async create(id: string, adopted: boolean, mark: SideMark): Promise<StreamableHTTPServerTransport> {
    const { chat, computer, stream, chatTools, ephemeral } = settled(mark);
    this.sweep();
    await Promise.all(this.leastRecent(this.open.size - SIDE_MAX + 1).map((old) => this.drop(old)));
    const server = new Server({ name: 'metro', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: chat ? CHAT_MCP_INSTRUCTIONS : MCP_INSTRUCTIONS });
    const machine = computerFor(computer, stream === null ? undefined : (job) => { this.jobEnded(stream, job); });
    registerToolHandlers(server, undefined, { onSent: this.onSent, chat, ...(chat && stream !== null ? { stream } : {}), ...(machine === undefined ? {} : { computer: machine }), ...(chatTools ? { chatTools } : {}), ...(ephemeral ? { ephemeral } : {}) });
    const transport = sessionTransport(id, undefined, adopted);
    await server.connect(transport);
    server.onclose = (): void => {
      machine?.close();
      if (this.open.get(id)?.server === server) this.open.delete(id);
    };
    const side: Side = { server, transport, usedAt: this.now(), busy: 0, stream, machine };
    this.open.set(id, side);
    this.byTransport.set(transport, side);
    channelLog('session: side session opened, the agent session is kept', 'id', id, 'adopted', adopted, 'chat', chat, 'computer', computer, 'chat tools', chatTools, 'open', this.open.size);
    return transport;
  }

  private leastRecent(count: number): string[] {
    if (count <= 0) return [];
    return [...this.open].filter(([, side]) => !held(side)).sort((a, b) => a[1].usedAt - b[1].usedAt).slice(0, count).map(([id]) => id);
  }

  private sweep(): void {
    const cutoff = this.now() - SIDE_IDLE_MS;
    for (const [id, side] of this.open) {
      if (!held(side) && side.usedAt < cutoff) {
        this.drop(id).catch((err: unknown) => {
          channelLog('session: closing an idle side session failed', errMsg(err));
        });
      }
    }
  }

  private async drop(id: string): Promise<void> {
    const side = this.open.get(id);
    if (side === undefined) return;
    this.open.delete(id);
    await side.server.close().catch((err: unknown) => {
      channelLog('session: closing a side session failed', errMsg(err));
    });
  }
}

import { isRecord } from '@metro-labs/core/is-record';
import { PHONE_CLOSE, PHONE_COMMAND_MAX, phoneCommand, type PhoneCommand } from '@metro-labs/core/phone-browser';
import type { PhoneResult } from './phone.js';

const BUSY_MS = 10_000;
const TRIES = [1000, 2000, 4000, 8000, 15_000];
const LAST_WORDS_MS = 300;

export type LinkState = 'connecting' | 'on' | 'away' | 'ended';

export interface LinkHost {
  url: () => Promise<string>;
  refused: (err: unknown) => boolean;
  run: (command: PhoneCommand) => Promise<PhoneResult>;
  changed: (state: LinkState, why: string) => void;
}

interface Asked {
  id: number;
  command: PhoneCommand | null;
}

const UNKNOWN: PhoneResult = { ok: false, text: 'This version of the Metro app does not know that action. Use another one, or ask the person to update the app.' };

function askedOf(data: unknown): Asked | null {
  if (typeof data !== 'string' || data.length > PHONE_COMMAND_MAX) return null;
  try {
    const value: unknown = JSON.parse(data);
    return isRecord(value) && typeof value.id === 'number' ? { id: value.id, command: phoneCommand(value.command) } : null;
  } catch {
    return null;
  }
}

const ENDED = new Map<number, string>([
  [PHONE_CLOSE.replaced, 'The phone browser of this chat is open on another phone now.'],
  [PHONE_CLOSE.access, 'You can no longer let the agent use the phone browser in this chat.'],
]);

export class PhoneLink {
  private socket: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private state: LinkState = 'away';
  private failures = 0;
  private attempt = 0;

  constructor(private readonly host: LinkHost) {}

  private show(state: LinkState, why = ''): void {
    if (this.state === 'ended') return;
    this.state = state;
    this.host.changed(state, why);
  }

  connect(): void {
    if (this.state === 'ended' || this.socket !== null) return;
    clearTimeout(this.timer);
    this.attempt += 1;
    const { attempt } = this;
    this.show('connecting');
    this.host.url().then((url) => {
      if (attempt === this.attempt) this.open(url);
    }).catch((err: unknown) => {
      if (attempt !== this.attempt) return;
      if (this.host.refused(err)) this.show('ended', 'Metro did not let this phone connect to the agent. Open the phone browser again.');
      else this.retry();
    });
  }

  private open(url: string): void {
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.failures = 0;
      this.show('on');
    };
    socket.onmessage = ({ data }: { data: unknown }) => {
      const asked = askedOf(data);
      if (this.socket !== socket) return;
      if (asked === null) socket.close();
      else this.answer(socket, asked).catch(() => { socket.close(); });
    };
    socket.onerror = () => { socket.close(); };
    socket.onclose = ({ code }: { code?: number }) => {
      if (this.socket !== socket) return;
      this.socket = null;
      const why = ENDED.get(code ?? 0);
      if (why === undefined) this.retry();
      else this.show('ended', why);
    };
  }

  private async answer(socket: WebSocket, { id, command }: Asked): Promise<void> {
    const send = (value: Record<string, unknown>): void => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id, ...value })); };
    const busy = setInterval(() => { send({ busy: true }); }, BUSY_MS);
    try {
      const { end, ...said } = command === null ? UNKNOWN : await this.host.run(command);
      send(said);
      if (end === true) setTimeout(() => { this.end('The agent is done and closed the phone browser.', 1000); }, LAST_WORDS_MS);
    } finally {
      clearInterval(busy);
    }
  }

  private retry(): void {
    this.show('connecting', 'No connection to the agent. Trying again.');
    this.timer = setTimeout(() => { this.connect(); }, TRIES[Math.min(this.failures, TRIES.length - 1)]);
    this.failures += 1;
  }

  private drop(code: number): void {
    clearTimeout(this.timer);
    this.attempt += 1;
    const { socket } = this;
    this.socket = null;
    socket?.close(code);
  }

  away(): void {
    this.drop(1000);
    this.failures = 0;
    this.show('away');
  }

  end(why: string, code: number = PHONE_CLOSE.stopped): void {
    this.drop(code);
    this.show('ended', why);
  }
}

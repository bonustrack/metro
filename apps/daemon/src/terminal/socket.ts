import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { errMsg, log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { takeTerminalTicket, type TerminalGrant } from './tickets.js';
import { runCommand } from '../agent-user/agent-async.js';
import { asAgent, tmuxBin } from '../agent-user/user.js';

const TICKET_PATH = /^\/api\/terminal\/([A-Za-z0-9_-]{43})$/;
const MAX_MESSAGE = 1024 * 1024;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 36;
const MAX_DIMENSION = 500;
const RESIZE_LIMITS = { timeoutMs: 10_000, outputMax: 64 * 1024 };

export interface TerminalSocketDeps {
  command: (session: string) => string[] | Promise<string[]>;
  takeTicket?: (ticket: string) => TerminalGrant | null;
}

const rawBytes = (data: RawData): Buffer =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);

export const resizeWindowArgs = (session: string, cols: number, rows: number): string[] => [
  'resize-window',
  '-t',
  `${session}:`,
  '-x',
  String(cols),
  '-y',
  String(rows),
];

function sizeTmuxWindow(command: string[], session: string, cols: number, rows: number): void {
  const tmux = tmuxBin();
  if (!command.includes(tmux)) return;
  runCommand(asAgent(tmux, resizeWindowArgs(session, cols, rows)), 'tmux', RESIZE_LIMITS)
    .then((run) => {
      if (run.status !== 0) log.warn({ code: run.status, session, cols, rows }, 'terminal: tmux refused the window resize');
    })
    .catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'terminal: resize-window could not run');
    });
}

const dimension = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isInteger(raw) && raw > 1 && raw <= MAX_DIMENSION ? raw : null;

function sizeFrom(control: unknown): { cols: number; rows: number } | null {
  if (!isRecord(control)) return null;
  const cols = dimension(control.cols);
  const rows = dimension(control.rows);
  return cols === null || rows === null ? null : { cols, rows };
}

function runTerminal(ws: WebSocket, command: string[], subject: string, session: string): void {
  const terminal = new Bun.Terminal({
    cols: DEFAULT_COLS,
    rows: DEFAULT_ROWS,
    data: (_term, chunk) => {
      if (ws.readyState === ws.OPEN) ws.send(chunk);
    },
  });
  const proc = Bun.spawn(command, {
    terminal,
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
  });
  log.info({ subject, pid: proc.pid, command: command[0] }, 'terminal: opened');
  ws.on('message', (data, isBinary) => {
    const bytes = rawBytes(data);
    if (isBinary) {
      terminal.write(bytes);
      return;
    }
    try {
      const size = sizeFrom(JSON.parse(bytes.toString('utf8')));
      if (size !== null) {
        terminal.resize(size.cols, size.rows);
        proc.kill('SIGWINCH');
        sizeTmuxWindow(command, session, size.cols, size.rows);
      }
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'terminal: bad control frame');
    }
  });
  ws.on('close', () => {
    proc.kill();
    terminal.close();
    log.info({ subject, pid: proc.pid }, 'terminal: closed by the page');
  });
  proc.exited
    .then((code) => {
      if (ws.readyState === ws.OPEN) ws.close(1000, `exit ${String(code)}`);
      terminal.close();
    })
    .catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'terminal: exit watch failed');
    });
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${String(status)} ${text}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function attachTerminalSockets(server: Server, deps: TerminalSocketDeps | undefined, other?: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  const take = deps?.takeTicket ?? takeTerminalTicket;
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (other?.(req, socket, head)) return;
    const path = (req.url ?? '').split('?')[0] ?? '';
    const found = TICKET_PATH.exec(path);
    if (!found || !deps) {
      refuse(socket, 404, 'Not Found');
      return;
    }
    const grant = take(found[1] ?? '');
    if (grant === null) {
      refuse(socket, 401, 'Unauthorized');
      return;
    }
    Promise.resolve(deps.command(grant.session))
      .then((command) => {
        wss.handleUpgrade(req, socket, head, (ws) => {
          runTerminal(ws, command, grant.subject, grant.session);
        });
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'terminal: could not open');
        refuse(socket, 503, 'Service Unavailable');
      });
  });
}

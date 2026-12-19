import { timingSafeEqual } from 'node:crypto';

export const RUNNER_PROXY_HOSTS: ReadonlySet<string> = new Set([
  'daily-cloudcode-pa.googleapis.com',
  'aicode.googleapis.com',
  'oauth2.googleapis.com',
  'www.googleapis.com',
]);

const HEAD_MAX = 8 * 1024;
const HEAD_END = Buffer.from('\r\n\r\n');
const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
const REQUEST_LINE_RE = new RegExp(`^(${TOKEN}) (\\S+) HTTP/1\\.[01]$`);
const HEADER_RE = new RegExp(`^(${TOKEN}):[ \\t]*(.*?)[ \\t]*$`);
const BASIC_RE = /^basic[ \t]+([A-Za-z0-9+/]+={0,2})$/i;
const AUTHORITY_RE = /^([^\s:/@[\]]+):(\d{1,5})$/;
const FORWARDED = ['x-forwarded-for', 'x-forwarded-host'] as const;
const LOG_TEXT_MAX = 255;
const REALM = 'metro-runner';

export interface ProxyHead {
  method: string;
  target: string;
  headers: Map<string, string[]>;
}

type HeadRead = { state: 'more' } | { state: 'over' } | { state: 'done'; head: ProxyHead | null; rest: Buffer };

type Verdict = { ok: true; host: string } | { ok: false; status: number; refused?: { host: string | null; port: string | null } };

export function readHead(buffer: Buffer): HeadRead {
  const end = buffer.indexOf(HEAD_END);
  if (end === -1) return buffer.length >= HEAD_MAX ? { state: 'over' } : { state: 'more' };
  if (end + HEAD_END.length > HEAD_MAX) return { state: 'over' };
  return { state: 'done', head: parseHead(buffer.subarray(0, end).toString('latin1')), rest: buffer.subarray(end + HEAD_END.length) };
}

function parseHead(text: string): ProxyHead | null {
  const [first = '', ...lines] = text.split('\r\n');
  const request = REQUEST_LINE_RE.exec(first);
  if (request?.[1] === undefined || request[2] === undefined) return null;
  const headers = new Map<string, string[]>();
  for (const line of lines) {
    const header = HEADER_RE.exec(line);
    if (header?.[1] === undefined || header[2] === undefined) return null;
    const name = header[1].toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), header[2]]);
  }
  return { method: request[1], target: request[2], headers };
}

function keyMatches(head: ProxyHead, key: string): boolean {
  const values = head.headers.get('proxy-authorization');
  if (values?.length !== 1 || values[0] === undefined) return false;
  const basic = BASIC_RE.exec(values[0])?.[1];
  if (basic === undefined) return false;
  const pair = Buffer.from(basic, 'base64').toString('utf8');
  const colon = pair.indexOf(':');
  if (colon === -1) return false;
  const given = Buffer.from(pair.slice(colon + 1));
  const wanted = Buffer.from(key);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

const logText = (text: string | undefined): string | null => (text === undefined || text === '' ? null : text.slice(0, LOG_TEXT_MAX));

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' };

function refusedTarget(target: string): { host: string | null; port: string | null } {
  try {
    const url = new URL(target);
    return { host: logText(url.hostname), port: logText(url.port === '' ? DEFAULT_PORTS[url.protocol] : url.port) };
  } catch {
    return { host: null, port: null };
  }
}

function gateStatus(head: ProxyHead, key: string): number | null {
  if (FORWARDED.some((name) => head.headers.has(name))) return 403;
  return keyMatches(head, key) ? null : 407;
}

function targetVerdict(head: ProxyHead, hosts: ReadonlySet<string>): Verdict {
  const authority = AUTHORITY_RE.exec(head.target);
  if (authority === null) return { ok: false, status: 403, refused: refusedTarget(head.target) };
  const host = logText(authority[1]?.toLowerCase());
  const port = logText(authority[2]);
  if (head.method !== 'CONNECT' || host === null || !hosts.has(host) || port !== '443') return { ok: false, status: 403, refused: { host, port } };
  return { ok: true, host };
}

export function judgeHead(head: ProxyHead | null, key: string, hosts: ReadonlySet<string>): Verdict {
  if (head === null) return { ok: false, status: 400 };
  const status = gateStatus(head, key);
  return status === null ? targetVerdict(head, hosts) : { ok: false, status };
}

const REASONS: Record<number, string> = {
  400: 'Bad Request',
  403: 'Forbidden',
  407: 'Proxy Authentication Required',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

export function answer(status: number): string {
  const challenge = status === 407 ? `Proxy-Authenticate: Basic realm="${REALM}"\r\n` : '';
  return `HTTP/1.1 ${String(status)} ${REASONS[status] ?? 'Error'}\r\n${challenge}Connection: close\r\nContent-Length: 0\r\n\r\n`;
}

export const ESTABLISHED = 'HTTP/1.1 200 Connection Established\r\n\r\n';

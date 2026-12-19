import { randomBytes } from 'node:crypto';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { errResult, ok } from '../mcp/ctx.js';
import type { ComputerHost } from './host.js';
import { htmlText } from './html-text.js';
import { Capture } from './run.js';

export const FETCH_MAX = 3 * 1024 * 1024;
export const FETCH_TEXT_MAX = 100_000;
export const FETCH_TIME_S = 30;
const URL_MAX = 4096;
const SAID_MAX = 8192;
const CONNECT_S = 10;
const AGENT = 'Mozilla/5.0 (compatible; MetroFetch/1.0)';
const PIPE_CLOSED = 23;

const FETCH = [
  'exec 3>&2',
  `{ curl -sS -L --max-redirs 5 --proto =http,https --proto-redir =http,https --connect-timeout ${String(CONNECT_S)} --max-time ${String(FETCH_TIME_S)} ` +
    `--compressed -A '${AGENT}' -w "%{stderr}\\n$2http %{http_code} %{url_effective}\\n$2type %{content_type}\\n" -- "$1"; printf '\\n%sexit %s\\n' "$2" "$?" >&3; } | head -c "$3"`,
].join('\n');

const HTML = /^(?:text\/html|application\/xhtml\+xml)$/;
const TEXT = /^(?:text\/[\w.+-]+|application\/(?:json|xml|javascript|ecmascript|x-www-form-urlencoded|[\w.-]+\+(?:json|xml)))$/;
const LOOKS_HTML = /^\s*(?:<!doctype html|<html|<head|<body)/i;

interface Said {
  status: number;
  url: string;
  type: string;
  exit: number | null;
  why: string;
}

function urlOf(raw: unknown): string | ToolResult {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > URL_MAX) return errResult('web_fetch: url must be an http or https address, as text');
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : errResult(`web_fetch: only http and https addresses are fetched, not ${url.protocol}`);
  } catch {
    return errResult('web_fetch: url is not a valid address');
  }
}

function saidOf(text: string, mark: string, asked: string): Said {
  const said: Said = { status: 0, url: asked, type: '', exit: null, why: '' };
  const why: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith(mark)) {
      if (line.trim() !== '') why.push(line.replace(/^curl: \(\d+\)\s*/, '').trim());
      continue;
    }
    markedLine(said, line.slice(mark.length));
  }
  said.why = why.join(' ').slice(0, 500);
  return said;
}

function markedLine(said: Said, rest: string): void {
  const exit = /^exit (\d+)$/.exec(rest);
  const status = /^http (\d{3}) (.+)$/.exec(rest);
  if (exit?.[1] !== undefined) said.exit = Number(exit[1]);
  else if (status?.[1] !== undefined && status[2] !== undefined) {
    said.status = Number(status[1]);
    said.url = status[2].trim();
  } else if (rest.startsWith('type ')) said.type = (rest.slice(5).split(';')[0] ?? '').trim().toLowerCase();
}

const binary = (bytes: Buffer): boolean => bytes.subarray(0, 8192).includes(0);

function textOf(bytes: Buffer, said: Said): string | null {
  const raw = bytes.toString('utf8');
  if (HTML.test(said.type) || (said.type === '' && !binary(bytes) && LOOKS_HTML.test(raw))) return htmlText(raw, said.url);
  if (TEXT.test(said.type) || (said.type === '' && !binary(bytes))) return raw;
  return null;
}

function cutText(text: string): string {
  if (text.length <= FETCH_TEXT_MAX) return text;
  return `${text.slice(0, FETCH_TEXT_MAX)}\n[text cut: ${String(text.length)} characters in all, the first ${String(FETCH_TEXT_MAX)} are shown]`;
}

function answerOf(bytes: Buffer, cut: boolean, said: Said): ToolResult {
  const text = textOf(bytes, said);
  const kind = said.type === '' ? 'no content type' : said.type;
  if (text === null)
    return errResult(`web_fetch: ${said.url} answered ${String(said.status)} with ${kind}, which is not text. Download it with bash (curl -o <file> <url>) and open it with read_file.`);
  const head = `${said.url} answered ${String(said.status)} (${kind})${cut ? `, cut at ${String(FETCH_MAX)} bytes` : ''}`;
  const body = cutText(text.trim() === '' ? '(no text)' : text);
  return said.status >= 400 ? errResult(`${head}\n\n${body}`) : ok(`${head}\n\n${body}`);
}

export async function webFetchTool(host: ComputerHost, args: Record<string, unknown>): Promise<ToolResult> {
  const url = urlOf(args.url);
  if (typeof url !== 'string') return url;
  const mark = `@metro-${randomBytes(8).toString('hex')}@`;
  const out = new Capture(FETCH_MAX + 1);
  const err = new Capture(SAID_MAX);
  const ran = await host.script(FETCH, [url, mark, String(FETCH_MAX + 1)], out, err);
  const said = saidOf(err.text(), mark, url);
  const cut = out.total > FETCH_MAX;
  if (ran.timedOut) return errResult(`web_fetch: ${url} did not answer within ${String(FETCH_TIME_S)} s`);
  if (said.exit === null || (said.exit !== 0 && !(cut && said.exit === PIPE_CLOSED)))
    return errResult(`web_fetch: ${url} could not be fetched as the agent: ${said.why === '' ? `curl ended with ${String(said.exit ?? ran.status)}` : said.why}`);
  return answerOf(out.bytes().subarray(0, FETCH_MAX), cut, said);
}

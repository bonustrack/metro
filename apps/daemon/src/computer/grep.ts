import type { ToolResult } from '@metro-labs/core/stations/types';
import { errResult, ok } from '../mcp/ctx.js';
import { failure, LINE_MAX, pathIn } from './files.js';
import type { ComputerHost } from './host.js';
import { lastSaid, search, unreadNote, WITH_LOCAL, type Searched } from './search.js';

export const GREP_BYTES = 30_000;
export const CONTEXT_MAX = 100;
const MODES = { files_with_matches: 'files', content: 'content', count: 'count' } as const;
type Mode = keyof typeof MODES;

const GREP = [
  '[ -e "$1" ] || exit 3',
  '[ -r "$1" ] || exit 6',
  WITH_LOCAL,
  'p=$1 e=$2 m=$3 i=$4 g=$5 b=$6 a=$7 n=$8',
  'if command -v rg >/dev/null 2>&1; then',
  '  set -- --hidden --sort path',
  '  [ -z "$g" ] || set -- "$@" --glob "$g"',
  "  set -- \"$@\" --glob '!.git'",
  '  [ "$i" != 1 ] || set -- "$@" -i',
  '  case $m in',
  '    files) set -- "$@" -l ;;',
  '    count) set -- "$@" -c -H ;;',
  '    *) set -- "$@" -H --no-heading -B "$b" -A "$a"; [ "$n" != 1 ] || set -- "$@" -n ;;',
  '  esac',
  '  exec rg "$@" -e "$e" -- "$p"',
  'fi',
  "if { grep -P '' /dev/null 2>/dev/null; [ $? -le 1 ]; }; then x=-P; else x=-E; fi",
  'set -- -r -I -H --exclude-dir=.git "$x"',
  '[ "$i" != 1 ] || set -- "$@" -i',
  '[ -z "$g" ] || set -- "$@" --include="${g##*/}"',
  'case $m in',
  '  files) set -- "$@" -l ;;',
  '  count) set -- "$@" -c ;;',
  '  *) set -- "$@" -B "$b" -A "$a"; [ "$n" != 1 ] || set -- "$@" -n ;;',
  'esac',
  'exec grep "$@" -e "$e" -- "$p"',
].join('\n');

interface Ask {
  pattern: string;
  path: string;
  mode: Mode;
  args: string[];
  limit: number | undefined;
}

const text = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' && !raw.includes('\0') ? raw : null);

const flag = (raw: unknown, fallback: boolean): boolean | null => (raw === undefined ? fallback : typeof raw === 'boolean' ? raw : null);

const isMode = (raw: unknown): raw is Mode => typeof raw === 'string' && Object.hasOwn(MODES, raw);

const modeOf = (raw: unknown): Mode | null => {
  const mode = raw ?? 'files_with_matches';
  return isMode(mode) ? mode : null;
};

export const placeOf = (home: string, raw: unknown): string | null => (raw === undefined ? home : pathIn(home, raw));

const globOf = (raw: unknown): string | null => (raw === undefined ? '' : text(raw));

const limitOf = (raw: unknown): number | undefined | null =>
  raw === undefined ? undefined : typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? raw : null;

const lines = (raw: unknown): number | null | undefined =>
  raw === undefined ? undefined : typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= CONTEXT_MAX ? raw : null;

function contextOf(args: Record<string, unknown>): [number, number] | null {
  const around = lines(args['-C']);
  const before = lines(args['-B']);
  const after = lines(args['-A']);
  if (around === null || before === null || after === null) return null;
  return [before ?? around ?? 0, after ?? around ?? 0];
}

function switchesOf(args: Record<string, unknown>): [boolean, boolean] | null {
  const insensitive = flag(args['-i'], false);
  const numbers = flag(args['-n'], true);
  return insensitive === null || numbers === null ? null : [insensitive, numbers];
}

function askOf(home: string, args: Record<string, unknown>): Ask | string {
  const pattern = text(args.pattern);
  const path = placeOf(home, args.path);
  const glob = globOf(args.glob);
  const mode = modeOf(args.output_mode);
  const switches = switchesOf(args);
  const context = contextOf(args);
  const limit = limitOf(args.head_limit);
  if (pattern === null) return 'pattern must be a regular expression, as text';
  if (path === null) return 'path must name a file or a folder, as text';
  if (glob === null) return 'glob must be a file pattern, as text, like *.ts';
  if (mode === null) return 'output_mode must be files_with_matches, content or count';
  if (switches === null) return '-i and -n must be true or false';
  if (context === null) return `-A, -B and -C must be whole numbers of lines from 0 to ${String(CONTEXT_MAX)}`;
  if (limit === null) return 'head_limit must be a whole number from 1';
  const [insensitive, numbers] = switches.map((on) => (on ? '1' : '0'));
  const flags = [MODES[mode], insensitive ?? '0', glob, String(context[0]), String(context[1]), numbers ?? '1'];
  return { pattern, path, mode, args: [path, pattern, ...flags], limit };
}

const cutLine = (line: string): string => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)} [line cut]` : line);

function shownLines(ask: Ask, done: Searched): string[] {
  const all = done.out.text().split('\n');
  if (all.at(-1) === '' || done.out.cut) all.pop();
  if (ask.mode === 'content') return all.map(cutLine);
  return all.filter((line) => ask.mode !== 'count' || !line.endsWith(':0')).sort();
}

function refusalOf(ask: Ask, { err, ran }: Searched, found: number): ToolResult | null {
  if (ran.timedOut || ran.status === 3 || ran.status === 6) return errResult(failure('grep', ask.path, ran, err));
  if (ran.status === 0 || ran.status === 1 || found > 0) return null;
  return errResult(lastSaid(err) === '' ? failure('grep', ask.path, ran, err) : `grep: ${lastSaid(err)}`);
}

function grepAnswer(ask: Ask, done: Searched): ToolResult {
  const found = shownLines(ask, done);
  const refused = refusalOf(ask, done, found.length);
  if (refused !== null) return refused;
  const { out, err, ran } = done;
  const note = ran.status === 0 || ran.status === 1 ? unreadNote(err) : `\n[the search stopped early: ${lastSaid(err)}]`;
  if (found.length === 0) return ok(`No matches for ${ask.pattern} in ${ask.path}.${note}`);
  const cut = out.cut ? `\n[output cut at ${String(GREP_BYTES)} bytes: use head_limit, a narrower path or a glob]` : '';
  const shown = ask.limit === undefined ? found : found.slice(0, ask.limit);
  const more = shown.length < found.length ? `\n[${String(found.length - shown.length)} more lines: raise head_limit to see them]` : '';
  return ok(`${shown.join('\n')}${more}${cut}${note}`);
}

export async function grepTool(host: ComputerHost, args: Record<string, unknown>): Promise<ToolResult> {
  const ask = askOf(host.home, args);
  if (typeof ask === 'string') return errResult(`grep: ${ask}`);
  const done = await search(host, 'grep', GREP, ask.args, GREP_BYTES);
  return typeof done === 'string' ? errResult(done) : grepAnswer(ask, done);
}

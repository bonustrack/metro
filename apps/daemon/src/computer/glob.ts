import { join } from 'node:path';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { errResult, ok } from '../mcp/ctx.js';
import { failure } from './files.js';
import { placeOf } from './grep.js';
import type { ComputerHost } from './host.js';
import type { Ran } from './run.js';
import { lastSaid, search, unreadNote, WITH_LOCAL, type Searched } from './search.js';

export const GLOB_MAX = 100;
const LISTING_MAX = 16 * 1024 * 1024;

const GLOB = [
  '[ -e "$1" ] || exit 3',
  '[ -d "$1" ] || exit 10',
  '{ [ -r "$1" ] && [ -x "$1" ]; } || exit 6',
  'cd -- "$1" || exit 6',
  WITH_LOCAL,
  'if command -v rg >/dev/null 2>&1; then',
  "  printf 'rg\\0'",
  '  rg --files --null --hidden --no-ignore --glob "$2" --glob \'!.git\' --sortr=modified',
  'elif find . -maxdepth 0 -printf \'\' >/dev/null 2>&1; then',
  "  printf 'dated\\0'",
  "  find . -name .git -prune -o -type f -printf '%T@ %P\\0'",
  'else',
  "  printf 'plain\\0'",
  '  find . -name .git -prune -o -type f -print0',
  'fi',
].join('\n');

export function globMatches(pattern: string, path: string): boolean {
  const anchored = pattern.startsWith('/');
  const bare = anchored ? pattern.slice(1) : pattern;
  const whole = bare.endsWith('/') ? `${bare}**` : bare;
  if (!anchored && !whole.slice(0, -1).includes('/')) return new Bun.Glob(whole).match(path.slice(path.lastIndexOf('/') + 1));
  return new Bun.Glob(whole).match(path);
}

interface Entry {
  path: string;
  at: number;
}

function entriesOf(listing: string[], engine: string, pattern: string): Entry[] {
  if (engine === 'rg') return listing.map((path) => ({ path, at: 0 }));
  const dated = engine === 'dated';
  const entries = listing.map((line) => {
    if (!dated) return { path: line.replace(/^\.\//, ''), at: 0 };
    const space = line.indexOf(' ');
    return { path: line.slice(space + 1), at: Number(line.slice(0, space)) };
  });
  return entries.filter((entry) => globMatches(pattern, entry.path)).sort((a, b) => b.at - a.at || a.path.localeCompare(b.path));
}

const REFUSED: ReadonlySet<number> = new Set([3, 6, 10]);

const refused = (ran: Ran): boolean => ran.timedOut || REFUSED.has(ran.status ?? -1);

function listed({ out, ran }: Searched, pattern: string): Entry[] {
  const [engine = '', ...listing] = out.text().split('\0').filter((part) => part !== '');
  return refused(ran) ? [] : entriesOf(out.cut ? listing.slice(0, -1) : listing, engine, pattern);
}

function globAnswer(dir: string, pattern: string, done: Searched): ToolResult {
  const { out, err, ran } = done;
  const found = listed(done, pattern);
  const clean = ran.status === 0 || ran.status === 1;
  if (refused(ran) || (!clean && found.length === 0)) return errResult(failure('glob', dir, ran, err));
  const cut = out.cut ? `\n[the listing stopped at ${String(LISTING_MAX)} bytes: name a smaller folder]` : '';
  const note = clean ? unreadNote(err) : `\n[the search stopped early: ${lastSaid(err)}]`;
  if (found.length === 0) return ok(`No files match ${pattern} in ${dir}.${cut}${note}`);
  const shown = found.slice(0, GLOB_MAX).map((entry) => join(dir, entry.path));
  const more = found.length > GLOB_MAX ? `\n[${String(found.length - GLOB_MAX)} more files match: the ${String(GLOB_MAX)} changed last are shown; narrow the pattern or the folder]` : '';
  return ok(`${shown.join('\n')}${more}${cut}${note}`);
}

export async function globTool(host: ComputerHost, args: Record<string, unknown>): Promise<ToolResult> {
  const pattern = args.pattern;
  if (typeof pattern !== 'string' || pattern === '' || pattern.includes('\0')) return errResult('glob: pattern must be a glob, as text, like **/*.ts');
  const dir = placeOf(host.home, args.path);
  if (dir === null) return errResult('glob: path must name a folder, as text');
  const done = await search(host, 'glob', GLOB, [dir, pattern], LISTING_MAX);
  return typeof done === 'string' ? errResult(done) : globAnswer(dir, pattern, done);
}

import { MEMORY_TOOL, type Called, type MemoryCall } from './memory-moved.js';

const ROOT = '/memories';
const ACTIVE = 'workstreams/active';
const DONE = 'workstreams/completed';
const INDEX = `${ROOT}/MEMORY.md`;
const HEAD_LINES = 40;
const PAGES_MAX = 20;
const FINISHED = /^\s*status:\s*["']?(completed|parked|abandoned)["']?\s*$/m;
const NUMBERED = /^ *\d+\t(.*)$/;
const GOES_ON = /view_range \[(\d+), -?\d+\]\.\]$/;

const memory = (call: MemoryCall, args: Record<string, unknown>): Promise<Called> => call(MEMORY_TOOL, args);

async function notesIn(call: MemoryCall, folder: string): Promise<string[]> {
  const listed = await memory(call, { command: 'view', path: `${ROOT}/${folder}` });
  if (!listed.ok) return [];
  const prefix = `${ROOT}/${folder}/`;
  return listed.text.split('\n').flatMap((line) => {
    const path = line.slice(line.indexOf('\t') + 1);
    const name = path.startsWith(prefix) ? path.slice(prefix.length) : '';
    return name.endsWith('.md') && !name.includes('/') ? [name] : [];
  });
}

const linesOf = (text: string): string[] => text.split('\n').flatMap((line) => {
  const found = NUMBERED.exec(line);
  return found === null ? [] : [found[1] ?? ''];
});

async function noteLines(call: MemoryCall, path: string): Promise<string[]> {
  const lines: string[] = [];
  let first = 1;
  for (let page = 0; page < PAGES_MAX; page += 1) {
    const viewed = await memory(call, { command: 'view', path, view_range: [first, -1] });
    if (!viewed.ok) return lines;
    lines.push(...linesOf(viewed.text));
    const next = GOES_ON.exec(viewed.text.trimEnd());
    if (next === null) return lines;
    first = Number(next[1]);
  }
  return lines;
}

function frontmatter(text: string): string {
  if (!text.startsWith('---\n')) return '';
  const end = text.indexOf('\n---', 4);
  return end === -1 ? '' : text.slice(4, end);
}

export async function finishedWorkstreams(call: MemoryCall): Promise<string[]> {
  const active = await notesIn(call, ACTIVE);
  if (active.length === 0) return [];
  const done = new Set(await notesIn(call, DONE));
  const finished: string[] = [];
  for (const name of active.filter((note) => !done.has(note))) {
    const head = await memory(call, { command: 'view', path: `${ROOT}/${ACTIVE}/${name}`, view_range: [1, HEAD_LINES] });
    if (head.ok && FINISHED.test(frontmatter(linesOf(head.text).join('\n')))) finished.push(name);
  }
  return finished;
}

async function fixIndex(call: MemoryCall, moved: readonly string[]): Promise<void> {
  const stale = (line: string): boolean => moved.some((name) => line.includes(`${ACTIVE}/${name}`));
  const lines = [...new Set((await noteLines(call, INDEX)).filter(stale))];
  for (const line of lines) {
    const fixed = moved.reduce((text, name) => text.split(`${ACTIVE}/${name}`).join(`${DONE}/${name}`), line);
    await memory(call, { command: 'str_replace', path: INDEX, old_str: line, new_str: fixed });
  }
}

export async function settleThroughMetro(finished: readonly string[], call: MemoryCall): Promise<string[]> {
  const moved: string[] = [];
  for (const name of finished) {
    const renamed = await memory(call, { command: 'rename', old_path: `${ROOT}/${ACTIVE}/${name}`, new_path: `${ROOT}/${DONE}/${name}` });
    if (renamed.ok) moved.push(name);
  }
  if (moved.length > 0) await fixIndex(call, moved);
  return moved;
}

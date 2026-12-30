import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { skillDocument } from '../../packages/core/src/skill-check.ts';
import { answerSkills, SKILL_METHODS, type FakeSkill } from '../../apps/daemon/test/skills-server.ts';
import { mcpServerTools, memoryTool } from '../../packages/http/src/mcp-server-tools.ts';
import { MEMORY_RULES } from '../../apps/mcp/src/memory-section.ts';

const skillFile = (name: string): ReturnType<typeof skillDocument> => skillDocument(readFileSync(fileURLToPath(new URL(`../../packages/cli/skills/${name}`, import.meta.url)), 'utf8'));
const RULES = skillFile('METRO.md').body.trim();
const SKILLS: FakeSkill[] = [{ name: 'memory', files: { 'SKILL.md': readFileSync(fileURLToPath(new URL('../../packages/cli/skills/MEMORY.md', import.meta.url)), 'utf8') } }];
const ROOT = '/memories';

export interface MemoryCall {
  t: number;
  command: string;
  path: string;
  thread: unknown;
  writer: unknown;
  chat: unknown;
  text: string;
}

export interface MemoryUpstream {
  url: string;
  notes: Map<string, { text: string; revision: number }>;
  calls: MemoryCall[];
  sections: number;
  close(): void;
}

type Args = Record<string, unknown>;
type Notes = MemoryUpstream['notes'];

const numbered = (lines: readonly string[], first: number): string[] => lines.map((line, i) => `${String(first + i).padStart(6, ' ')}\t${line}`);
const pathOf = (value: unknown): string => String(value ?? '').replace(/^\/memories\/?/, '').replace(/\/$/, '');

function view(notes: Notes, args: Args): string {
  const path = pathOf(args.path);
  const note = notes.get(path);
  if (note !== undefined) {
    const lines = note.text.replace(/\n$/, '').split('\n');
    const [first, last] = Array.isArray(args.view_range) ? (args.view_range as [number, number]) : [1, -1];
    return [`Here's the content of ${ROOT}/${path} (revision ${String(note.revision)}) with line numbers:`, ...numbered(lines.slice(first - 1, last === -1 ? undefined : last), first)].join('\n');
  }
  const inside = [...notes].filter(([key]) => path === '' || key.startsWith(`${path}/`));
  if (inside.length === 0) throw new Error(`Error: The path ${ROOT}/${path} does not exist. Please provide a valid path.`);
  return [`Here're the files and directories up to 2 levels deep in ${ROOT}${path === '' ? '' : `/${path}`}, excluding hidden items and node_modules:`, ...inside.map(([key, held]) => `${String(held.text.length)}B\t${ROOT}/${key}`)].join('\n');
}

function search(notes: Notes, args: Args): string {
  const words = String(args.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const found = [...notes].filter(([key, note]) => words.every((word) => `${key}\n${note.text}`.toLowerCase().includes(word)));
  if (found.length === 0) return 'No matches found.';
  return found.flatMap(([key, note]) => note.text.split('\n').flatMap((line, i) => (words.some((word) => line.toLowerCase().includes(word)) ? [`${ROOT}/${key}:${String(i + 1)}: ${line}`] : [])).slice(0, 3)).join('\n');
}

function write(notes: Notes, args: Args): string {
  const path = pathOf(args.path);
  const held = notes.get(path);
  if (args.command === 'create') {
    if (held !== undefined && args.revision !== held.revision) throw new Error(`Error: File ${ROOT}/${path} already exists. View it, then call create again with its revision to replace it, or change part of it with str_replace.`);
    notes.set(path, { text: String(args.file_text ?? ''), revision: (held?.revision ?? 0) + 1 });
    return `File created successfully at: ${ROOT}/${path} (revision ${String(notes.get(path)?.revision ?? 1)})`;
  }
  if (held === undefined) throw new Error(`Error: The path ${ROOT}/${path} does not exist. Please provide a valid path.`);
  let text = held.text;
  if (args.command === 'str_replace') {
    const parts = text.split(String(args.old_str));
    if (parts.length !== 2) throw new Error(`No replacement was performed, old_str did not appear verbatim once in ${ROOT}/${path}.`);
    text = parts.join(String(args.new_str ?? ''));
  } else if (args.command === 'insert') {
    const lines = text.split('\n');
    lines.splice(Number(args.insert_line), 0, String(args.insert_text ?? ''));
    text = lines.join('\n');
  } else throw new Error(`Error: unknown command ${String(args.command)}.`);
  notes.set(path, { text, revision: held.revision + 1 });
  return `The memory file has been edited (revision ${String(held.revision + 1)}).`;
}

function runMemory(notes: Notes, args: Args): string {
  if (args.command === 'view') return view(notes, args);
  if (args.command === 'search') return search(notes, args);
  return write(notes, args);
}

function section(notes: Notes): string {
  const index = notes.get('MEMORY.md');
  if (index === undefined) return `${MEMORY_RULES}\nMEMORY.md does not exist yet.`;
  return `${MEMORY_RULES}\nMEMORY.md when this session started (view /memories/MEMORY.md for the current one):\n<memory-index>\n${index.text}\n</memory-index>`;
}

const text = (body: string, isError = false): Record<string, unknown> => ({ content: [{ type: 'text', text: body }], ...(isError ? { isError: true } : {}) });

function toolCall(up: MemoryUpstream, now: () => number, params: Record<string, unknown>): Record<string, unknown> {
  const args = (params.arguments ?? {}) as Args;
  const meta = (params._meta ?? {}) as Record<string, unknown>;
  if (params.name !== 'memory') return text('No connector is set up for this agent.', true);
  const call: MemoryCall = { t: now(), command: String(args.command), path: String(args.path ?? args.old_path ?? ''), thread: meta['box.metro/thread'], writer: meta['box.metro/writer'], chat: meta['box.metro/chat'], text: JSON.stringify(args).slice(0, 300) };
  up.calls.push(call);
  try {
    return text(runMemory(up.notes, args));
  } catch (err) {
    return text(err instanceof Error ? err.message : String(err), true);
  }
}

function answer(up: MemoryUpstream, now: () => number, method: string, params: Record<string, unknown>): Record<string, unknown> {
  if (method === 'tools/list') return { tools: [...mcpServerTools([]), memoryTool()] };
  if (method === 'tools/call') return toolCall(up, now, params);
  if (method === 'metro/rules') return { rules: RULES };
  if (method !== 'metro/memory') return {};
  up.sections += 1;
  return { section: section(up.notes) };
}

export async function startMemoryUpstream(port: number, seed: Record<string, string>, now: () => number): Promise<MemoryUpstream> {
  const up: MemoryUpstream = { url: `http://127.0.0.1:${String(port)}`, notes: new Map(Object.entries(seed).map(([path, body]) => [path, { text: body, revision: 1 }])), calls: [], sections: 0, close: () => undefined };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
    req.on('end', () => {
      const body = JSON.parse(raw) as { id: number; method: string; params?: Record<string, unknown> };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...(SKILL_METHODS.has(body.method) ? answerSkills(SKILLS, { ...body, params: body.params ?? {} }) : { result: answer(up, now, body.method, body.params ?? {}) }) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', () => resolve()));
  up.close = () => { server.close(); };
  return up;
}

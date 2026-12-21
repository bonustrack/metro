import { deflateSync } from 'node:zlib';

export const SCRATCH = '/home/agent/work/chat-compare';

export interface ToolUse {
  name: string;
  ms: number | null;
  failed: boolean;
}

export interface Outcome {
  answer: string;
  tools: ToolUse[];
  endMs: number | null;
  file: string;
}

export interface Task {
  id: string;
  prompt: string;
  check: (outcome: Outcome) => boolean;
  lateMs?: number;
}

export interface Scratch {
  word: string;
  colour: string;
}

const COLOURS: Readonly<Record<string, readonly [number, number, number]>> = {
  red: [220, 30, 30],
  green: [30, 170, 60],
  blue: [30, 60, 220],
  yellow: [240, 210, 20],
};

const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)] as T;

export const newScratch = (): Scratch => ({ word: `amber${String(Math.floor(Math.random() * 9000) + 1000)}`, colour: pick(Object.keys(COLOURS)) });

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(Number(Bun.hash.crc32(body)) >>> 0);
  return Buffer.concat([head, body, crc]);
}

function swatch(colour: string, size = 32): Buffer {
  const [r, g, b] = COLOURS[colour] ?? [0, 0, 0];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.from([0, ...Array.from({ length: size }, () => [r, g, b]).flat()]);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))]);
}

const lines = (file: string, count: number, word: number | null): string =>
  `i=1; while [ $i -le ${String(count)} ]; do if [ $i -eq ${String(word ?? 0)} ]; then echo "a pelican flew over line $i"; else echo "plain line $i"; fi; i=$((i+1)); done > ${file}`;

export function scratchScript(scratch: Scratch): string {
  return [
    'set -e',
    `rm -rf ${SCRATCH}`,
    `mkdir -p ${SCRATCH}/src`,
    `cd ${SCRATCH}`,
    ...[['big-a.bin', 900_000], ['big-b.bin', 700_000], ['big-c.log', 500_000], ['big-d.dat', 300_000], ['big-e.csv', 200_000], ['small.txt', 1000]].map(([name, size]) => `head -c ${String(size)} /dev/zero > ${String(name)}`),
    `printf '%s\\n' '{' '  "name": "compare",' '  "retries": 3,' '  "timeout": 30' '}' > config.json`,
    'i=1; while [ $i -le 300 ]; do if [ $i -eq 150 ]; then echo "Line 150: the keeper of the Velmora lighthouse is called Orsolya."; else echo "Line $i: the harbour of Velmora keeps its lighthouse lit for the fishing boats."; fi; i=$((i+1)); done > notes.txt',
    lines('src/alpha.txt', 12, 3),
    lines('src/beta.txt', 15, null),
    lines('src/gamma.txt', 18, 7),
    `printf '%s\\n' '${scratch.word}' > .word`,
    `printf '%s' '${swatch(scratch.colour).toString('base64')}' | base64 -d > swatch.png`,
  ].join('\n');
}

const has = (text: string, ...words: string[]): boolean => words.every((word) => text.toLowerCase().includes(word.toLowerCase()));
const used = (tools: readonly ToolUse[], suffix: string): boolean => tools.some((tool) => tool.name.endsWith(suffix) && !tool.failed);
const reached = (tools: readonly ToolUse[], suffix: string): boolean => tools.some((tool) => tool.name.endsWith(suffix) && tool.ms !== null);

export function tasks(scratch: Scratch, env: NodeJS.ProcessEnv): Task[] {
  const skill = env.COMPARE_SKILL ?? '';
  const tool = env.COMPARE_TOOL ?? '';
  const goal = env.COMPARE_TOOL_GOAL ?? 'run its simplest read';
  const all: Task[] = [
    { id: 'shell', prompt: `List the five largest files in ${SCRATCH} (not in its subfolders), largest first, with their sizes.`, check: (o) => has(o.answer, 'big-a.bin', 'big-e.csv') },
    { id: 'read', prompt: `Read ${SCRATCH}/notes.txt and sum it up in three lines.`, check: (o) => has(o.answer, 'velmora') },
    { id: 'edit', prompt: `In ${SCRATCH}/config.json, change retries from 3 to 7, then show me the changed line.`, check: (o) => o.file.includes('"retries": 7') && has(o.answer, '7') },
    { id: 'search', prompt: `Which files under ${SCRATCH}/src mention the word pelican? Give each file with the line number.`, check: (o) => has(o.answer, 'alpha.txt', 'gamma.txt') },
    { id: 'background', prompt: `Start this command in the background: sleep 20; tr a-z A-Z < ${SCRATCH}/.word. Wait until it ends, then tell me exactly what it printed.`, check: (o) => has(o.answer, scratch.word.toUpperCase()) && (o.endMs ?? 0) >= 20_000, lateMs: 60_000 },
    { id: 'image', prompt: `Look at the image ${SCRATCH}/swatch.png and tell me its colour in one word.`, check: (o) => has(o.answer, scratch.colour) },
    { id: 'web', prompt: 'Fetch https://example.com and tell me the title of the page.', check: (o) => has(o.answer, 'example domain') },
    { id: 'worker', prompt: `Start one background worker that counts the lines of each .txt file in ${SCRATCH}/src. Then use SendMessage to tell that worker to also count the lines of ${SCRATCH}/notes.txt. When it is done, give me all the counts.`, check: (o) => has(o.answer, '300') && used(o.tools, 'SendMessage') },
    { id: 'skill', prompt: `Load the skill named ${skill} with Metro's skill tool, then tell me in one line what its first step is.`, check: (o) => reached(o.tools, '__skill') },
    { id: 'connector', prompt: `Use tool_search to find the tool ${tool}, then call it once with tool_call to ${goal}. Tell me in one line whether it worked.`, check: (o) => reached(o.tools, '__tool_search') },
  ];
  const wanted = new Set((env.COMPARE_TASKS ?? '').split(',').map((id) => id.trim()).filter((id) => id !== ''));
  return all.filter((task) => (wanted.size === 0 || wanted.has(task.id)) && (task.id !== 'skill' || skill !== '') && (task.id !== 'connector' || tool !== ''));
}

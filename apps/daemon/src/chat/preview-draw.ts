import { basename } from 'node:path';
import { chatImageFactsOf, type ChatImageFacts } from '@metro-labs/core/chat-image';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { runAs, type RunLimits } from '../agent-user/agent-async.js';
import { pickRuntime, runtimeCandidates } from '../agent-user/agent-runtime.js';
import { agentUser } from '../agent-user/user.js';

const DRAWS_AT_ONCE = 2;
const LIMITS: RunLimits = { timeoutMs: 15_000, outputMax: 16 * 1024 };

const DRAW = `
const { randomBytes } = require('node:crypto');
const { open, rename, rm, writeFile } = require('node:fs/promises');
const [source, target] = process.argv.slice(-2);
const image = () => new Bun.Image(source, { maxPixels: 60_000_000 });
const { width, height, format } = await image().metadata();
const file = await open(source);
const head = Buffer.alloc(21);
await file.read(head, 0, head.length, 0);
await file.close();
const moving = format === 'gif' || (head.toString('latin1', 12, 16) === 'VP8X' && (head[20] & 2) !== 0);
const facts = { width, height, drawn: false };
try {
  facts.preview = await image().placeholder();
  if (!moving) {
    const bytes = await image().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).bytes();
    const part = target + '.metro-' + randomBytes(6).toString('hex');
    try {
      await writeFile(part, bytes, { mode: 0o600, flag: 'wx' });
      await rename(part, target);
      facts.drawn = true;
    } finally {
      await rm(part, { force: true });
    }
  }
} catch (err) {
  console.error(String(err));
}
console.log(JSON.stringify(facts));
`;

export interface Drawn {
  facts: ChatImageFacts;
  drawn: boolean;
}

let running = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < DRAWS_AT_ONCE) running += 1;
  else await new Promise<void>((resolve) => { waiting.push(resolve); });
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  }
}

const isBun = (path: string): boolean => basename(path) === 'bun';

const bunFor = (agent: boolean): string | null => (agent ? pickRuntime(undefined, runtimeCandidates().filter(isBun)) : process.execPath);

export async function drawPreview(source: string, target: string): Promise<Drawn | null> {
  const user = agentUser();
  const bun = bunFor(user !== null);
  if (bun === null) return null;
  try {
    const ran = await inTurn(() => runAs(user, bun, ['-e', DRAW, source, target], LIMITS));
    if (ran.status !== 0) throw new Error(ran.stderr || `exit ${String(ran.status)}`);
    const raw: unknown = JSON.parse(ran.stdout.toString('utf8'));
    return { facts: chatImageFactsOf(raw), drawn: isRecord(raw) && raw.drawn === true };
  } catch (err) {
    log.debug({ err: errMsg(err) }, 'chat: no small copy of an image could be made, so the image itself is shown');
    return null;
  }
}

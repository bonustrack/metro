import { createAgentToken, type TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import { insertImport } from '@metro-labs/connectors/db/memory';
import { memoryRevisions } from '@metro-labs/connectors/db/memory-schema';
import { agents } from '@metro-labs/connectors/db/schema';
import { memoryKeys, sealAnswer } from '@metro-labs/connectors/memory-seal';
import { MASTER, OWNER, rpc, type TestApp } from './helpers.ts';

export const AT = Date.parse('2026-12-06T10:00:00.000Z');

export interface Answer {
  content: { type: string; text?: string }[];
  isError?: boolean;
}

export interface RpcAnswer {
  result?: Record<string, unknown> & Answer;
  error?: { code: number; message: string };
}

export async function addRemoteAgent(db: Database, id: string, scopes: TokenScope[] = ['memory'], owner = OWNER): Promise<{ key: string; tokenId: string }> {
  await db.insert(agents).values({ id, owner, kind: 'remote', host: null, name: 'Laptop', addedAt: '2026-12-06T00:00:00.000Z', slug: id });
  return keyFor(db, id, scopes, owner);
}

export async function keyFor(db: Database, agent: string, scopes: TokenScope[], owner = OWNER): Promise<{ key: string; tokenId: string }> {
  const made = await createAgentToken(db, { owner, agent, label: 'Cursor', createdBy: 'user_01TEST', now: AT, scopes });
  return { key: made.token, tokenId: made.row.id };
}

export async function setUpMemory(db: Database, agent: string, owner = OWNER): Promise<void> {
  await insertImport(db, { agent, owner, answer: sealAnswer(memoryKeys(MASTER), owner, agent, { imported: 0, refused: [] }), imported: 0, refused: 0, createdAt: AT });
}

export async function call(app: TestApp, token: string, args: Record<string, unknown>, meta?: Record<string, unknown>, headers: Record<string, string> = {}): Promise<RpcAnswer> {
  const params = { name: 'memory', arguments: args, ...(meta === undefined ? {} : { _meta: meta }) };
  return (await (await rpc(app, token, { jsonrpc: '2.0', id: 5, method: 'tools/call', params }, headers)).json()) as RpcAnswer;
}

export async function memory(app: TestApp, token: string, args: Record<string, unknown>, meta?: Record<string, unknown>): Promise<Answer> {
  const answer = await call(app, token, args, meta);
  if (answer.result === undefined) throw new Error(`memory answered ${JSON.stringify(answer.error)}`);
  return answer.result;
}

export const text = (answer: Answer): string => answer.content.map((block) => block.text ?? '').join('\n');

export async function ok(app: TestApp, token: string, args: Record<string, unknown>, meta?: Record<string, unknown>): Promise<string> {
  const answer = await memory(app, token, args, meta);
  if (answer.isError === true) throw new Error(`memory refused: ${text(answer)}`);
  return text(answer);
}

export async function refused(app: TestApp, token: string, args: Record<string, unknown>): Promise<string> {
  const answer = await memory(app, token, args);
  if (answer.isError !== true) throw new Error(`memory did not refuse: ${text(answer)}`);
  return text(answer);
}

export async function listed(app: TestApp, token: string, headers: Record<string, string> = {}): Promise<{ name: string; description: string; annotations: Record<string, unknown>; _meta?: Record<string, unknown> }[]> {
  const body = (await (await rpc(app, token, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers)).json()) as { result: { tools: { name: string; description: string; annotations: Record<string, unknown>; _meta?: Record<string, unknown> }[] } };
  return body.result.tools;
}

export async function revisions(db: Database): Promise<(typeof memoryRevisions.$inferSelect)[]> {
  return (await db.select().from(memoryRevisions)).sort((a, b) => a.createdAt - b.createdAt || a.revision - b.revision);
}

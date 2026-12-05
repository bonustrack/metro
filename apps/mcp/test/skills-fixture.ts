import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import { agents, skillUses } from '@metro-labs/connectors/db/schema';
import { skillAgents, skillBlobs, skillFiles, skillRevisions, skills } from '@metro-labs/connectors/db/skill-schema';
import type { SkillUseRow } from '@metro-labs/connectors/db/skill-uses';
import { sealBytes } from '@metro-labs/connectors/secrets';
import { MASTER, OWNER, STRANGER, rpc, type TestApp } from './helpers.ts';

export interface SkillFileInput {
  path: string;
  bytes: Buffer;
  executable?: boolean;
}

export interface SkillInput {
  id: string;
  name: string;
  description?: string;
  owner?: string;
  revision?: number;
  files: SkillFileInput[];
  agents: string[];
}

const AT = Date.parse('2026-12-05T09:00:00.000Z');

export const manifest = (name: string, extra = '', body = 'Do the task.'): Buffer => Buffer.from(`---\nname: ${name}\ndescription: The ${name} skill\n${extra}---\n${body}\n`, 'utf8');

const sha256Of = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

export async function addOrganizations(db: Database): Promise<void> {
  for (const org of [OWNER, STRANGER]) await db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now') ON CONFLICT DO NOTHING`);
}

export async function addRevision(db: Database, skill: string, owner: string, revision: number, files: SkillFileInput[]): Promise<void> {
  await db.insert(skillRevisions).values({ skill, revision, size: files.reduce((sum, file) => sum + file.bytes.length, 0), createdBy: 'user_01TEST', createdAt: AT });
  for (const file of files) {
    const sha256 = sha256Of(file.bytes);
    await db.insert(skillBlobs).values({ owner, sha256, body: sealBytes(MASTER, owner, sha256, file.bytes, 'skill'), size: file.bytes.length, createdAt: AT }).onConflictDoNothing();
    await db.insert(skillFiles).values({ skill, revision, path: file.path, sha256, size: file.bytes.length, executable: file.executable ?? false });
  }
  await db.update(skills).set({ revision }).where(sql`${skills.id} = ${skill}`);
}

export async function addSkill(db: Database, input: SkillInput): Promise<void> {
  const owner = input.owner ?? OWNER;
  await db.insert(skills).values({ id: input.id, owner, name: input.name, description: input.description ?? `The ${input.name} skill`, origin: 'page', revision: 0, createdBy: 'user_01TEST', createdAt: AT, updatedAt: AT });
  await addRevision(db, input.id, owner, input.revision ?? 1, input.files);
  for (const agent of input.agents) await db.insert(skillAgents).values({ skill: input.id, agent, createdBy: 'user_01TEST', createdAt: AT });
}

export async function addRemote(db: Database, id: string, owner = OWNER): Promise<{ key: string; tokenId: string }> {
  await db.insert(agents).values({ id, owner, kind: 'remote', host: null, name: 'Laptop', addedAt: '2026-12-05T00:00:00.000Z', slug: id });
  const made = await createAgentToken(db, { owner, agent: id, label: 'Claude Code', createdBy: 'user_01TEST', now: AT });
  return { key: made.token, tokenId: made.row.id };
}

export interface ListedTool {
  name: string;
  description: string;
  annotations: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

export async function listTools(app: TestApp, token: string): Promise<ListedTool[]> {
  const body = (await (await rpc(app, token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()) as { result: { tools: ListedTool[] } };
  return body.result.tools;
}

export interface SkillAnswer {
  content: Record<string, unknown>[];
  isError?: boolean;
}

export async function callSkill(app: TestApp, token: string, name: string, args: unknown, meta?: Record<string, unknown>): Promise<SkillAnswer> {
  const params = { name, arguments: args, ...(meta === undefined ? {} : { _meta: meta }) };
  const body = (await (await rpc(app, token, { jsonrpc: '2.0', id: 9, method: 'tools/call', params })).json()) as { result: SkillAnswer };
  return body.result;
}

export const textOf = (answer: SkillAnswer): string => answer.content.map((block) => (typeof block.text === 'string' ? block.text : '')).join('\n');

export async function usesOf(db: Database, count: number): Promise<SkillUseRow[]> {
  for (let i = 0; i < 200; i += 1) {
    const rows = await db.select().from(skillUses);
    if (rows.length >= count) return rows.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    await Bun.sleep(10);
  }
  return db.select().from(skillUses);
}

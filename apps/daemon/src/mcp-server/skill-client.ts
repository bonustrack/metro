import { createHash } from 'node:crypto';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_MD, skillDocument } from '@metro-labs/core/skill-check';
import { BUILTIN_SKILL_NAMES, SKILL_TOOL } from '@metro-labs/core/skill-use';
import { MCP_CHAT_META, skillFileRequestOf, skillRequestOf } from '@metro-labs/http/mcp-server-protocol';
import { skillTools, type McpServerTool, type SkillLabel } from '@metro-labs/http/mcp-server-tools';
import { builtinFileText, builtinSkillText, changedSkillText, missingFileText, SKILL_EXECUTABLE_META, SKILL_REVISION_META, skillAddress, skillText, skillUri, unknownSkillText } from '@metro-labs/http/skill-answers';
import { CALL_TIMEOUT_MS, errorResult, LIST_TIMEOUT_MS, NOT_SET_UP, UNAVAILABLE, type ConnectorResult } from './answers.js';
import { askModern, type ServerAnswer, type ServerDeps } from './rpc.js';

const INVALID_PARAMS = -32602;
const TRIES = 2;

interface EntryFile {
  path: string;
  digest: string;
  size: number;
  executable: boolean;
}

interface Entry {
  name: string;
  description: string;
  listed: boolean;
  revision: number;
  files: EntryFile[];
}

interface Content {
  bytes: Buffer;
  raw: Record<string, unknown>;
}

interface Call {
  deps: ServerDeps;
  meta: Record<string, unknown>;
}

type Read<T> = { ok: true; value: T } | { ok: false; unknown: boolean; result: ConnectorResult };

const builtin = (name: string): boolean => BUILTIN_SKILL_NAMES.includes(name);

function fileOf(raw: unknown, executable: ReadonlySet<unknown>): EntryFile[] {
  const address = isRecord(raw) ? skillAddress(raw.uri) : null;
  if (!isRecord(raw) || address === null || typeof raw.digest !== 'string' || typeof raw.size !== 'number') return [];
  return [{ path: address.path, digest: raw.digest, size: raw.size, executable: executable.has(address.path) }];
}

function entryOf(raw: unknown): Entry | null {
  if (!isRecord(raw) || !isRecord(raw.frontmatter) || !Array.isArray(raw.resources)) return null;
  const address = skillAddress(raw.uri);
  if (address?.path !== SKILL_MD) return null;
  const { description } = raw.frontmatter;
  const meta = isRecord(raw._meta) ? raw._meta : {};
  const executable = new Set<unknown>(Array.isArray(meta[SKILL_EXECUTABLE_META]) ? meta[SKILL_EXECUTABLE_META] : []);
  return {
    name: address.name,
    description: typeof description === 'string' ? description : '',
    listed: raw.frontmatter['disable-model-invocation'] !== true,
    revision: Number(meta[SKILL_REVISION_META] ?? 1),
    files: raw.resources.flatMap((file) => fileOf(file, executable)),
  };
}

const entriesOf = (result: unknown): Entry[] | null => (isRecord(result) && Array.isArray(result.skills) ? result.skills.flatMap((raw) => entryOf(raw) ?? []) : null);

export async function readSkillTools(deps: ServerDeps): Promise<McpServerTool[] | null> {
  const answer = await askModern('skills/list', {}, {}, LIST_TIMEOUT_MS, deps);
  const entries = answer.ok ? entriesOf(answer.result) : null;
  if (entries === null) {
    if (answer.ok || answer.reason !== 'unset') log.debug({ reason: answer.ok ? 'unreadable' : answer.reason }, 'mcp-server: the skill list could not be read');
    return null;
  }
  if (entries.length === 0) return [];
  const labels = (own: boolean): SkillLabel[] => entries.filter((entry) => entry.listed && builtin(entry.name) !== own).map(({ name, description }) => ({ name, description }));
  return skillTools(labels(true), labels(false));
}

function failed(answer: ServerAnswer): { ok: false; unknown: boolean; result: ConnectorResult } {
  if (!answer.ok && answer.reason === 'unset') return { ok: false, unknown: false, result: errorResult(NOT_SET_UP) };
  if (!answer.ok && answer.reason === 'refused' && answer.code === INVALID_PARAMS) return { ok: false, unknown: true, result: errorResult(UNAVAILABLE) };
  log.warn({ detail: answer.ok ? 'unreadable answer' : answer.reason === 'unavailable' ? answer.detail : answer.reason }, 'mcp-server: a skill could not be read from mcp.metro.box');
  return { ok: false, unknown: false, result: errorResult(UNAVAILABLE) };
}

async function readEntry(call: Call, name: string): Promise<Read<Entry>> {
  const answer = await askModern('skills/get', { uri: skillUri(name, SKILL_MD) }, call.meta, CALL_TIMEOUT_MS, call.deps);
  const entry = answer.ok && isRecord(answer.result) ? entryOf(answer.result.skill) : null;
  return entry === null ? failed(answer) : { ok: true, value: entry };
}

function contentOf(result: unknown): Content | null {
  const raw: unknown = isRecord(result) && Array.isArray(result.contents) ? result.contents[0] : undefined;
  if (!isRecord(raw)) return null;
  if (typeof raw.text === 'string') return { bytes: Buffer.from(raw.text, 'utf8'), raw };
  return typeof raw.blob === 'string' ? { bytes: Buffer.from(raw.blob, 'base64'), raw } : null;
}

async function readContent(call: Call, name: string, path: string): Promise<Read<Content>> {
  const answer = await askModern('resources/read', { uri: skillUri(name, path) }, call.meta, CALL_TIMEOUT_MS, call.deps);
  const content = answer.ok ? contentOf(answer.result) : null;
  return content === null ? failed(answer) : { ok: true, value: content };
}

const matches = (file: EntryFile, bytes: Buffer): boolean => file.size === bytes.length && file.digest === `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

async function unknownSkill(call: Call, name: string): Promise<ConnectorResult> {
  const answer = await askModern('skills/list', {}, call.meta, LIST_TIMEOUT_MS, call.deps);
  const entries = answer.ok ? entriesOf(answer.result) : null;
  if (entries === null) return errorResult(UNAVAILABLE);
  return errorResult(unknownSkillText(call.meta[MCP_CHAT_META] === undefined ? 'agent' : 'chat', name, entries.filter((entry) => entry.listed).map((entry) => entry.name)));
}

function refusedFile(entry: Entry, path: string, revision: number | undefined): string | null {
  if (builtin(entry.name) && path !== SKILL_MD) return builtinFileText(entry.name, path);
  if (revision !== undefined && revision !== entry.revision) return changedSkillText(entry.name, revision, entry.revision);
  return entry.files.some((file) => file.path === path) ? null : missingFileText(entry.name, path, entry.files.map((file) => file.path));
}

async function verified(call: Call, name: string, path: string, revision: number | undefined, answer: (entry: Entry, content: Content) => ConnectorResult): Promise<ConnectorResult> {
  for (let tried = 0; tried < TRIES; tried += 1) {
    const [entry, content] = await Promise.all([readEntry(call, name), readContent(call, name, path)]);
    if (!entry.ok) return entry.unknown ? unknownSkill(call, name) : entry.result;
    const refused = refusedFile(entry.value, path, revision);
    if (refused !== null) return errorResult(refused);
    if (!content.ok && !content.unknown) return content.result;
    const file = entry.value.files.find((one) => one.path === path);
    if (content.ok && file !== undefined && matches(file, content.value.bytes)) return answer(entry.value, content.value);
  }
  log.warn({ skill: name }, 'mcp-server: a skill file does not match its digest, so it is not used');
  return errorResult(UNAVAILABLE);
}

function loaded(entry: Entry, content: Content, given: string | undefined): ConnectorResult {
  const { body } = skillDocument(content.bytes.toString('utf8').replace(/^\uFEFF/, ''));
  return { content: [{ type: 'text', text: builtin(entry.name) ? builtinSkillText(entry.name, body, given) : skillText({ ...entry, body }, given) }] };
}

const fileResult = ({ raw }: Content): ConnectorResult => ({ content: [typeof raw.text === 'string' ? { type: 'text', text: raw.text } : { type: 'resource', resource: { uri: raw.uri, mimeType: raw.mimeType, blob: raw.blob } }] });

export async function callSkillTool(name: string, args: Record<string, unknown>, meta: Record<string, unknown>, deps: ServerDeps = {}): Promise<ConnectorResult> {
  const call = { deps, meta };
  try {
    if (name === SKILL_TOOL) {
      const request = skillRequestOf(args);
      return await verified(call, request.name, SKILL_MD, undefined, (entry, content) => loaded(entry, content, request.arguments));
    }
    const request = skillFileRequestOf(args);
    return await verified(call, request.name, request.path, request.revision, (_, content) => fileResult(content));
  } catch (err) {
    return errorResult(errMsg(err));
  }
}

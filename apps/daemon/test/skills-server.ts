import { createHash } from 'node:crypto';
import { skillAddress, skillUri } from '@metro-labs/http/skill-answers';
import type { RpcCall } from './serve.ts';

export interface FakeSkill {
  name: string;
  revision?: number;
  files: Record<string, string | Buffer>;
  executable?: string[];
}

export const SKILL_METHODS: ReadonlySet<string> = new Set(['skills/list', 'skills/get', 'resources/read']);

export const skillFile = (name: string, description: string, body = 'Do the task.', extra = ''): string => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n${body}\n`;

const bytesOf = (content: string | Buffer): Buffer => (typeof content === 'string' ? Buffer.from(content, 'utf8') : content);

function entryOf(skill: FakeSkill): Record<string, unknown> {
  const text = bytesOf(skill.files['SKILL.md'] ?? '').toString('utf8');
  return {
    uri: skillUri(skill.name, 'SKILL.md'),
    frontmatter: Bun.YAML.parse(text.split('---\n')[1] ?? ''),
    resources: Object.entries(skill.files).map(([path, content]) => ({ uri: skillUri(skill.name, path), digest: `sha256:${createHash('sha256').update(bytesOf(content)).digest('hex')}`, size: bytesOf(content).length })),
    _meta: { 'box.metro/revision': skill.revision ?? 1, 'box.metro/executable': skill.executable ?? [] },
  };
}

const UNKNOWN = { error: { code: -32602, message: 'Unknown' } };

export function answerSkills(skills: readonly FakeSkill[], call: RpcCall): Record<string, unknown> {
  if (call.method === 'skills/list') return { result: { skills: skills.map(entryOf) } };
  const address = skillAddress(call.params.uri);
  const skill = skills.find((one) => one.name === address?.name);
  const content = skill?.files[address?.path ?? ''];
  if (skill === undefined || content === undefined) return UNKNOWN;
  if (call.method === 'skills/get') return { result: { skill: entryOf(skill) } };
  return { result: { contents: [{ uri: call.params.uri, mimeType: 'text/plain', ...(typeof content === 'string' ? { text: content } : { blob: content.toString('base64') }) }] } };
}

export const marksOf = (call: RpcCall): Record<string, unknown> => Object.fromEntries(Object.entries((call.params._meta ?? {}) as Record<string, unknown>).filter(([key]) => key.startsWith('box.metro/')));

import type { Query, SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_NAME } from '@metro-labs/core/skill-source';

export type SkillNames = ReadonlySet<string>;

export const NO_SKILLS: SkillNames = new Set();

const LIST_WAIT_MS = 15_000;

export interface SkillCall {
  name: string;
  args: string;
}

export function skillNamesOf(commands: readonly SlashCommand[]): SkillNames {
  const builtin = new Set(commands.filter((command) => command.builtin === true).map((command) => command.name));
  return new Set(commands.filter((command) => command.builtin !== true && !builtin.has(command.name)).map((command) => command.name));
}

function slashCallOf(prompt: string): SkillCall | null {
  const text = prompt.trimStart();
  if (!text.startsWith('/')) return null;
  const name = text.slice(1).split(/\s/, 1)[0] ?? '';
  return { name, args: text.slice(1 + name.length).trim() };
}

export function skillCallOf(prompt: string, skills: SkillNames): SkillCall | null {
  const call = slashCallOf(prompt);
  return call !== null && skills.has(call.name) ? call : null;
}

export function orgSkillCallOf(prompt: string, skills: SkillNames): SkillCall | null {
  const call = slashCallOf(prompt);
  return call !== null && !skills.has(call.name) && SKILL_NAME.test(call.name) ? call : null;
}

export async function sessionSkills(session: Query, waitMs = LIST_WAIT_MS): Promise<SkillNames> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => { resolve(null); }, waitMs);
  });
  try {
    const commands = await Promise.race([Promise.resolve().then(() => session.supportedCommands()), late]);
    if (commands === null) log.warn('chat: the session did not list its skills in time, so a message starting with / is read as text');
    return commands === null ? NO_SKILLS : skillNamesOf(commands);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chat: the session did not list its skills, so a message starting with / is read as text');
    return NO_SKILLS;
  } finally {
    clearTimeout(timer);
  }
}

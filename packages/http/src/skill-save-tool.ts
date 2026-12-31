import { FORWARD_META, SKILL_FILE_TOOL, SKILL_SAVE_TEXT_MAX, SKILL_SAVE_TOOL, SKILL_TOOL } from './mcp-server-protocol.js';
import type { McpServerTool } from './mcp-server-tools.js';

export type SkillSaverKind = 'agent' | 'admin';

const FOLDER = "A skill is a folder of text files. SKILL.md, needed for a new skill, starts with front matter between two --- lines: name (the skill's name), description (when to use it), and optionally argument-hint, disable-model-invocation and user-invocable; the instructions follow. Scripts, templates and references sit beside it, at most 7 folders deep.";
const CHANGE = `To change a skill, list only the files to write: files you do not list are kept, and the paths in "remove" are dropped. Each save is a new revision, and the old ones are kept. One call carries at most ${String(SKILL_SAVE_TEXT_MAX / 1024 / 1024)} MiB of text.`;

const DESCRIPTIONS: Record<SkillSaverKind, string> = {
  agent: [
    "Save one of this agent's own skills in Metro, where the organization keeps its skills: make a new one, or change one this agent made. Use it whenever a person asks you to make, change or fix a skill. Never write a skill to ~/.claude/skills or anywhere else on the server: nothing loads it there.",
    `A saved skill is in the ${SKILL_TOOL} tool's list in every session of this agent, and in the "/" list of metro.box chats, right away. A new skill is given to this agent only, and starts shared with the organization's admins only: an admin can share it with people or give it to other agents on metro.box.`,
    FOLDER,
    CHANGE,
    "Skills a person made on metro.box, skills from GitHub, other agents' skills and Metro's own (metro, stage, memory) cannot be changed here.",
  ].join('\n'),
  admin: [
    'Save a skill of your organization in Metro, where it keeps its skills: make a new one, or change any skill that does not come from GitHub. Use it whenever you are asked to make, change or fix a skill. Never write a skill to ~/.claude/skills or another local folder instead.',
    "It saves as you, an admin of the organization, at once and for every person and agent that has the skill. A new skill is given to no agent and shared with the organization's admins only: share it or give it to agents on metro.box.",
    FOLDER,
    `${CHANGE} To change a skill, load it with ${SKILL_TOOL} first and pass the revision it answered: when the skill changed since, nothing is saved. Before you rewrite SKILL.md, read it whole with ${SKILL_FILE_TOOL}: ${SKILL_TOOL} leaves out its front matter.`,
    "Skills from GitHub and Metro's own (metro, stage, memory) cannot be changed here.",
  ].join('\n'),
};

const savedFile = { path: { type: 'string', description: 'The path in the skill, like SKILL.md or scripts/report.py.' }, text: { type: 'string', description: 'The whole text of the file.' } };

const skillSaveSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: "The skill's name: lowercase letters, digits and dashes, like weekly-report. SKILL.md must give the same name." },
    files: { type: 'array', description: 'The files to write, each with its whole text. SKILL.md is needed for a new skill.', items: { type: 'object', properties: savedFile, required: ['path', 'text'], additionalProperties: false } },
    remove: { type: 'array', items: { type: 'string' }, description: 'Paths of files to drop from the skill.' },
    revision: { type: 'integer', description: `The revision of the skill you are changing, as ${SKILL_TOOL} answered it. When the skill changed since, nothing is saved. Leave it out for a new skill.` },
  },
  required: ['name'],
  additionalProperties: false,
};

export const skillSaveTool = (kind: SkillSaverKind = 'agent'): McpServerTool => ({
  name: SKILL_SAVE_TOOL,
  title: 'Save a skill',
  description: DESCRIPTIONS[kind],
  inputSchema: skillSaveSchema,
  annotations: { title: 'Save a skill', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  _meta: { [FORWARD_META]: true },
});

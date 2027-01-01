import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { CanUseTool, HookCallback, HookJSONOutput, McpSdkServerConfigWithInstance, Options } from '@anthropic-ai/claude-agent-sdk';
import { QUESTION_TOOL } from '@metro-labs/core/chat-question';
import { WORKER_TOOL_NAMES } from '@metro-labs/core/chat-workers';
import { NOTES_TOOL } from '@metro-labs/core/chat-notes';
import { BROWSER_TOOL, PHONE_BROWSER_TOOL } from '@metro-labs/core/chat-tools';
import { SESSION_TOOL_NAMES } from '@metro-labs/core/chat-sessions';
import { isRecord } from '@metro-labs/core/is-record';
import type { RunnerConfig } from './config.js';
import { agentDefinitions } from './chat-agents.js';
import { DESCRIPTION_LIMIT, NO_STARTUP_WAIT, unpinnedEnv } from './runner.js';
import { projectFolder } from './session-store.js';
import { CHAT_SERVER, MEMORY_ROUTINE_TOOL, RENAME_TOOL, SHARE_TOOL, TAGS_TOOL } from './share-file.js';
import { appended, AUTO_MEMORY_OFF } from './memory.js';
import { METRO_TOOLS, STARTERS, type ChatAskers } from './chat-askers.js';
import { ownWorkersOnly, PEER_TOOLS_OFF, PEERS_REFUSED } from './own-workers.js';
import { BUNDLED_SKILLS_OFF, NATIVE_SKILLS_OFF, SKILL_TOOL_OFF, UNUSED_TOOLS_OFF } from './skills-off.js';
import { RM_RULE, WORKER_MODEL_RULE } from './rules.js';
import { CHAT_APPROVAL_RULE, CHAT_INTRO, CHAT_PEOPLE_RULES, CHAT_SESSIONS_RULE, CLAUDE_WORKERS_RULE, EPHEMERAL_CHAT_RULE, MEMORY_RULE, WORK_THROUGH_RULE, WORKER_UPDATES } from './chat-rules.js';
import { needFor } from './stage-file.js';
import { METRO_SERVER } from './tool-proxy.js';

const CHAT_RULES = [
  CHAT_INTRO,
  "- Answer here in Markdown; people see your text and tool calls as you work. Use your tools here. For long, parallel or deep work start workers (the Agent tool): here they run in the background, so say at once what you started and end your turn, never wait for them. A finished worker's result reaches you here, and what you write then is posted in this chat as a new message. A worker started inside a worker runs in its foreground.",
  WORKER_MODEL_RULE,
  WORK_THROUGH_RULE,
  MEMORY_RULE,
  `- ${RM_RULE}`,
  "- Each person's message gets its own answer, also while your workers still run.",
  CHAT_PEOPLE_RULES,
  '- A file sent to you is listed as [file: "name" (type, size) at path], a path on this machine you can read; images are also shown to you. [file not received: "name" (type, size)] is a file that did not reach this machine: say so, and they can send it again. To send a file or an image back in this chat, call share_file with its path; it shows in your reply.',
  '- To let the person choose between a few clear options, call AskUserQuestion: they see the options above their message box and pick, or write their own answer. Only for a real choice you cannot make yourself, never for a guest, and never from a worker; any other question is plain text.',
  CHAT_APPROVAL_RULE,
  CHAT_SESSIONS_RULE,
  CLAUDE_WORKERS_RULE,
].join('\n');

const OTHER_WORKER_TOOLS = WORKER_TOOL_NAMES.map((name) => `mcp__${METRO_SERVER}__${name}`);
const SESSION_TOOLS = [BROWSER_TOOL, PHONE_BROWSER_TOOL, NOTES_TOOL, ...SESSION_TOOL_NAMES].map((name) => `mcp__${METRO_SERVER}__${name}`);

const BLOCKING_TOOLS = ['ExitPlanMode', 'EnterPlanMode'];

export const MACHINE_TOOLS: readonly string[] = ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'NotebookEdit', 'WebFetch', 'Monitor', 'EnterWorktree', 'ExitWorktree'];

const COMPUTER_RULES = "- This session runs apart from your computer. Your machine tools are Metro's computer tools: bash (with run_in_background, bash_output and bash_kill), read_file, write_file, edit_file, glob, grep and web_fetch. Every path, the files people send you included, is on that computer, and your workers use the same tools. When a background job ends, Metro tells you in a turn of its own.";

const machineOff = (cfg: RunnerConfig): readonly string[] => (cfg.computer === null ? [] : MACHINE_TOOLS);

const computerRules = (cfg: RunnerConfig): string | null => (cfg.computer === null ? null : COMPUTER_RULES);

export const chatEnv = (env: NodeJS.ProcessEnv): Record<string, string | undefined> => ({ ...NO_STARTUP_WAIT, ...DESCRIPTION_LIMIT, ...unpinnedEnv(env), ...BUNDLED_SKILLS_OFF, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1', METRO_SESSION: 'chat' });

const WORKER_TOOLS = ['Agent', 'Task'];

const workerInput = (input: Parameters<HookCallback>[0], background: (agent: string | undefined) => boolean): HookJSONOutput =>
  input.hook_event_name === 'PreToolUse' && WORKER_TOOLS.includes(input.tool_name) && isRecord(input.tool_input)
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...input.tool_input, run_in_background: background(input.agent_id) } } }
    : {};

export const inForeground: HookCallback = (input) => Promise.resolve(workerInput(input, () => false));

export const inBackground: HookCallback = (input) => Promise.resolve(workerInput(input, (agent) => agent === undefined));

function workerOptions(cfg: RunnerConfig, live: boolean, askers: ChatAskers | null): Pick<Options, 'hooks' | 'perTaskStopAffordance'> {
  const worker = live ? inBackground : inForeground;
  const asked = askers === null ? [] : [STARTERS, METRO_TOOLS].map((matcher) => ({ matcher, hooks: [askers.hook] }));
  return {
    hooks: { PreToolUse: [{ matcher: WORKER_TOOLS.join('|'), hooks: [askers === null ? worker : askers.withHook(worker)] }, ...asked, ownWorkersOnly(), needFor(cfg)] },
    ...(live ? { perTaskStopAffordance: true } : {}),
  };
}

function chatServers(metro: McpSdkServerConfigWithInstance, chat: McpSdkServerConfigWithInstance | null, ephemeral = false): Pick<Options, 'mcpServers' | 'allowedTools'> {
  if (chat === null) return { mcpServers: { [METRO_SERVER]: metro } };
  return { mcpServers: { [METRO_SERVER]: metro, [CHAT_SERVER]: chat }, allowedTools: ephemeral ? [SHARE_TOOL] : [SHARE_TOOL, RENAME_TOOL, TAGS_TOOL, MEMORY_ROUTINE_TOOL, ...SESSION_TOOLS, ...OTHER_WORKER_TOOLS] };
}

const agentsOption = (cfg: RunnerConfig): Pick<Options, 'agents'> => (cfg.agents.length === 0 ? {} : { agents: agentDefinitions(cfg.agents, cfg.computer !== null) });

const sessionOption = (ephemeral: boolean, resume: string | null): Pick<Options, 'persistSession' | 'resume'> =>
  ephemeral ? { persistSession: false } : resume === null ? {} : { resume };

const promptAppend = (cfg: RunnerConfig, memory: string | null, ephemeral: boolean): string =>
  appended([cfg.prompt, memory, CHAT_RULES, ephemeral ? EPHEMERAL_CHAT_RULE : null, computerRules(cfg)]);

export function chatOptions(cfg: RunnerConfig, metro: McpSdkServerConfigWithInstance, resume: string | null, canUseTool: CanUseTool, env = process.env, chat: McpSdkServerConfigWithInstance | null = null, live = false, askers: ChatAskers | null = null, memory: string | null = null, ephemeral = false): Options {
  return {
    ...(cfg.model === null ? {} : { model: cfg.model }),
    cwd: cfg.cwd,
    env: { ...chatEnv(env), ...AUTO_MEMORY_OFF },
    ...(cfg.claude === null ? {} : { pathToClaudeCodeExecutable: cfg.claude }),
    settingSources: ['user', 'project', 'local'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: promptAppend(cfg, memory, ephemeral) },
    ...chatServers(metro, chat, ephemeral),
    disallowedTools: [...BLOCKING_TOOLS, ...(live ? [] : [QUESTION_TOOL]), ...SKILL_TOOL_OFF, ...UNUSED_TOOLS_OFF, ...PEER_TOOLS_OFF, ...machineOff(cfg)],
    ...NATIVE_SKILLS_OFF,
    ...PEERS_REFUSED,
    permissionMode: cfg.permissionMode,
    allowDangerouslySkipPermissions: cfg.permissionMode === 'bypassPermissions',
    canUseTool,
    ...workerOptions(cfg, live, askers),
    ...agentsOption(cfg),
    extraArgs: { 'append-subagent-system-prompt': `${WORKER_UPDATES}\n\n${RM_RULE}` },
    includePartialMessages: true,
    ...sessionOption(ephemeral, resume),
  };
}

export const kept = (claudeDir: string, cwd: string, session: string | null): string | null =>
  session !== null && existsSync(join(claudeDir, 'projects', projectFolder(cwd), `${session}.jsonl`)) ? session : null;

export function resolvedResume(cfg: RunnerConfig, requested: string | null, staged: string, ephemeral: boolean): { ok: true; resume: string | null } | { ok: false } {
  if (ephemeral) return { ok: true, resume: null };
  const resume = kept(cfg.claudeDir, cfg.cwd, requested);
  if (requested !== null && resume === null && staged === 'failed') return { ok: false };
  return { ok: true, resume };
}

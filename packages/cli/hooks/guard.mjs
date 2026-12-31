#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

const SESSION = process.env.METRO_SESSION;
if (SESSION === 'memory') process.exit(0);
const HOME = process.env.METRO_AGENT_HOME || process.env.HOME || homedir();

const BLOCKING = new Set(['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode']);
const ORCHESTRATION = new Set([
  'Agent',
  'SendMessage',
  'Workflow',
  'ToolSearch',
  'Skill',
  'ScheduleWakeup',
  'Monitor',
  'CronCreate',
  'CronList',
  'CronDelete',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskOutput',
  'TaskStop',
  'TaskUpdate',
]);
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;
const MCP = /^mcp__/;
const METRO_MCP = /^mcp__metro__/;
const CONNECTOR_CALL = 'mcp__metro__tool_call';
const COMPUTER = new Set(['bash', 'bash_output', 'bash_kill', 'read_file', 'write_file', 'edit_file', 'glob', 'grep', 'apply_patch', 'web_fetch'].map((name) => `mcp__metro__${name}`));

const connectorWork = (tool) =>
  `A connector call is work, not orchestration: ${tool} reads somebody's files, mail or records, and its answer can be long enough to crowd out what you are here to follow. Only metro's own tools run on this thread. Delegate it to a subagent with the Agent tool (run_in_background: true; the worker reaches every connector) and relay what it finds.`;

const SKILLS_HERE =
  "Skills live in Metro, not on this server: nothing reads this folder, so a skill kept here is in no other session and not in the chat's / list. Save it with the skill_save tool (mcp__metro__skill_save) instead; it is then everywhere at once. To look at an old skill kept here, use Read or Glob.";
const MEMORY_HERE =
  'Memory lives in Metro, not on this server: nothing keeps these files for the agent. Save what lasts with the memory tool (mcp__metro__memory) instead.';
const FILE_TOOLS = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };
const COMPUTER_FILES = { mcp__metro__write_file: 'path', mcp__metro__edit_file: 'path' };
const SHELLS = new Set(['Bash', 'mcp__metro__bash']);
const PATCH = 'mcp__metro__apply_patch';
const COMPUTER_READ = 'mcp__metro__read_file';
const PATCH_PATHS = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;
const SKILL_DIRS = ['.claude/skills', '.claude/commands'];
const MEMORY_FILES = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'];
const MEMORY_DIRS = ['.claude/rules'];
const AUTO_MEMORY = /^\.claude\/projects\/[^/]+\/memory(\/|$)/;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HOME_IN_SHELL = `(?:~|\\$HOME|\\$\\{HOME\\}|${escaped(HOME)})`;
const SHELL_SKILLS = new RegExp(`${HOME_IN_SHELL}/\\.claude/(?:skills|commands)(?:/|\\b|$)`);
const SHELL_MEMORY = new RegExp(`${HOME_IN_SHELL}/(?:CLAUDE(?:\\.local)?\\.md|\\.claude/(?:CLAUDE\\.md|rules(?:/|\\b|$)|projects/[^\\s/]+/memory(?:/|\\b|$)))`);

function settled(path) {
  const tail = [];
  let head = path;
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(head.slice(dirname(head).length + 1));
    head = dirname(head);
  }
  try {
    return join(realpathSync(head), ...tail);
  } catch {
    return path;
  }
}

const within = (inside, dirs) => dirs.some((dir) => inside === dir || inside.startsWith(`${dir}/`));

function placeOf(raw, cwd) {
  const named = raw.startsWith('~/') ? join(HOME, raw.slice(2)) : raw;
  const home = settled(resolve(HOME));
  const path = settled(resolve(cwd, named));
  if (!path.startsWith(`${home}${sep}`)) return null;
  const inside = path.slice(home.length + 1).split(sep).join('/');
  if (within(inside, SKILL_DIRS)) return SKILLS_HERE;
  if (MEMORY_FILES.includes(inside) || within(inside, MEMORY_DIRS) || AUTO_MEMORY.test(inside)) return MEMORY_HERE;
  return null;
}

function patchRefusal(patch) {
  for (const [, raw] of patch.matchAll(PATCH_PATHS)) {
    const refusal = placeOf(raw.trim(), HOME);
    if (refusal !== null) return refusal;
  }
  return null;
}

function storeRefusal(payload, tool, input) {
  const key = FILE_TOOLS[tool];
  if (key !== undefined && typeof input[key] === 'string') return placeOf(input[key], typeof payload.cwd === 'string' ? payload.cwd : HOME);
  const computerKey = COMPUTER_FILES[tool];
  if (computerKey !== undefined && typeof input[computerKey] === 'string') return placeOf(input[computerKey], HOME);
  if (tool === PATCH && typeof input.input === 'string') return patchRefusal(input.input);
  if (!SHELLS.has(tool) || typeof input.command !== 'string') return null;
  if (SHELL_SKILLS.test(input.command)) return SKILLS_HERE;
  return SHELL_MEMORY.test(input.command) ? MEMORY_HERE : null;
}

function answer(decision, reason) {
  process.stdout.write(
    `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } })}\n`,
  );
}

const orchestratorOnly = (tool) =>
  `The main thread is orchestrator-only, so ${tool === '' ? 'this tool' : tool} is not available here. Delegate the work to a subagent with the Agent tool (run_in_background: true; the worker agent has full tool access) or to a Workflow; a worker also writes the answer in the chat that asked.`;

function verdict(payload, input) {
  const tool = typeof payload.tool_name === 'string' ? payload.tool_name : '';
  if (BLOCKING.has(tool))
    return `${tool} blocks the session waiting on the terminal, and nobody is watching it. Decide with your best judgement and state the assumption, or have a worker ask in the chat the request came from, and keep working in the meantime.`;
  const store = storeRefusal(payload, tool, input);
  if (store !== null) return store;
  if (typeof payload.agent_id === 'string' && payload.agent_id !== '') return null;
  if (tool === 'Agent' && input.run_in_background === false)
    return 'A foreground subagent blinds the main thread: it cannot see what arrives until the agent finishes. Re-issue the identical Agent call with run_in_background: true, then wait for the task notification.';
  if (ORCHESTRATION.has(tool)) return null;
  if (tool === CONNECTOR_CALL) return connectorWork(tool);
  if (tool === COMPUTER_READ && typeof input.path === 'string' && IMAGE.test(input.path)) return null;
  if (COMPUTER.has(tool)) return orchestratorOnly(tool);
  if (METRO_MCP.test(tool)) return null;
  if (MCP.test(tool)) return connectorWork(tool);
  if (tool === 'Read' && typeof input.file_path === 'string' && IMAGE.test(input.file_path)) return null;
  return orchestratorOnly(tool);
}

let payload = {};
try {
  payload = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  payload = {};
}
const shaped = payload !== null && typeof payload === 'object' ? payload : {};
const input = shaped.tool_input !== null && typeof shaped.tool_input === 'object' ? shaped.tool_input : {};
const reason = SESSION === 'chat' ? storeRefusal(shaped, typeof shaped.tool_name === 'string' ? shaped.tool_name : '', input) : verdict(shaped, input);
if (reason !== null) answer('deny', reason);

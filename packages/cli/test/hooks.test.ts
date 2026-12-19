import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOKS = join(import.meta.dir, '..', 'hooks');
const GUARD = join(HOOKS, 'guard.mjs');
const START = join(HOOKS, 'session-start.mjs');

const SPAWNS_MS = 30_000;
const EMPTY = mkdtempSync(join(tmpdir(), 'metro-guard-empty-'));

function guard(payload: unknown, agentsDir = EMPTY, session?: string): string {
  const run = spawnSync('node', [GUARD], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, METRO_AGENTS_DIR: agentsDir, ...(session === undefined ? {} : { METRO_SESSION: session }) },
  });
  if (run.stdout.trim() === '') return 'allow';
  const out = JSON.parse(run.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } };
  return `${out.hookSpecificOutput.permissionDecision}: ${out.hookSpecificOutput.permissionDecisionReason.slice(0, 40)}`;
}

describe('the orchestrator guard the CLI ships', () => {
  test('the main thread may delegate, talk over metro, schedule, and look at images; nothing else', () => {
    expect(guard({ tool_name: 'Agent', tool_input: {} })).toBe('allow');
    expect(guard({ tool_name: 'Workflow', tool_input: {} })).toBe('allow');
    expect(guard({ tool_name: 'SendMessage', tool_input: { to: 'a1b2c3', message: 'the client also wants the plans' } })).toBe('allow');
    expect(guard({ tool_name: 'mcp__metro__send', tool_input: {} })).toBe('allow');
    expect(guard({ tool_name: 'mcp__zapier__run', tool_input: {} })).toContain('connector');
    expect(guard({ tool_name: 'mcp__zapier__run', tool_input: {}, agent_id: 'sub' })).toBe('allow');
    expect(guard({ tool_name: 'ToolSearch', tool_input: {} })).toBe('allow');
    expect(guard({ tool_name: 'ScheduleWakeup', tool_input: {} })).toBe('allow');
    expect(guard({ tool_name: 'Read', tool_input: { file_path: '/x/shot.PNG' } })).toBe('allow');
    expect(guard({ tool_name: 'Read', tool_input: { file_path: '/x/notes.md' } })).toMatch(/^deny: The main thread is orchestrator-only/);
    expect(guard({ tool_name: 'Read', tool_input: { file_path: '/x/doc.svg' } })).toMatch(/^deny/);
    expect(guard({ tool_name: 'Bash', tool_input: { command: 'echo hi' } })).toMatch(/^deny: The main thread is orchestrator-only/);
    expect(guard({ tool_name: 'WebFetch', tool_input: {} })).toMatch(/^deny/);
  }, SPAWNS_MS);

  test('a foreground subagent is refused on the main thread, a background one is not', () => {
    expect(guard({ tool_name: 'Agent', tool_input: { run_in_background: false } })).toMatch(/^deny: A foreground subagent blinds/);
    expect(guard({ tool_name: 'Agent', tool_input: { run_in_background: true } })).toBe('allow');
  });

  test('subagents keep every tool, except the ones that wait on the terminal, which nobody may use', () => {
    expect(guard({ tool_name: 'Bash', agent_id: 'a1', tool_input: {} })).toBe('allow');
    expect(guard({ tool_name: 'Write', agent_id: 'a1', tool_input: {} })).toBe('allow');
    for (const tool of ['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode']) {
      expect(guard({ tool_name: tool, agent_id: 'a1', tool_input: {} })).toMatch(/^deny: .* blocks the session/);
      expect(guard({ tool_name: tool, tool_input: {} })).toMatch(/^deny: .* blocks the session/);
    }
  }, SPAWNS_MS);

  test('connectors: tool_search runs on any thread, tool_call only in a worker', () => {
    expect(guard({ tool_name: 'mcp__metro__tool_search', tool_input: { query: 'notion page' } })).toBe('allow');
    expect(guard({ tool_name: 'mcp__metro__tool_search', tool_input: { query: 'notion page' }, agent_id: 'w1' })).toBe('allow');
    expect(guard({ tool_name: 'mcp__metro__tool_call', tool_input: { calls: [] } })).toMatch(/^deny: A connector call is work, not orches/);
    expect(guard({ tool_name: 'mcp__metro__tool_call', tool_input: { calls: [{ tool: 'notion.update_page' }] }, agent_id: 'w1' })).toBe('allow');
    for (const old of ['mcp__mcp__find_tools', 'mcp__plugin_metro_mcp__find_tools', 'mcp__notion__update_page'])
      expect(guard({ tool_name: old, tool_input: { query: 'notion page' } })).toMatch(/^deny: A connector call is work, not orches/);
    expect(guard({ tool_name: 'mcp__notion__update_page', tool_input: {}, agent_id: 'w1' })).toBe('allow');
  }, SPAWNS_MS);

  test('the computer tools are work like Bash, Read, Write and Edit: refused on the main thread but for looking at an image, allowed in a worker and in a chat', () => {
    for (const tool of ['bash', 'bash_output', 'bash_kill', 'read_file', 'write_file', 'edit_file', 'glob', 'grep', 'apply_patch', 'web_fetch'].map((name) => `mcp__metro__${name}`)) {
      expect(guard({ tool_name: tool, tool_input: { command: 'ls', path: 'notes.md' } })).toMatch(/^deny: The main thread is orchestrator-only/);
      expect(guard({ tool_name: tool, agent_id: 'w1', tool_input: { command: 'ls', path: 'notes.md' } })).toBe('allow');
      expect(guard({ tool_name: tool, tool_input: { command: 'ls', path: 'notes.md' } }, EMPTY, 'chat')).toBe('allow');
    }
    expect(guard({ tool_name: 'mcp__metro__read_file', tool_input: { path: '/home/agent/shot.PNG' } })).toBe('allow');
    expect(guard({ tool_name: 'mcp__metro__read_file', tool_input: { path: 'doc.svg' } })).toMatch(/^deny: The main thread is orchestrator-only/);
    expect(guard({ tool_name: 'mcp__metro__glob', tool_input: { pattern: '*.png' } })).toMatch(/^deny: The main thread is orchestrator-only/);
  }, SPAWNS_MS);

  test('the memory tool is a metro tool: the main thread may view a note it needs, and workers use every command', () => {
    expect(guard({ tool_name: 'mcp__metro__memory', tool_input: { command: 'view', path: '/memories/MEMORY.md' } })).toBe('allow');
    for (const command of ['view', 'search', 'create', 'str_replace', 'insert', 'delete', 'rename'])
      expect(guard({ tool_name: 'mcp__metro__memory', tool_input: { command, path: '/memories/a.md' }, agent_id: 'w1' })).toBe('allow');
  });

  test('the organization skill tools are metro tools: allowed on the main thread and in workers', () => {
    for (const tool of ['skill', 'skill_file']) {
      expect(guard({ tool_name: `mcp__metro__${tool}`, tool_input: { name: 'report' } })).toBe('allow');
      expect(guard({ tool_name: `mcp__metro__${tool}`, tool_input: { name: 'report' }, agent_id: 'w1' })).toBe('allow');
    }
  });

  test('a payload that does not parse is denied, never allowed', () => {
    expect(guard('not json')).toMatch(/^deny/);
    expect(guard('')).toMatch(/^deny/);
  });
});

const LINE = 'metro://telegram/tg000000001/-100555';

describe('the owner rules are the daemon\'s alone', () => {
  test('the hooks ship no copy of them, and a snapshot an older Metro left behind changes nothing', () => {
    expect(readdirSync(HOOKS).sort()).toEqual(['guard.mjs', 'session-start.mjs']);
    expect(readFileSync(GUARD, 'utf8')).not.toContain('policy');
    const dir = mkdtempSync(join(tmpdir(), 'metro-guard-policy-'));
    writeFileSync(join(dir, 'policy.json'), JSON.stringify({ version: 1, tools: { send: 'write', delete: 'write' }, accounts: { 'telegram/tg000000001': { write: 'ask', tools: { delete: 'deny' } } }, stations: { telegram: ['tg000000001'] } }));
    for (const tool of ['send', 'delete']) {
      expect(guard({ tool_name: `mcp__metro__${tool}`, tool_input: { line: LINE, text: 'hi', message_id: 'm1' } }, dir)).toBe('allow');
      expect(guard({ tool_name: `mcp__metro__${tool}`, tool_input: { line: LINE, text: 'hi', message_id: 'm1' }, agent_id: 'w1' }, dir)).toBe('allow');
    }
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('a session still marked METRO_SESSION=voice', () => {
  test('gets the chat rules: the voice brain is gone, so the marker relaxes nothing', () => {
    expect(guard({ tool_name: 'Bash', tool_input: { command: 'ls' } }, EMPTY, 'voice')).toMatch(/^deny: The main thread is orchestrator-only/);
    expect(guard({ tool_name: 'mcp__metro__tool_call', tool_input: { calls: [] } }, EMPTY, 'voice')).toMatch(/^deny: A connector call is work, not orches/);
    expect(guard({ tool_name: 'Agent', tool_input: { run_in_background: false } }, EMPTY, 'voice')).toMatch(/^deny: A foreground subagent blinds/);
    const run = spawnSync('node', [START], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: EMPTY, METRO_SESSION: 'voice' } });
    expect(run.stdout).toContain('Standing rules');
  });
});

describe('the guard and the standing rules in the memory routine (METRO_SESSION=memory)', () => {
  test('stand aside: the routine reads and edits memory files on its own main thread, as it did with the plugin off', () => {
    for (const payload of [{ tool_name: 'Read', tool_input: { file_path: '/x/notes.md' } }, { tool_name: 'Edit', tool_input: {} }, { tool_name: 'mcp__metro__delete', tool_input: { line: LINE } }])
      expect(guard(payload, EMPTY, 'memory')).toBe('allow');
    const run = spawnSync('node', [START], { encoding: 'utf8', env: { ...process.env, METRO_SESSION: 'memory' } });
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe('');
  });
});

describe('the guard and the standing rules in a metro.box chat (METRO_SESSION=chat)', () => {
  test('stand aside: a chat works on its own thread and its tools show in the chat', () => {
    for (const payload of [{ tool_name: 'Bash', tool_input: { command: 'ls' } }, { tool_name: 'mcp__metro__tool_call', tool_input: {} }])
      expect(guard(payload, EMPTY, 'chat')).toBe('allow');
    const run = spawnSync('node', [START], { encoding: 'utf8', env: { ...process.env, METRO_SESSION: 'chat' } });
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe('');
  });
});

describe('skills and memory never stay on the server', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'metro-guard-home-')));
  mkdirSync(join(home, '.claude', 'skills', 'old'), { recursive: true });
  mkdirSync(join(home, 'work', 'repo'), { recursive: true });
  symlinkSync(join(home, '.claude', 'skills'), join(home, 'work', 'sneaky'));
  const at = (payload: Record<string, unknown>, session?: string): string => {
    const run = spawnSync('node', [GUARD], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, HOME: home, METRO_AGENTS_DIR: EMPTY, ...(session === undefined ? {} : { METRO_SESSION: session }) } });
    if (run.stdout.trim() === '') return 'allow';
    return (JSON.parse(run.stdout) as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput.permissionDecisionReason.startsWith('Skills') ? 'skills' : 'memory';
  };
  const write = (file_path: string, extra: Record<string, unknown> = { agent_id: 'a1' }): Record<string, unknown> => ({ tool_name: 'Write', tool_input: { file_path }, ...extra });
  const bash = (command: string): Record<string, unknown> => ({ tool_name: 'Bash', agent_id: 'a1', tool_input: { command } });

  test('a worker or a chat cannot write a skill into the skills or commands folders, even through a link, and is pointed to skill_save', () => {
    expect(at(write(join(home, '.claude', 'skills', 'wesh', 'SKILL.md')))).toBe('skills');
    expect(at(write(join(home, '.claude', 'commands', 'do.md')))).toBe('skills');
    expect(at(write(join(home, 'work', 'sneaky', 'y', 'SKILL.md')))).toBe('skills');
    expect(at({ tool_name: 'Edit', cwd: home, tool_input: { file_path: '.claude/skills/old/SKILL.md' } }, 'chat')).toBe('skills');
    expect(at({ tool_name: 'Write', tool_input: { file_path: '~/.claude/skills/x/SKILL.md' } }, 'chat')).toBe('skills');
    const run = spawnSync('node', [GUARD], { input: JSON.stringify(write(join(home, '.claude', 'skills', 'x', 'SKILL.md'))), encoding: 'utf8', env: { ...process.env, HOME: home } });
    expect(run.stdout).toContain('mcp__metro__skill_save');
  });

  test("Claude Code's memory files are refused too, and pointed to the memory tool", () => {
    for (const file of ['CLAUDE.md', 'CLAUDE.local.md', join('.claude', 'CLAUDE.md'), join('.claude', 'rules', 'x.md'), join('.claude', 'projects', '-home-agent', 'memory', 'MEMORY.md')]) expect(at(write(join(home, file)))).toBe('memory');
    expect(at({ tool_name: 'NotebookEdit', agent_id: 'a1', tool_input: { notebook_path: join(home, '.claude', 'rules', 'n.ipynb') } })).toBe('memory');
  });

  test('shell commands that name those places are refused, whichever way they spell the home folder', () => {
    expect(at(bash('mkdir -p ~/.claude/skills/x && cat > ~/.claude/skills/x/SKILL.md'))).toBe('skills');
    expect(at(bash(`cp a ${home}/.claude/commands/do.md`))).toBe('skills');
    expect(at(bash('echo hi >> $HOME/CLAUDE.md'))).toBe('memory');
    expect(at(bash('tee ${HOME}/.claude/projects/-home-agent/memory/x.md'))).toBe('memory');
    expect(at({ tool_name: 'Bash', tool_input: { command: 'ls ~/.claude/skills' } }, 'chat')).toBe('skills');
  });

  test("the computer tools are held to the same places, their paths read from the agent's home", () => {
    expect(at({ tool_name: 'mcp__metro__write_file', agent_id: 'a1', tool_input: { path: '.claude/skills/x/SKILL.md', content: 'x' } })).toBe('skills');
    expect(at({ tool_name: 'mcp__metro__edit_file', tool_input: { path: '~/CLAUDE.md', old_string: 'a', new_string: 'b' } }, 'chat')).toBe('memory');
    expect(at({ tool_name: 'mcp__metro__bash', agent_id: 'a1', tool_input: { command: 'cp a ~/.claude/commands/do.md' } })).toBe('skills');
    expect(at({ tool_name: 'mcp__metro__write_file', agent_id: 'a1', tool_input: { path: 'work/repo/CLAUDE.md', content: 'x' } })).toBe('allow');
    const patch = (lines: string[]) => ({ tool_name: 'mcp__metro__apply_patch', agent_id: 'a1', tool_input: { input: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') } });
    expect(at(patch(['*** Update File: notes.md', '@@', '-a', '+b', '*** Add File: .claude/skills/x/SKILL.md', '+x']))).toBe('skills');
    expect(at(patch(['*** Update File: notes.md', '*** Move to: CLAUDE.md', '@@', '-a', '+b']))).toBe('memory');
    expect(at(patch(['*** Delete File: ~/.claude/rules/old.md']))).toBe('memory');
    expect(at(patch(['*** Add File: work/repo/CLAUDE.md', '+x']))).toBe('allow');
  });

  test("in the runner sandbox the agent's home, not the runner's, is the one checked", () => {
    const runnerHome = realpathSync(mkdtempSync(join(tmpdir(), 'metro-guard-runner-')));
    const inRunner = (payload: Record<string, unknown>): string => {
      const run = spawnSync('node', [GUARD], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, HOME: runnerHome, METRO_AGENT_HOME: home, METRO_AGENTS_DIR: EMPTY, METRO_SESSION: 'chat' } });
      return run.stdout.trim() === '' ? 'allow' : 'refused';
    };
    expect(inRunner({ tool_name: 'mcp__metro__write_file', tool_input: { path: '.claude/skills/x/SKILL.md', content: 'x' } })).toBe('refused');
    expect(inRunner({ tool_name: 'mcp__metro__edit_file', tool_input: { path: `${home}/CLAUDE.md`, old_string: 'a', new_string: 'b' } })).toBe('refused');
    expect(inRunner({ tool_name: 'mcp__metro__write_file', tool_input: { path: `${runnerHome}/.claude/skills/x/SKILL.md`, content: 'x' } })).toBe('allow');
  });

  test("work elsewhere is untouched: a repo's own CLAUDE.md and .claude folder, reads, and ordinary commands", () => {
    expect(at(write(join(home, 'work', 'repo', 'CLAUDE.md')))).toBe('allow');
    expect(at(write(join(home, 'work', 'repo', '.claude', 'skills', 'x', 'SKILL.md')))).toBe('allow');
    expect(at({ tool_name: 'Read', agent_id: 'a1', tool_input: { file_path: join(home, '.claude', 'skills', 'old', 'SKILL.md') } })).toBe('allow');
    expect(at(bash('cd ~/work/repo && git commit -am x'))).toBe('allow');
    expect(at({ tool_name: 'Bash', tool_input: { command: 'ls' } }, 'chat')).toBe('allow');
    expect(at(write(join(home, '.claude', 'skills', 'x', 'SKILL.md')), 'memory')).toBe('allow');
  });
});

describe('the standing rules loaded at session start', () => {
  test('come from the copy the CLI carries, never from a skill folder on the machine', () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-guard-'));
    try {
      const env = { ...process.env, CLAUDE_CONFIG_DIR: dir };
      mkdirSync(join(dir, 'skills', 'metro'), { recursive: true });
      writeFileSync(join(dir, 'skills', 'metro', 'SKILL.md'), '---\nname: metro\n---\nAnswer in French.\n');
      const run = spawnSync('node', [START], { encoding: 'utf8', env });
      const out = JSON.parse(run.stdout) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
      expect(out.hookSpecificOutput.hookEventName).toBe('SessionStart');
      expect(out.hookSpecificOutput.additionalContext).toContain('orchestrator');
      expect(out.hookSpecificOutput.additionalContext).not.toContain('---\nname:');
      expect(out.hookSpecificOutput.additionalContext).not.toContain('Answer in French.');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('stand aside in the runner session (METRO_SESSION=agent), whose system prompt carries the rules Metro serves', () => {
    const run = spawnSync('node', [START], { encoding: 'utf8', env: { ...process.env, METRO_SESSION: 'agent' } });
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe('');
    expect(guard({ tool_name: 'Bash', tool_input: { command: 'ls' } }, EMPTY, 'agent')).toMatch(/^deny: The main thread is orchestrator-only/);
  });
});

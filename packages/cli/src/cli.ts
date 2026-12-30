#!/usr/bin/env node
import { whoisAuthorized } from './api.js';
import { stopAll } from './control.js';
import { tailEvents } from './tail.js';
import { agentSession } from './agent.js';
import { chatTurn } from './chat.js';
import { runnerService } from './runner.js';
import { automationCommand } from './automation.js';
import { memoryRoutine } from './memory.js';
import { update } from './update.js';
import { serve } from './serve.js';
import { service, serviceStopHint } from './service.js';
import { currentVersion } from './version.js';

const USAGE = `metro: run your agent on this machine

  metro serve --public-url https://<address> [--port <n>] [--owner <organization id>]
                  run the daemon: the agent, its channels and its connectors live in
                  ~/.metro/agents here, and it is published at the https address the
                  reverse proxy in front of this machine serves, which --public-url names
                  (required); the page at metro.box manages it through the
                  link it prints; --owner names the organization whose members may sign
                  in, needed on the first start only; Stop on the page parks the daemon and keeps the
                  address, so Start works from the page too
  metro service install --public-url https://<address> [--port <n>] [--owner <organization id>] [--user metro]
                  run metro serve as a service (systemd on Linux, launchd on macOS): it
                  starts at boot and after a crash, so the page can stop, start and
                  restart it with no shell; on Linux, root passes --user metro so Metro
                  runs as its own user and Claude Code as the user agent, and on a
                  machine that already has the service --user metro alone only updates
                  the root side; metro service uninstall and status as well
  metro stop      stop metro on this machine, metro serve included
  metro tail [agent-id]
                  follow this machine's inbound events, one JSON line each
  metro whoami    print the agent this machine runs
  metro agent     run chat, calls and background workers in one Agent SDK conversation,
                  using the Gateway page's model through the daemon's model gateway;
                  resume it after a restart; call audio runs independently
  metro agent --prepare
                  install the Agent SDK runtime and the Claude Code it bundles if needed,
                  and check that it runs, without starting a session or connecting to chat
  metro chat      answer one metro.box chat message in that chat's own Agent SDK session;
                  the daemon starts it as the agent, sends the message on stdin and reads
                  the reply as JSON lines on stdout
  metro runner    serve this agent's chat processes from its runner sandbox: listens on
                  port 8421 for its daemon, reads the runner key at /etc/metro-runner/key,
                  reaches the daemon at METRO_RUNNER_DAEMON with it, and checks paths
                  against METRO_AGENT_HOME; it only loads the runner store that
                  metro agent --prepare made (METRO_RUNNER_STORE) and installs nothing
  metro task submit <routine> <prompt-file> [--slot <UTC ISO timestamp>] [--dry-run]
  metro task status [routine]
  metro task finish <uuid> <token> completed|blocked
                  queue work without starting a session, or read safe local task metadata;
                  default slot is the current UTC hour; use --slot for other cadences;
                  accepted is saved, not executed; finish awaits runner verification;
                  --dry-run writes nothing; local authorization is not fresh owner approval
  metro memory    run the memory routine once: when Claude Code transcripts changed since
                  the last run, the Claude Code bundled with the Agent SDK follows the memory
                  skill Metro loads with its skill tool and files them into its memory with
                  Metro's memory tools only
  metro update    update to the newest published version (--check only reports);
                  --restart also asks the running daemon to restart on it once nothing
                  runs in its chats, 6 hours at most
  metro version   print this CLI's version

  METRO_WEBHOOK_PORT the daemon's port (default 8420)
  METRO_AGENTS_DIR   where the agents live (default ~/.metro/agents)
  METRO_AGENT_KEY    the key metro tail presents, instead of the agent file's
  METRO_RUNTIME_DIR  run the daemon from this directory instead of the bundled one
`;

async function stopDaemon(): Promise<number> {
  const stopped = await stopAll();
  if (stopped.length === 0) {
    process.stderr.write('no metro daemon is running on this machine\n');
    return 1;
  }
  for (const d of stopped)
    process.stderr.write(`Stopped metro (pid ${String(d.pid)}, via ${d.via})\n`);
  const hint = serviceStopHint();
  if (hint !== null) process.stderr.write(`${hint}\n`);
  return 0;
}

const HELP = new Set([undefined, 'help', '--help', '-h']);

const COMMANDS: Record<string, () => Promise<number>> = {
  whoami: async () => {
    const { agent, where } = await whoisAuthorized();
    process.stdout.write(`agent ${agent} on ${where}\n`);
    return 0;
  },
  serve: () => serve(process.argv.slice(3)),
  service: () => service(process.argv.slice(3)),
  stop: stopDaemon,
  tail: () => tailEvents(process.argv.slice(3)),
  agent: () => agentSession(process.argv.slice(3)),
  chat: () => chatTurn(process.argv.slice(3)),
  runner: () => runnerService(process.argv.slice(3)),
  task: () => automationCommand(process.argv.slice(3)),
  memory: () => memoryRoutine(),
  update: () => update(process.argv.slice(3)),
  version: async () => {
    process.stdout.write(`${currentVersion()}\n`);
    return Promise.resolve(0);
  },
};

async function run(command: string | undefined): Promise<number> {
  const handler = command === undefined ? undefined : COMMANDS[command];
  if (handler !== undefined) return handler();
  process.stderr.write(USAGE);
  return HELP.has(command) ? 0 : 1;
}

const code = await run(process.argv[2]).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`metro: ${message}\n`);
  return 1;
});

process.exit(code);

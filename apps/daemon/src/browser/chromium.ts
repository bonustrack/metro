import { userInfo } from 'node:os';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { runCommand } from '../agent-user/agent-async.js';
import { AGENT_NAME, agentUser, asAgent, asAgentSession, SH, SYSTEM_PATH } from '../agent-user/user.js';
import { inSessionScope } from '../claude/memory.js';
import { browserEgress } from './egress.js';

const INSTALL = 'Chromium is unavailable. As the agent user, install Chromium with bunx playwright install chromium --only-shell, or put chromium in ~/.local/bin with its system libraries. Keep the sandbox enabled.';
const LIMIT = { timeoutMs: 5_000, outputMax: 1024 };
const FIND = `
if [ -r "$HOME/.local/bin/headless-chromium-env" ]; then
  . "$HOME/.local/bin/headless-chromium-env" >/dev/null
fi
for bin in "$HEADLESS_CHROMIUM" "$HOME/.local/bin/chromium" /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome*/{headless_shell,chrome-headless-shell}; do
  if [ -f "$bin" ] && [ -x "$bin" ]; then break; fi
done
[ -x "$bin" ] || exit 127
`;
const LAUNCH = `${FIND}
profile=$1
shift
printf '%s\\n' "$$" > "$profile/group"
exec "$bin" "--user-data-dir=$profile/data" "$@" 3<&0 4>&1 </dev/null >/dev/null`;
const END = `
if [ -f "$1/group" ]; then
  read -r pid < "$1/group"
  case "$pid" in ''|*[!0-9]*) exit 1;; esac
  if [ "$pid" -gt 1 ]; then /bin/kill -KILL -- "-$pid" 2>/dev/null || true; fi
fi
rm -rf -- "$1"`;

const flags = (proxy: string): string[] => [
  '--headless', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-extensions', '--disable-sync', '--disable-dev-shm-usage', '--disable-quic', '--disable-component-update',
  '--disable-features=MediaRouter,OptimizationHints,Translate', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  `--proxy-server=${proxy}`, '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--window-size=1280,800', '--mute-audio', '--renderer-process-limit=3', 'about:blank',
];

async function profileDir(): Promise<string> {
  const made = await runCommand(asAgent('mktemp', ['-d', '/tmp/metro-browser.XXXXXXXXXX']), 'browser profile', LIMIT);
  const profile = made.stdout.toString().trim();
  if (made.status !== 0 || !/^\/tmp\/metro-browser\.[a-zA-Z0-9]{10}$/.test(profile)) throw new Error('No browser profile');
  return profile;
}

async function remove(profile: string): Promise<void> {
  const result = await runCommand(asAgent(SH, ['-c', END, 'metro', profile]), 'browser cleanup', LIMIT);
  if (result.status !== 0) log.warn('browser: could not clear a profile');
}

export interface Chromium {
  child: ChildProcessWithoutNullStreams;
  stop: () => Promise<void>;
}

export async function launch(): Promise<Chromium> {
  const user = agentUser();
  const self = userInfo();
  if (!user && (self.username !== AGENT_NAME || self.uid <= 0 || process.platform !== 'linux')) throw new ApiError('The agent user is missing. Reinstall Metro on this box.', 409);
  const proxy = await browserEgress();
  let profile: string | undefined;
  try {
    profile = await profileDir();
    const dir = profile;
    const command = asAgentSession('/usr/bin/setsid', ['--wait', '/bin/bash', '-c', LAUNCH, 'metro', dir, ...flags(proxy.url)]);
    const env = user ? { PATH: SYSTEM_PATH } : { PATH: SYSTEM_PATH, HOME: self.homedir, USER: AGENT_NAME, LANG: 'C.UTF-8' };
    const child = spawn(...inSessionScope(command), { env, cwd: '/', stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.resume();
    const ended = new Promise<void>((resolve) => {
      child.once('close', () => { resolve(); });
      child.once('error', () => { resolve(); });
    });
    const stop = async (): Promise<void> => {
      proxy.close();
      child.stdin.end();
      await Promise.race([ended, delay(1500)]);
      await remove(dir);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    };
    return { child, stop };
  } catch {
    proxy.close();
    if (profile !== undefined) await remove(profile);
    throw new ApiError(INSTALL, 409);
  }
}

export const unavailable = (): ApiError => new ApiError(INSTALL, 409);

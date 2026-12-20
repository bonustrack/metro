import { readFileSync } from 'node:fs';
import { errMsg, log } from '@metro-labs/core/log';
import { RUNNER_PATH, runnerLine, type RunnerSetup } from '@metro-labs/core/runner-link';
import { ApiError } from '@metro-labs/http/api-error';
import { RemoteChild } from './remote-child.js';
import type { TranscriptSink } from './transcripts.js';

export const RUNNER_URL_FILE = '/etc/metro-runner-url';
const NO_RUNNER = 'This agent has no runner yet, so this chat cannot start there.';

export function runnerHostOf(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' || url.port === '' || url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') return null;
  return url.host;
}

export function runnerUrlOf(text: string): string | null {
  const host = runnerHostOf(text);
  return host === null ? null : `ws://${host}${RUNNER_PATH}`;
}

export interface RunnerSpawnerDeps {
  key: () => string | null;
  setup: () => RunnerSetup;
  sink: TranscriptSink;
  urlFile?: string;
  ahead?: boolean;
}

interface Ahead {
  child: RemoteChild;
  setup: string;
}

export class RunnerSpawner {
  private ahead: Ahead | null = null;

  constructor(private readonly deps: RunnerSpawnerDeps) {}

  url(): string | null {
    try {
      return runnerUrlOf(readFileSync(this.deps.urlFile ?? RUNNER_URL_FILE, 'utf8'));
    } catch {
      return null;
    }
  }

  configured(): boolean {
    return this.url() !== null && this.deps.key() !== null;
  }

  spawn(over: Partial<RunnerSetup> = {}): RemoteChild {
    const setup = runnerLine('setup', { ...this.deps.setup(), ...over });
    const ready = this.takeAhead(setup) ?? this.open(setup);
    if (this.deps.ahead !== false) this.startAhead(setup);
    return ready;
  }

  stop(): void {
    this.ahead?.child.close();
    this.ahead = null;
  }

  private open(setup: string): RemoteChild {
    const url = this.url();
    const key = this.deps.key();
    if (url === null || key === null) throw new ApiError(NO_RUNNER, 503);
    return new RemoteChild(url, key, setup, this.deps.sink);
  }

  private takeAhead(setup: string): RemoteChild | null {
    const ahead = this.ahead;
    this.ahead = null;
    if (ahead === null) return null;
    if (ahead.setup === setup && ahead.child.usable) return ahead.child;
    ahead.child.close();
    return null;
  }

  private startAhead(setup: string): void {
    try {
      const child = this.open(setup);
      child.on('error', (err: Error) => { log.info({ err: errMsg(err) }, 'chat: the runner process started ahead could not start'); });
      child.on('exit', () => {
        if (this.ahead?.child === child) this.ahead = null;
      });
      this.ahead = { child, setup };
    } catch (err) {
      log.info({ err: errMsg(err) }, 'chat: no runner process could be started ahead for the next chat');
    }
  }
}

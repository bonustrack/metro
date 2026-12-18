import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { createReadStream, existsAsync, listTree, readFileSync, readRangeAsync, statSync } from '../agent-user/agent-fs.js';
import { cutHomeFile, receiveNewHomeFile, removeEmptyHomeDirs, removeHome, removeHomeFiles, replaceHomeFile, writeHomeText } from '../agent-user/home-fs.js';
import type { AgentKey } from '../connectors/agent-key.js';
import { agentKeyMissing, MetroApiRefusal, type MetroApi } from '../connectors/metro-api.js';
import { promptTitle } from '@metro-labs/core/transcript';
import { fileReader, knownFiles, readLedger, saveFiles, saveLedger, sessionFiles } from './client.js';
import type { Backfill, Need } from './backfill.js';
import { stageMain, stageSession, type StageDeps, type Staged } from './stage.js';
import { prune, type PruneDeps } from './prune.js';
import { LedgerWatch } from './ledger.js';
import { SessionMirror, type ListedFile, type TopKind } from './mirror.js';
import type { SessionOffsets } from './offsets.js';
import type { MainCut } from './cut-restart.js';
import { cutDue } from './trim.js';

const TREE_DEPTH = 3;
const BUSY_MS = 2_000;
const IDLE_MS = 5_000;
const OFF_MS = 15 * 60_000;
const PRUNE_EVERY_MS = 5 * 60_000;
const UNENROLLED_MS = 5 * 60_000;
const FAILURE_FIRST_MS = 10_000;
const FAILURE_LONGEST_MS = 5 * 60_000;

export interface SessionSavingDeps {
  offsets: SessionOffsets;
  key: () => AgentKey | null;
  api: MetroApi;
  root: () => string;
  ledgerPath: () => string;
  chatOf: (session: string) => string | null;
  liveSessions: () => string[];
}

class NoKey extends Error {}

const sessionsOff = (err: unknown): boolean => err instanceof MetroApiRefusal && err.upstreamStatus === 409 && err.code === 'sessions_off';

const writing = (path: string): boolean => /\.metro-[^/]*$/.test(path);

export async function listProject(root: string): Promise<ListedFile[]> {
  try {
    return (await listTree(root, TREE_DEPTH)).filter((file) => !writing(file.path));
  } catch (err) {
    if ((err as { code?: unknown }).code === 'ENOENT') return [];
    throw err;
  }
}

export async function presentOf(root: string, session: string): Promise<(path: string) => Promise<boolean>> {
  const top = join(root, `${session}.jsonl`);
  try {
    const here = new Set((await listProject(join(root, session))).map((file) => join(root, session, file.path)));
    return async (path) => here.has(path) || (path === top && (await existsAsync(top)));
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'sessions: the session folder could not be listed at once, so each file is checked alone');
    return existsAsync;
  }
}

export function kindOf(session: string, main: string | null, chatOf: (session: string) => string | null): { kind: TopKind; chat: string | null } | null {
  if (session === main) return { kind: 'main', chat: null };
  const chat = chatOf(session);
  return chat === null ? null : { kind: 'chat', chat };
}

export class SessionSaving {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private off = false;
  private readonly ledger: LedgerWatch;
  private readonly mirror: SessionMirror;
  private readonly pruning: PruneDeps;
  private prunedAt = 0;

  constructor(private readonly deps: SessionSavingDeps) {
    this.ledger = new LedgerWatch(deps.ledgerPath);
    this.mirror = new SessionMirror({
      offsets: deps.offsets,
      list: () => listProject(deps.root()),
      read: (path, start, length) => readRangeAsync(join(deps.root(), path), start, length),
      known: (paths) => knownFiles(deps.api, this.key(), paths),
      save: (files) => saveFiles(deps.api, this.key(), files),
      kindOf: (session) => kindOf(session, this.ledger.mainSession(), deps.chatOf),
      titleOf: (head) => promptTitle(head.toString('utf8')),
    });
    this.pruning = {
      offsets: deps.offsets,
      root: deps.root,
      list: () => listProject(deps.root()),
      known: (paths) => knownFiles(deps.api, this.key(), paths),
      read: (path, start, length) => readRangeAsync(join(deps.root(), path), start, length),
      remove: (paths) => {
        removeHomeFiles(paths);
      },
      removeEmptyDirs: (dirs) => {
        removeEmptyHomeDirs(dirs);
      },
      inUse: () => this.inUse(),
      now: () => Date.now(),
    };
  }

  start(): void {
    this.schedule(IDLE_MS);
  }

  inUse(): Set<string> {
    return new Set([this.ledger.mainSession(), ...this.deps.liveSessions()].filter((id): id is string => id !== null));
  }

  mainCut(): MainCut | null {
    const session = this.ledger.mainSession();
    const settled = session === null ? null : this.mirror.settled(`${session}.jsonl`);
    if (session === null || settled === null) return null;
    const chunk = cutDue(settled.file, settled.offset);
    return chunk === 0 ? null : { session, chunk, chunks: chunk - settled.offset };
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private key(): AgentKey {
    const key = this.deps.key();
    if (key === null) throw new NoKey();
    return key;
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => {
      this.pass().then(
        (next) => {
          this.schedule(next);
        },
        (err: unknown) => {
          this.schedule(this.afterFailure(err));
        },
      );
    }, ms);
    this.timer.unref();
  }

  private async pass(): Promise<number> {
    if (this.deps.key() === null) return UNENROLLED_MS;
    await this.ledger.sync((ledger) => saveLedger(this.deps.api, this.key(), ledger));
    const done = await this.deps.offsets.hold(() => this.mirror.tick());
    if (this.off) log.info({}, 'sessions: saving sessions to Metro is switched on for this agent');
    this.off = false;
    this.failures = 0;
    if (done.files > 0 || done.refused > 0) log.info({ files: done.files, chunks: done.chunks, bytes: done.bytes, refused: done.refused }, 'sessions: session files saved to Metro');
    if (done.files > 0) return BUSY_MS;
    await this.deps.offsets.hold(() => this.pruneNow());
    return IDLE_MS;
  }

  private async pruneNow(): Promise<void> {
    if (Date.now() - this.prunedAt < PRUNE_EVERY_MS || this.ledger.mainSession() === null) return;
    this.prunedAt = Date.now();
    const pruned = await prune(this.pruning);
    if (pruned.removed > 0) log.info({ ...pruned }, 'sessions: files Metro holds byte for byte were removed from this server');
  }

  private afterFailure(err: unknown): number {
    if (err instanceof NoKey || agentKeyMissing(err)) return UNENROLLED_MS;
    if (sessionsOff(err)) {
      if (!this.off) log.info({}, 'sessions: saving sessions to Metro is not switched on for this agent yet, asking again in 15 minutes');
      this.off = true;
      return OFF_MS;
    }
    this.failures += 1;
    const wait = Math.min(FAILURE_FIRST_MS * 2 ** (this.failures - 1), FAILURE_LONGEST_MS);
    log.warn({ err: errMsg(err), failures: this.failures, waitMs: wait }, 'sessions: saving sessions to Metro failed, trying again');
    return wait;
  }
}

let shared: SessionSaving | null = null;

export function startSessionSaving(deps: SessionSavingDeps): SessionSaving {
  shared?.stop();
  shared = new SessionSaving(deps);
  shared.start();
  return shared;
}

export const mainCut = (): MainCut | null => shared?.mainCut() ?? null;

export const sessionsInUse = (): string[] => [...(shared?.inUse() ?? [])];

export function stopSessionSaving(): void {
  shared?.stop();
  shared = null;
}

function statOf(path: string): { size: number; mtimeMs: number } | null {
  try {
    const stat = statSync(path);
    return stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : null;
  } catch (err) {
    if ((err as { code?: unknown }).code === 'ENOENT') return null;
    throw err;
  }
}

type StagePlaces = Pick<SessionSavingDeps, 'offsets' | 'key' | 'api' | 'root' | 'ledgerPath'>;

export interface Staging {
  main: () => Promise<Staged>;
  session: (id: string) => Promise<Staged>;
  need: (id: string, need: Need) => Promise<boolean>;
}

export function stagingOf(places: StagePlaces, backfill: Backfill): Staging {
  const fresh = (): StageDeps => stageDeps(places, backfill);
  return {
    main: () => stageMain(fresh()),
    session: (id) => stageSession(fresh(), id),
    need: async (id, need) => {
      if (!backfill.knows(id)) {
        if (!backfill.live(id)) return false;
        await stageSession(fresh(), id);
      }
      return backfill.need(id, need);
    },
  };
}

export function stageDeps(deps: StagePlaces, backfill: Pick<Backfill, 'add'>): StageDeps {
  const key = (): AgentKey => {
    const found = deps.key();
    if (found === null) throw new Error('this box has no agent key yet, so Metro cannot give it a session');
    return found;
  };
  const staging: StageDeps = {
    root: deps.root,
    offsets: deps.offsets,
    ledgerPath: deps.ledgerPath,
    files: (session) => sessionFiles(deps.api, key(), session),
    fetch: fileReader(deps.api, key),
    ledger: () => readLedger(deps.api, key()),
    exists: existsAsync,
    present: (session) => presentOf(deps.root(), session),
    readText: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, source, size) => receiveNewHomeFile(path, source, size),
    writeText: (path, text) => {
      writeHomeText(path, text, 0o600);
    },
    stat: statOf,
    read: readRangeAsync,
    stream: createReadStream,
    cut: (path, from, size) => cutHomeFile(path, from, size),
    replace: (temp, path) => {
      replaceHomeFile(temp, path);
    },
    discard: (temp) => {
      removeHome(temp);
    },
    now: () => Date.now(),
    later: (session, wanted, keep) => {
      backfill.add(session, staging, wanted, keep);
    },
    wait: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
  };
  return staging;
}

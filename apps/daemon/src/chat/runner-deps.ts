import type { RuntimeSetup } from '@metro-labs/core/runner-link';
import type { NoteAsked } from './askers.js';
import type { DeliveryDeps } from './delivery.js';
import type { KeptDeps } from './kept.js';
import type { WorkersChanged } from './live.js';
import type { ChatChild, ChatPids, ChatSignal } from './process.js';
import type { TurnInput } from './queue.js';
import type { RenameChat } from './rename.js';
import type { ChatTagsCall } from './tags.js';
import type { ChatSessionMap } from './sessions.js';
import type { ShareDeps } from './share-line.js';

export interface HistoryAsk {
  chat: string;
  before: string;
  from: string | null;
  patient: boolean;
}

export type ChatHistory = (ask: HistoryAsk) => Promise<Record<string, unknown>>;

export interface ChatRunnerSide {
  spawn: (runtime: RuntimeSetup) => ChatChild;
  takes: (input: TurnInput) => RuntimeSetup | null;
}

export interface ChatPool {
  follow: (input: TurnInput) => void;
  withdrawn: (chat: string, id: string) => string | undefined;
  reported: (turn: string, cut: boolean) => void;
  stop: (chat: string, worker: string | null) => boolean;
  forget: (chat: string) => void;
}

export interface ChatRunnerDeps extends DeliveryDeps, KeptDeps, ShareDeps {
  spawn: () => ChatChild;
  signal: (child: ChatChild, pids: ChatPids | null, signal: ChatSignal) => void;
  runner?: ChatRunnerSide;
  sessions: ChatSessionMap;
  history?: ChatHistory;
  rename?: RenameChat;
  tags?: ChatTagsCall;
  asked?: NoteAsked;
  workers?: WorkersChanged;
  pool?: () => ChatPool;
  liveJobs?: (stream: string) => number;
  unfinished?: string;
  goOnMs?: number;
  removeEphemeral?: (chat: string) => void;
  privateAwayMs?: number;
  graceMs?: number;
  dropMs?: number;
  turnMaxMs?: number;
  liveMaxMs?: number;
  holdRetryMs?: number;
}

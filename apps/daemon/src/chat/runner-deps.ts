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

export interface ChatRunnerSide {
  spawn: (runtime: RuntimeSetup) => ChatChild;
  takes: (input: TurnInput) => RuntimeSetup | null;
}

export interface ChatRunnerDeps extends DeliveryDeps, KeptDeps, ShareDeps {
  spawn: () => ChatChild;
  signal: (child: ChatChild, pids: ChatPids | null, signal: ChatSignal) => void;
  runner?: ChatRunnerSide;
  sessions: ChatSessionMap;
  history?: (chat: string, before: string) => Promise<unknown[]>;
  rename?: RenameChat;
  tags?: ChatTagsCall;
  asked?: NoteAsked;
  workers?: WorkersChanged;
  liveJobs?: (stream: string) => number;
  graceMs?: number;
  turnMaxMs?: number;
  liveMaxMs?: number;
  holdRetryMs?: number;
}

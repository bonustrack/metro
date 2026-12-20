import type { ChatFile } from '@metro-labs/core/chat';
import type { CodexSetup } from '@metro-labs/core/runner-link';
import type { NoteAsked } from './askers.js';
import type { DeliveryDeps } from './delivery.js';
import type { KeptDeps } from './kept.js';
import type { ShareInput } from './files.js';
import type { WorkersChanged } from './live.js';
import type { ChatChild, ChatPids, ChatSignal } from './process.js';
import type { TurnInput } from './queue.js';
import type { RenameChat } from './rename.js';
import type { ChatTagsCall } from './tags.js';
import type { ChatSessionMap } from './sessions.js';

export interface ChatRunnerSide {
  spawn: (codex: CodexSetup) => ChatChild;
  takes: (input: TurnInput) => CodexSetup | null;
}

export interface ChatRunnerDeps extends DeliveryDeps, KeptDeps {
  spawn: () => ChatChild;
  signal: (child: ChatChild, pids: ChatPids | null, signal: ChatSignal) => void;
  runner?: ChatRunnerSide;
  sessions: ChatSessionMap;
  history?: (chat: string, before: string) => Promise<unknown[]>;
  share?: (input: ShareInput) => Promise<ChatFile>;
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

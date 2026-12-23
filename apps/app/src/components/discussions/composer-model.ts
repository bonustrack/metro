import { useEffect, useMemo } from 'react';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ModelSettings } from '@metro-labs/client/api/model';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { useModelRead, type ModelSource } from './ModelName.js';
import { modelFor, noteShownModel, useChatModelChoice, type KeptModel, type ModelChoice } from '../../lib/chat-choice.js';
import { composerPick, keptPick, latestSent, pickProvider, runtimeOf, sentCandidates, sentPick, sentProvider, type ChatRuntime, type ComposerPick, type LatestSent, type SentPick } from '../../lib/chat-last-model.js';
import { restingPick } from '../../lib/model-availability.js';
import { useModelLists } from '../../lib/model-lists.js';

export interface ComposerModel {
  pick: ModelChoice;
  pending: boolean;
  from: ChatRuntime | null;
  to: ChatRuntime | null;
  onModel: (pick: ModelChoice) => void;
}

function useNoted(chat: string, pick: ModelChoice, pending: boolean): void {
  const connection = pick?.connection ?? null;
  const model = pick?.model ?? null;
  useEffect(() => {
    if (!pending) noteShownModel(chat, connection === null || model === null ? null : { connection, model });
  }, [chat, connection, model, pending]);
}

interface Resolved {
  settings: ModelSettings | undefined;
  resolved: SentPick | null;
}

function useResolved(source: ModelSource, latest: LatestSent | null): Resolved {
  const read = useModelRead(source);
  const settings = read.data;
  const wanted = latest === null || settings === undefined ? [] : sentCandidates(latest.model, settings).map((c) => c.id);
  const lists = useModelLists(wanted);
  return { settings, resolved: latest === null ? null : sentPick(latest.model, { settings, failed: read.failed, lists }) };
}

function runtimes({ settings, resolved }: Resolved, latest: LatestSent | null, pick: ComposerPick): Pick<ComposerModel, 'from' | 'to'> {
  if (settings === undefined) return { from: null, to: null };
  const from = latest === null ? null : runtimeOf(sentProvider(latest.model, settings, resolved), settings.runner);
  return { from, to: pick.kind === 'ready' ? runtimeOf(pickProvider(pick.pick, settings), settings.runner) : null };
}

const fallbackOf = (shown: ComposerPick, kept: KeptModel | null): ModelChoice => (shown.kind === 'ready' ? shown.pick : keptPick(kept));

export function useComposerModel(chat: string, source: ModelSource, messages: readonly ChatMessage[], status: ServerStatus | undefined): ComposerModel {
  const [kept, keep] = useChatModelChoice(chat);
  const latest = useMemo(() => latestSent(messages), [messages]);
  const facts = useResolved(source, latest);
  const raw = composerPick(kept, latest, facts.resolved);
  const pick = modelFor(status, fallbackOf(raw, kept));
  const effective = restingPick(facts.settings, pick) ? null : pick;
  const shown: ComposerPick = raw.kind === 'ready' ? { kind: 'ready', pick: effective } : raw;
  useNoted(chat, effective, raw.kind === 'pending');
  const seen = latest?.count ?? 0;
  return { pick, pending: raw.kind === 'pending', ...runtimes(facts, latest, shown), onModel: (next) => { keep({ pick: next, seen }); } };
}

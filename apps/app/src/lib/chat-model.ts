import type { ChatModel } from '@metro-labs/core/chat';
import type { ConnectionRow, ModelSettings, Provider } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import { modelOrder } from '@metro-labs/client/api/model-order';
import { DEFAULT_MODEL } from '@metro-labs/client/api/providers';
import { nameIn } from '../components/AgentModel.js';

export interface MainModel {
  connection: ConnectionRow | undefined;
  model: string;
}

export function mainModelOf(settings: ModelSettings): MainModel | null {
  const lead = modelOrder(settings)[0];
  return lead === undefined ? null : { connection: lead.connection, model: lead.model };
}

export interface ModelRead {
  settings: ModelSettings | undefined;
  failed: boolean;
  options: ModelOption[] | undefined;
  optionsSettled: boolean;
}

export type ChatModelView = { kind: 'pending' } | { kind: 'none' } | { kind: 'shown'; label: string; provider: Provider | null; zdr: boolean };

export function chatModelView(read: ModelRead): ChatModelView {
  if (read.failed) return { kind: 'none' };
  if (read.settings === undefined) return { kind: 'pending' };
  const main = mainModelOf(read.settings);
  if (main === null) return { kind: 'none' };
  if (main.connection === undefined) return { kind: 'shown', label: DEFAULT_MODEL, provider: null, zdr: false };
  return read.optionsSettled ? { kind: 'shown', label: nameIn(read.options, main.model), provider: main.connection.provider, zdr: main.connection.zdr } : { kind: 'pending' };
}

export interface PickRead {
  pick: ChatModel;
  connections: ConnectionRow[] | undefined;
  failed: boolean;
  options: ModelOption[] | undefined;
  optionsSettled: boolean;
}

export type PickedView = ChatModelView | { kind: 'gone' } | { kind: 'resting' };

export function pickedModelView(read: PickRead): PickedView {
  if (read.failed) return read.optionsSettled ? { kind: 'shown', label: nameIn(read.options, read.pick.model), provider: null, zdr: false } : { kind: 'pending' };
  if (read.connections === undefined) return { kind: 'pending' };
  const conn = read.connections.find((c) => c.id === read.pick.connection);
  if (conn === undefined) return { kind: 'gone' };
  if (conn.signedOut) return { kind: 'resting' };
  return read.optionsSettled ? { kind: 'shown', label: nameIn(read.options, read.pick.model), provider: conn.provider, zdr: conn.zdr } : { kind: 'pending' };
}

export const shownModel = (route: ChatModelView, picked: PickedView): ChatModelView => (picked.kind === 'gone' || picked.kind === 'resting' ? route : picked);

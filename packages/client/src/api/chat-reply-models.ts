import { filled, isRecord, kept, positive, strings } from '../read.js';

export interface ReplyModel {
  model: string;
  connection: string | null;
}

type HeldKind = 'limit' | 'sign-in' | 'error';

export interface HeldModel {
  model: string;
  until: number | null;
  kind: HeldKind;
}

export interface ReplyModels {
  message: string;
  used: ReplyModel[];
  limited: string[];
  held: HeldModel[];
}

const REPLIES_MAX = 500;
const HELD_KINDS: readonly HeldKind[] = ['limit', 'sign-in', 'error'];

const toReplyModel = (value: unknown): ReplyModel | null => {
  const model = isRecord(value) ? filled(value.model) : null;
  return isRecord(value) && model !== null ? { model, connection: filled(value.connection) } : null;
};

function toHeldModel(value: unknown): HeldModel | null {
  if (!isRecord(value)) return null;
  const model = filled(value.model);
  const kind = HELD_KINDS.find((one) => one === value.kind);
  return model === null || kind === undefined ? null : { model, until: positive(value.until), kind };
}

function toReplyModelsEntry(value: unknown): ReplyModels | null {
  const message = isRecord(value) ? filled(value.message) : null;
  if (!isRecord(value) || message === null) return null;
  const used = kept(value.used, toReplyModel);
  return used.length === 0 ? null : { message, used, limited: strings(value.limited).filter((model) => model !== ''), held: kept(value.held, toHeldModel) };
}

export const toReplyModels = (value: unknown): ReplyModels[] => kept(Array.isArray(value) ? value.slice(0, REPLIES_MAX) : [], toReplyModelsEntry);

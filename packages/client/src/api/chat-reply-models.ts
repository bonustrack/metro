import { filled, isRecord, kept, strings } from '../read.js';

export interface ReplyModel {
  model: string;
  connection: string | null;
}

export interface ReplyModels {
  message: string;
  used: ReplyModel[];
  limited: string[];
}

const REPLIES_MAX = 500;

const toReplyModel = (value: unknown): ReplyModel | null => {
  const model = isRecord(value) ? filled(value.model) : null;
  return isRecord(value) && model !== null ? { model, connection: filled(value.connection) } : null;
};

function toReplyModelsEntry(value: unknown): ReplyModels | null {
  const message = isRecord(value) ? filled(value.message) : null;
  if (!isRecord(value) || message === null) return null;
  const used = kept(value.used, toReplyModel);
  return used.length === 0 ? null : { message, used, limited: strings(value.limited).filter((model) => model !== '') };
}

export const toReplyModels = (value: unknown): ReplyModels[] => kept(Array.isArray(value) ? value.slice(0, REPLIES_MAX) : [], toReplyModelsEntry);

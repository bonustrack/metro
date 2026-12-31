import type { Line } from './lines.js';
import { errMsg, log } from './log.js';

export interface MetroEvent {
  id: string;
  ts: string;
  station: string;
  line: Line;
  lineName?: string;
  from: Line;
  to: Line;
  text?: string;
  messageId?: string;
  senderVerified?: boolean;
  payload?: unknown;
  event?: { type: 'system'; source: string };
  agent?: string;
}

export { mintId } from './ids.js';

export type BusListener = (event: MetroEvent, busSeq: number) => void;

export interface BufferedEvent {
  busSeq: number;
  event: MetroEvent;
}

export const BUS_BUFFER_MAX = 500;

const listeners = new Set<BusListener>();
const buffer: BufferedEvent[] = [];
let busSeq = 0;

export function publishEvent(event: MetroEvent): void {
  busSeq += 1;
  const seq = busSeq;
  buffer.push({ busSeq: seq, event });
  if (buffer.length > BUS_BUFFER_MAX) buffer.shift();
  for (const fn of [...listeners]) {
    try {
      fn(event, seq);
    } catch (err) {
      log.error({ busSeq: seq, err: errMsg(err) }, 'bus: a listener threw');
    }
  }
}

export function currentBusSeq(): number {
  return busSeq;
}

export function bufferedSince(afterBusSeq: number): BufferedEvent[] {
  return buffer.filter((b) => b.busSeq > afterBusSeq);
}

export function subscribeEvents(fn: BusListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

import type { ChatPlace } from '@metro-labs/client/api/chats';

export const PLACE_PARTS = 1000;
export const atChatEnd = (distance: number): boolean => distance <= 1;
const NEAR_PARTS = 20;

export interface RowPlace {
  key: string;
  part: number;
}

export interface Reach {
  row: RowPlace | null;
  turn: number;
}

export interface FeedPlace {
  reach: Reach;
  marks: ReadonlyMap<string, string>;
  note: (row: RowPlace | null) => void;
}

export interface RowBox {
  key: string;
  top: number;
  height: number;
}

export const nearPlace = (a: ChatPlace | null, b: ChatPlace | null): boolean => (a === null || b === null ? a === b : a.message === b.message && Math.abs(a.part - b.part) <= NEAR_PARTS);

const partOf = (box: RowBox, line: number): number => (box.height <= 0 ? 0 : Math.round(Math.min(1, Math.max(0, (line - box.top) / box.height)) * PLACE_PARTS));

export function rowAtLine(boxes: readonly RowBox[], line: number, marked: (key: string) => boolean): RowPlace | null {
  const box = boxes.find((one) => one.top + one.height > line && marked(one.key));
  return box === undefined ? null : { key: box.key, part: partOf(box, line) };
}

export const lineIn = (box: Pick<RowBox, 'top' | 'height'>, part: number): number => box.top + (box.height * part) / PLACE_PARTS;

export const rowId = (key: string): string => `chat-row:${key}`;

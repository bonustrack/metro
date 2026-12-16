import { PLACE_PARTS, rowAtLine, type FeedPlace, type RowPlace } from './chat-place.js';

const RESTORE_MS = 1500;
const STEP_MS = 100;
const NEAR_END = 200;

export interface FeedList {
  scrollToOffset: (to: { offset: number; animated: boolean }) => void;
  scrollToIndex: (to: { index: number; viewPosition: number; animated: boolean }) => void;
}

export interface CellFrame {
  y: number;
  height: number;
}

interface Missed {
  index: number;
  averageItemLength: number;
}

export class FeedPlacer {
  list: FeedList | null = null;
  keys: readonly string[] = [];
  place: FeedPlace | null = null;
  private readonly frames = new Map<string, CellFrame>();
  private viewport = 0;
  private offset = 0;
  private aim: RowPlace | null = null;
  private until = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly now: () => number = Date.now) {}

  frame(key: string, frame: CellFrame | null): void {
    if (frame === null) this.frames.delete(key);
    else this.frames.set(key, frame);
  }

  sized(height: number): void {
    this.viewport = height;
  }

  reach(row: RowPlace | null): void {
    this.stop();
    if (row === null) return;
    this.aim = row;
    this.until = this.now() + RESTORE_MS;
    this.step();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.aim = null;
  }

  missed(info: Missed): void {
    this.list?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
  }

  rested(offset: number): void {
    this.offset = offset;
    if (this.aim !== null || this.place === null) return;
    if (offset <= NEAR_END) {
      this.place.note(null);
      return;
    }
    const { marks } = this.place;
    const boxes = [...this.frames].map(([key, frame]) => ({ key, top: -(frame.y + frame.height), height: frame.height })).sort((a, b) => a.top - b.top);
    const row = rowAtLine(boxes, -(this.offset + this.viewport), (key) => marks.has(key));
    if (row !== null) this.place.note(row);
  }

  private step = (): void => {
    const aim = this.aim;
    if (aim === null) return;
    if (this.now() > this.until) {
      this.aim = null;
      return;
    }
    this.timer = setTimeout(this.step, STEP_MS);
    const index = this.keys.indexOf(aim.key);
    if (this.list === null || this.viewport <= 0 || index === -1) return;
    const frame = this.frames.get(aim.key);
    if (frame === undefined) this.list.scrollToIndex({ index, viewPosition: 1, animated: false });
    else this.list.scrollToOffset({ offset: Math.max(0, frame.y + frame.height * (1 - aim.part / PLACE_PARTS) - this.viewport), animated: false });
  };
}

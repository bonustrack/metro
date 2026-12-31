import { PHONE_IMAGE_MAX } from '@metro-labs/core/phone-browser';
import type { PageBox, PageShot, PageView } from './page/calls.js';
import { StepError } from './turn.js';

export interface CaptureAsk {
  region: PageBox;
  masks: PageBox[];
  marks: (PageBox & { ref: string })[];
  maxEdge: number;
  drawn: boolean;
}

export interface Capture {
  image: string;
  width: number;
  height: number;
  blank: boolean;
}

export interface Shot {
  id: string;
  tab: string;
  page: PageShot;
  region: PageBox;
  width: number;
  height: number;
}

const KEPT = 20;
export const EDGE_MAX = 1200;
const MASK_PAD = 4;
export const WHOLE: PageBox = { x: 0, y: 0, width: 1, height: 1 };

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

export function shareOf({ x, y, width, height }: PageBox, view: PageView, pad = 0): PageBox {
  const [left, top] = [clamp((x - pad) / view.width), clamp((y - pad) / view.height)];
  return { x: left, y: top, width: clamp((x + width + pad) / view.width) - left, height: clamp((y + height + pad) / view.height) - top };
}

export const maskOf = (box: PageBox, view: PageView): PageBox => shareOf(box, view, MASK_PAD);

export const sameBoxes = (a: PageBox[], b: PageBox[]): boolean =>
  a.length === b.length && a.every((one, i) => { const two = b[i]; return two !== undefined && Math.abs(one.x - two.x) + Math.abs(one.y - two.y) + Math.abs(one.width - two.width) + Math.abs(one.height - two.height) < 2; });

export function checked({ image, width, height, blank }: Capture, content: boolean): Capture {
  if (blank && content) throw new StepError('The phone returned an empty picture of a page that has content. Use snapshot, or ask the person to tap the phone browser’s bar so the page is in full view, then try again.');
  if (image.length > Math.ceil(PHONE_IMAGE_MAX / 3) * 4 || width < 1 || height < 1) throw new StepError('The picture is too large to send. Zoom into a part of the page.');
  return { image, width, height, blank };
}

export class Shots {
  private readonly shots = new Map<string, Shot>();
  private last = 0;

  add(shot: Omit<Shot, 'id'>): Shot {
    const id = `s${String(++this.last)}`;
    this.shots.set(id, { ...shot, id });
    for (const old of [...this.shots.keys()].slice(0, -KEPT)) this.shots.delete(old);
    return { ...shot, id };
  }

  clear(): void {
    this.shots.clear();
  }

  get(id: string, tab: string): Shot {
    const shot = this.shots.get(id);
    if (shot === undefined) throw new StepError(`There is no screenshot ${id}, or it is too old. Take a new one.`);
    if (shot.tab !== tab) throw new StepError(`Screenshot ${id} is of tab ${shot.tab}. Switch to that tab, or take a new one.`);
    return shot;
  }
}

function within(shot: Shot, x: number, y: number): void {
  if (x > shot.width || y > shot.height) throw new StepError(`That point is outside screenshot ${shot.id}, which is ${String(shot.width)} by ${String(shot.height)} pixels.`);
}

export function pointIn(shot: Shot, x: number, y: number): { x: number; y: number } {
  within(shot, x, y);
  const { view } = shot.page;
  return {
    x: view.left + (shot.region.x + (x / shot.width) * shot.region.width) * view.width,
    y: view.top + (shot.region.y + (y / shot.height) * shot.region.height) * view.height,
  };
}

export function regionIn(shot: Shot, { x, y, width, height }: PageBox): PageBox {
  within(shot, x + width, y + height);
  if (width < 8 || height < 8) throw new StepError('Zoom into an area of at least 8 by 8 pixels.');
  const { region } = shot;
  return { x: region.x + (x / shot.width) * region.width, y: region.y + (y / shot.height) * region.height, width: (width / shot.width) * region.width, height: (height / shot.height) * region.height };
}

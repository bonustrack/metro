import { isRecord } from '@metro-labs/core/is-record';
import type { Pipe } from './pipe.js';

export interface Point {
  x: number;
  y: number;
}

const twoFrames = (): Promise<void> => new Promise((done) => {
  setTimeout(done, 250);
  requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); });
});

function pagePoint(natural: Point, centre: Point): Point | undefined {
  const html = document.documentElement;
  const root = document.scrollingElement ?? html;
  const view = getComputedStyle(html).overflowY === 'visible' ? document.body : html;
  const takesWheel = (el: Element): boolean => {
    const { overflowY, overscrollBehaviorY, touchAction } = getComputedStyle(el);
    if (el.matches('iframe, frame, object, embed, input[type=number]') || touchAction === 'none') return true;
    return /auto|scroll/.test(overflowY) && (el.scrollHeight > el.clientHeight || overscrollBehaviorY !== 'auto');
  };
  const above = (el: Element): Element | null => {
    const parent = el.assignedSlot ?? el.parentNode;
    if (parent instanceof ShadowRoot) return parent.host;
    return parent instanceof Element ? parent : null;
  };
  const top = (tree: Document | ShadowRoot, { x, y }: Point): Element | null => {
    const el = tree.elementFromPoint(x, y);
    return el?.shadowRoot && el !== (tree as ShadowRoot).host ? top(el.shadowRoot, { x, y }) ?? el : el;
  };
  const scrolledAt = (at: Point): Element => {
    let el = top(document, at);
    while (el && el !== html && el !== view && !takesWheel(el)) el = above(el);
    return !el || el === html || el === view ? root : el;
  };
  const grid: Point[] = [];
  for (let x = 20; x < innerWidth; x += 40) for (let y = 20; y < innerHeight; y += 40) grid.push({ x, y });
  const mainArea = (): Element => {
    const areas = new Map<Element, number>();
    for (const at of grid) {
      const el = scrolledAt(at);
      if (el !== root) areas.set(el, (areas.get(el) ?? 0) + 1);
    }
    return [...areas].sort(([, a], [, b]) => b - a)[0]?.[0] ?? root;
  };
  const rootScrolls = root.scrollHeight > root.clientHeight && !/hidden|clip/.test(getComputedStyle(view).overflowY);
  const main = rootScrolls ? root : mainArea();
  const far = ({ x, y }: Point): number => Math.hypot(x - natural.x, y - natural.y);
  return [natural, centre, ...grid.sort((a, b) => far(a) - far(b))].find((at) => scrolledAt(at) === main);
}

async function inPage(send: Pipe['send'], expression: string): Promise<unknown> {
  try {
    const { frameTree } = await send('Page.getFrameTree');
    const frameId = isRecord(frameTree) && isRecord(frameTree.frame) ? frameTree.frame.id : undefined;
    const { executionContextId: contextId } = await send('Page.createIsolatedWorld', { frameId, worldName: 'metro' });
    const { result } = await send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true });
    return isRecord(result) ? result.value : null;
  } catch {
    return null;
  }
}

export const nextFrames = (send: Pipe['send']): Promise<unknown> => inPage(send, `(${String(twoFrames)})()`);

export async function wheelPoint(send: Pipe['send'], natural: Point, centre: Point): Promise<Point> {
  const at = await inPage(send, `(${String(pagePoint)})(${JSON.stringify(natural)}, ${JSON.stringify(centre)})`);
  return isRecord(at) && typeof at.x === 'number' && typeof at.y === 'number' ? { x: at.x, y: at.y } : natural;
}

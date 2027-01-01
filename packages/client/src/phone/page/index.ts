import { clean, isSecret, plain, secretFrame, textOf } from './dom.js';
import { enterSpot, key, scroll, set, type } from './edit.js';
import { find } from './find.js';
import { tellFocus } from './focus.js';
import { outlineOf, windowed } from './outline.js';
import { acting, changed, page, pause, settle } from './settle.js';
import { elementOf, named, newState, PageError, type PageState } from './state.js';
import { click, drag, reveal, target, targetAt, type Spot } from './tap.js';
import type { PageBox, PageCalls, PageMeasure, PagePlace, PageRequest, PageShot, PageSpot, PageView } from './calls.js';

const READ_MAX = 20_000;
const MARKS_MAX = 60;

type Calls = { [K in keyof PageCalls]: (state: PageState, args: PageCalls[K]['args']) => PageCalls[K]['result'] | Promise<PageCalls[K]['result']> };

const view = (): PageView => {
  const vv = window.visualViewport;
  return vv === null ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height };
};

const spot = ({ x, y, ...rest }: Spot): PageSpot => {
  const { left, top, width, height } = view();
  return { ...rest, x, y, atX: (x - left) / width, atY: (y - top) / height };
};

const boxIn = (el: Element): PageBox => {
  const [{ left, top, width, height }, seen] = [el.getBoundingClientRect(), view()];
  return { x: left - seen.left, y: top - seen.top, width, height };
};

const middle = (el: Element): PagePlace => {
  const [{ x, y, width, height }, seen] = [boxIn(el), view()];
  return { atX: (x + width / 2) / seen.width, atY: (y + height / 2) / seen.height };
};

const visible = (el: Element): boolean => {
  const [{ x, y, width, height }, seen] = [boxIn(el), view()];
  return width > 3 && height > 3 && x + width > 0 && y + height > 0 && x < seen.width && y < seen.height;
};

function every(root: Document | ShadowRoot, selector: string): Element[] {
  return [...root.querySelectorAll('*')].flatMap((el) => [...(el.matches(selector) ? [el] : []), ...(el.shadowRoot === null ? [] : every(el.shadowRoot, selector))]);
}

function measure(state: PageState, marks: boolean): PageMeasure {
  const secrets = every(document, 'input,textarea,select,iframe,[contenteditable]').filter((el) => (isSecret(el) || secretFrame(el)) && visible(el)).map(boxIn);
  const tokens = marks ? outlineOf(state, 'interactive').lines.flatMap((line) => line.tokens).filter(({ el }) => visible(el)).slice(0, MARKS_MAX) : [];
  const content = visible(document.body) && (textOf(document.body, 40).trim() !== '' || document.querySelector('img,canvas,video,svg,iframe') !== null);
  const drawn = every(document, 'canvas,video').some(visible);
  return { doc: state.doc, time: performance.now(), view: view(), secrets, content, drawn, marks: tokens.map(({ el, text }) => ({ ref: /e\d+/.exec(text)?.[0] ?? '', text: text.slice(0, 120), ...boxIn(el) })) };
}

function still(state: PageState, { doc, view: old, time }: PageShot): void {
  const now = view();
  if (doc !== state.doc) throw new PageError('Another page is open since that screenshot. Take a new one.');
  if (Math.abs(now.width - old.width) + Math.abs(now.height - old.height) + Math.abs(now.left - old.left) + Math.abs(now.top - old.top) > 2) throw new PageError('The page was zoomed or resized since that screenshot. Take a new one.');
  if ((state.scrolled.get(document) ?? 0) > time) throw new PageError('The page scrolled since that screenshot. Take a new one.');
}

function mainText(state: PageState): string {
  const parts = [...document.querySelectorAll('main,article,[role=main]')].map((el) => ({ el, size: textOf(el, 50_000).length })).sort((a, b) => b.size - a.size);
  const best = parts[0];
  return windowed(outlineOf(state, 'read', best !== undefined && best.size > 200 ? best.el : document.body), READ_MAX);
}

async function waitFor(text: string, ms: number): Promise<boolean> {
  const wanted = plain(clean(text, 400));
  const until = performance.now() + ms;
  while (!plain(clean(textOf(document.body, 400_000), 400_000)).includes(wanted)) {
    if (performance.now() > until) return false;
    await pause(150);
  }
  return true;
}

const CALLS: Calls = {
  page: (state) => page(state),
  part: (state, { ref, interactive }) => windowed(outlineOf(state, interactive ? 'interactive' : 'all', ref === undefined ? document.body : elementOf(state, ref)), 10_000),
  read: (state) => mainText(state),
  find: (state, { text }) => find(state, text),
  measure: (state, { marks }) => measure(state, marks),
  target: async (state, { ref }) => { const found = await target(state, ref); acting(state); return spot(found); },
  targetAt: (state, { x, y, shot }) => { still(state, shot); acting(state); return spot(targetAt(state, x, y, shot.time)); },
  place: async (state, { ref }) => { const el = elementOf(state, ref); await reveal(el); return middle(el); },
  still: (state, { shot }) => { still(state, shot); return ''; },
  enter: (state) => spot(enterSpot(state)),
  click: async (state, { x, y, hold }) => { await click(state, x, y, hold); return ''; },
  drag: async (_state, { x, y, toX, toY }) => { await drag(x, y, toX, toY); return ''; },
  landed: async (state) => { for (let i = 0; i < 6 && state.trusted < state.actedAt; i += 1) await pause(50); tellFocus(state); return state.trusted >= state.actedAt; },
  type: (state, { ref, text, clear }) => { acting(state); return type(state, ref, text, clear); },
  set: (state, { ref, value }) => { acting(state); return set(state, ref, value); },
  key: (state, { key: name }) => { acting(state); return key(state, name); },
  scroll: (state, { direction, pixels }) => { acting(state); return scroll(direction, pixels); },
  reveal: async (state, { ref }) => { acting(state); const el = elementOf(state, ref); await reveal(el); return `Scrolled to ${named(state, el)}.`; },
  mark: (state) => { acting(state); return ''; },
  settle: async (state, { idle }) => { await settle(state, idle); return ''; },
  changes: (state) => changed(state),
  wait: (_state, { text, ms }) => waitFor(text, ms),
};

function send(data: Record<string, unknown>): void {
  const bridge: unknown = Reflect.get(window, 'ReactNativeWebView');
  if (typeof bridge === 'object' && bridge !== null && 'postMessage' in bridge && typeof bridge.postMessage === 'function') Reflect.apply(bridge.postMessage, bridge, [JSON.stringify(data)]);
}

const isState = (value: unknown): value is PageState => typeof value === 'object' && value !== null && 'byRef' in value;

function stateFor(nonce: string): PageState {
  const found: unknown = Reflect.get(window, `_${nonce}`);
  if (isState(found)) return found;
  const state = newState((kind, text) => { send({ nonce, note: { kind, text } }); });
  Object.defineProperty(window, `_${nonce}`, { value: state });
  return state;
}

const call = async <K extends keyof PageCalls>(state: PageState, method: K, args: PageCalls[K]['args']): Promise<unknown> => {
  while (document.readyState === 'loading' && document.querySelector('body') === null) await pause(20);
  return CALLS[method](state, args);
};

declare const phoneRequest: PageRequest;

async function answer({ nonce, id, method, args, next, host }: PageRequest): Promise<void> {
  const about = (state?: PageState): Record<string, unknown> => ({ nonce, id, title: document.title.slice(0, 200), url: location.href.slice(0, 4096), doc: state?.doc, next: state?.next });
  if (location.hostname !== host) { send({ ...about(), ok: false, moved: true }); return; }
  const state = stateFor(nonce);
  state.next = Math.max(state.next, next);
  try {
    const result = await call(state, method, args);
    send({ ...about(state), ok: true, result });
  } catch (err) {
    send({ ...about(state), ok: false, error: err instanceof PageError ? err.message : `The page script failed: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown error'}` });
  }
}

answer(phoneRequest).catch(() => undefined);

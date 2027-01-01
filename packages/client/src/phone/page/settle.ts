import { clean, deepest, shown, up } from './dom.js';
import { changes, highest, lowest, outlineOf, windowed, type Line } from './outline.js';
import type { PageState } from './state.js';

const FULL_MAX = 10_000;
const NEXT_MAX = 5_000;
const DIFF_MAX = 4_000;
const CLICK_MAX = 500;
const LOADERS = '[aria-busy=true],[role=progressbar],[class*=spinner i],[class*=skeleton i],[class*=loader i],[class*=loading i]';

export const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

const loaders = (): number => [...document.querySelectorAll(LOADERS)].slice(0, 200).filter((el) => {
  const { width, height, bottom, top } = el.getBoundingClientRect();
  return width > 0 && height > 0 && bottom > 0 && top < innerHeight && shown(el);
}).length;

export function acting(state: PageState): void {
  state.actedAt = performance.now();
  state.busy = loaders();
}

const clicking = ({ pressed, lifted, actedAt }: PageState): boolean => pressed > actedAt && (lifted === 0 || performance.now() - lifted < CLICK_MAX);

const waits = (state: PageState): number => {
  if (state.leaving > state.actedAt || document.readyState === 'loading') return 8000;
  if (document.readyState !== 'complete') return 4000;
  if (loaders() > state.busy) return 5000;
  return clicking(state) ? 4000 : 0;
};

export async function settle(state: PageState, idle: number): Promise<void> {
  const from = performance.now();
  for (;;) {
    await pause(50);
    const now = performance.now();
    const busy = waits(state);
    const changed = state.changedAt > state.actedAt;
    const since = Math.max(from, state.trusted);
    if (now - since > (busy || 2500)) return;
    if (busy === 0 && (changed ? now - Math.max(state.changedAt, state.trusted) > 250 : now - since >= idle)) return;
  }
}

function modal(): Element | null {
  return [...document.querySelectorAll('dialog:modal,[aria-modal=true]')].reverse().find((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return shown(el) && up(deepest(left + width / 2, top + height / 2), (one) => one === el) !== null;
  }) ?? null;
}

export function page(state: PageState, max = FULL_MAX): string {
  const root = modal();
  const outline = outlineOf(state, 'all', root ?? document.body);
  state.seen.set(root ?? document.body, outline.lines.map(({ text }) => text));
  state.root = root;
  state.path = location.pathname;
  state.lookedAt = performance.now();
  state.shown = windowed(outline, max);
  return `${root === null ? '' : 'A dialog is open. Only the dialog is shown here:\n'}${state.shown}`;
}

const cut = (state: PageState): boolean => state.shown.includes('\n(Truncated: ');

function moved(state: PageState, lines: Line[]): string | null {
  if (state.scrolledAt <= state.lookedAt) return '';
  if (cut(state) && !state.shown.includes(lowest(lines)?.text ?? '')) return null;
  return `The view now starts at: ${clean(highest(lines)?.text ?? 'the end', 100)}\n`;
}

export function changed(state: PageState): string {
  const [root, before] = [modal(), state.root];
  const part = root ?? document.body;
  const old = state.seen.get(part);
  if (old === undefined || state.path !== location.pathname) return page(state, NEXT_MAX);
  const { lines } = outlineOf(state, 'all', part);
  const now = lines.map(({ text }) => text);
  const [start, diff] = [moved(state, lines), changes(old, now, DIFF_MAX)];
  if (start === null || diff === null) return page(state, NEXT_MAX);
  state.seen.set(part, now);
  state.root = root;
  state.lookedAt = performance.now();
  return `${start}${before === null || before === root ? '' : 'The dialog closed. '}${diff === '' ? 'Nothing on the page changed.' : `Changed on the page (~ updated, + new, - gone):\n${diff}`}`;
}

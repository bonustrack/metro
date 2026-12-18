import { hideRailTip, showRailTip } from '../../lib/rail-tip-store.js';

const GAP = 10;

interface TipHandlers {
  onHoverIn: (event: { currentTarget: unknown }) => void;
  onHoverOut: () => void;
}

const isElement = (node: unknown): node is HTMLElement => typeof HTMLElement !== 'undefined' && node instanceof HTMLElement;

export function topTip(label: string, shortcut?: string): TipHandlers {
  return {
    onHoverIn: (event) => {
      if (!isElement(event.currentTarget)) return;
      const rect = event.currentTarget.getBoundingClientRect();
      showRailTip({ label, ...(shortcut === undefined ? {} : { shortcut }), x: rect.left + rect.width / 2, y: rect.top - GAP });
    },
    onHoverOut: hideRailTip,
  };
}

export function underTip(label: string): TipHandlers {
  return {
    onHoverIn: (event) => {
      if (!isElement(event.currentTarget)) return;
      const rect = event.currentTarget.getBoundingClientRect();
      showRailTip({ label, x: rect.left + rect.width / 2, y: rect.bottom + GAP, below: true });
    },
    onHoverOut: hideRailTip,
  };
}

export function sideTip(label: string): TipHandlers {
  return {
    onHoverIn: (event) => {
      if (!isElement(event.currentTarget)) return;
      const rect = event.currentTarget.getBoundingClientRect();
      showRailTip({ label, x: rect.right + GAP, y: rect.top + rect.height / 2, beside: true });
    },
    onHoverOut: hideRailTip,
  };
}

export { hideRailTip };

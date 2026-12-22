import { type ReactNode, useLayoutEffect } from 'react';

export type BarNode = HTMLElement;

export function BarSlot({ onSlot }: { grow?: boolean; fill?: boolean; onSlot: (node: BarNode | null) => void }): ReactNode {
  useLayoutEffect(() => {
    onSlot(null);
  }, [onSlot]);
  return null;
}

export function BarPortal({ content }: { content: ReactNode; node: BarNode }): ReactNode {
  return content;
}

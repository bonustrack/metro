import { type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type BarNode = HTMLElement;

const SLOT = { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 } as const;
const GROWING_SLOT = { ...SLOT, flexGrow: 1, flexShrink: 1 } as const;

export function BarSlot({ grow = false, onSlot }: { grow?: boolean; onSlot: (node: BarNode | null) => void }): ReactNode {
  return <div ref={onSlot} style={grow ? GROWING_SLOT : SLOT} />;
}

export function BarPortal({ content, node }: { content: ReactNode; node: BarNode }): ReactNode {
  return createPortal(content, node);
}

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { side } from '../ui/edges.js';
import { CHAT_BAR_PAD, CHAT_TOP_BAR, PANE_GUTTER } from '../ui/sizes.js';
import { WEB, webOnly } from '../../lib/style.js';
import { BarPortal, BarSlot, type BarNode } from './BarSlot.js';
import { ClosedPaneToggle } from './PaneToggle.js';

export interface BarSlots {
  title: BarNode | null;
  action: BarNode | null;
}

const BarContext = createContext<BarSlots | null>(null);
const InBarContext = createContext(false);

const STICKY = webOnly({ position: 'sticky', top: 0, zIndex: 3 });

export const useBar = (): BarSlots | null => useContext(BarContext);

export const useInBar = (): boolean => useContext(InBarContext);

function Bar({ onTitle, onAction }: { onTitle: (node: BarNode | null) => void; onAction: (node: BarNode | null) => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={10} minHeight={CHAT_TOP_BAR} padding={{ x: PANE_GUTTER, y: CHAT_BAR_PAD }} background={palette.bg} border={{ bottom: side(palette.border) }} style={STICKY}>
      <ClosedPaneToggle />
      <BarSlot grow onSlot={onTitle} />
      <BarSlot onSlot={onAction} />
    </Row>
  );
}

export function TopBarFrame({ hidden = false, children }: { hidden?: boolean; children: ReactNode }): ReactNode {
  const [title, setTitle] = useState<BarNode | null>(null);
  const [action, setAction] = useState<BarNode | null>(null);
  const slots = useMemo(() => ({ title, action }), [title, action]);
  return (
    <BarContext.Provider value={WEB && !hidden ? slots : null}>
      {hidden ? null : <Bar onTitle={setTitle} onAction={setAction} />}
      {children}
    </BarContext.Provider>
  );
}

function Slot({ content, node }: { content: ReactNode; node: BarNode | null }): ReactNode {
  if (content === undefined || content === null || node === null) return null;
  return <BarPortal content={<InBarContext.Provider value>{content}</InBarContext.Provider>} node={node} />;
}

export function InBar({ title, action }: { title?: ReactNode; action?: ReactNode }): ReactNode {
  const bar = useBar();
  if (bar === null) return null;
  return (
    <>
      <Slot content={title} node={bar.title} />
      <Slot content={action} node={bar.action} />
    </>
  );
}

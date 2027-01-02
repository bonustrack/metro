import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { side } from '../ui/edges.js';
import { CHAT_BAR_PAD, CHAT_TOP_BAR, PANE_GUTTER } from '../ui/sizes.js';
import { belowBanner, webOnly } from '../../lib/style.js';
import { BarPortal, BarSlot, type BarNode } from './BarSlot.js';

export interface BarSlots {
  title: BarNode | null;
  action: BarNode | null;
  onBack: ((href: string | null) => void) | undefined;
}

const BarContext = createContext<BarSlots | null>(null);
const InBarContext = createContext(false);

const STICKY = webOnly({ position: 'sticky', top: belowBanner(), zIndex: 3 });

export const useBar = (): BarSlots | null => useContext(BarContext);

export const useInBar = (): boolean => useContext(InBarContext);

export function useBarBack(href: string | undefined): void {
  const onBack = useBar()?.onBack;
  useLayoutEffect(() => {
    if (onBack === undefined || href === undefined) return undefined;
    onBack(href);
    return () => { onBack(null); };
  }, [onBack, href]);
}

function Bar({ back, onTitle, onAction }: { back: ReactNode; onTitle: (node: BarNode | null) => void; onAction: (node: BarNode | null) => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={10} minHeight={CHAT_TOP_BAR} padding={{ x: PANE_GUTTER, y: CHAT_BAR_PAD }} background={palette.bg} border={{ bottom: side(palette.border) }} style={STICKY}>
      {back}
      <BarSlot grow onSlot={onTitle} />
      <BarSlot onSlot={onAction} />
    </Row>
  );
}

export function TopBarFrame({ hidden = false, back, onBack, children }: { hidden?: boolean; back?: ReactNode; onBack?: ((href: string | null) => void) | undefined; children: ReactNode }): ReactNode {
  const [title, setTitle] = useState<BarNode | null>(null);
  const [action, setAction] = useState<BarNode | null>(null);
  const slots = useMemo(() => ({ title, action, onBack }), [title, action, onBack]);
  return (
    <BarContext.Provider value={hidden ? null : slots}>
      {hidden ? null : <Bar back={back} onTitle={setTitle} onAction={setAction} />}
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

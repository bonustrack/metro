import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { BarSlot, type BarNode } from './BarSlot.js';
import { side } from '../ui/edges.js';
import { webOnly } from '../../lib/style.js';

const STICKY = webOnly({ position: 'sticky', top: 0, height: '100dvh', zIndex: 4 });
const WIDTH = 340;

interface Pane {
  node: BarNode | null;
  open: boolean;
  show: (open: boolean) => void;
}

const ModelContext = createContext<Pane | null>(null);

export const useModelPane = (): Pane | null => useContext(ModelContext);

export function ModelPaneFrame({ children }: { children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const [node, setNode] = useState<BarNode | null>(null);
  const [open, show] = useState(false);
  const pane = useMemo(() => ({ node, open, show }), [node, open]);
  return (
    <ModelContext.Provider value={pane}>
      {children}
      <Column width={open ? WIDTH : 0} border={open ? { left: side(palette.border) } : undefined} background={palette.bg} style={STICKY}>
        <BarSlot onSlot={setNode} fill />
      </Column>
    </ModelContext.Provider>
  );
}

import { type ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Column } from '@stage-labs/kit/react-native/column';
import { CHAT_WIDTH, PANE_GUTTER } from '../ui/sizes.js';
import { JumpToLatest } from './JumpToLatest.js';
import { useKeyboardShown } from '../../lib/keyboard-shown.js';
import { CENTER_SELF, webOnly } from '../../lib/style.js';

const DOCKED = webOnly({ position: 'sticky', bottom: 0, zIndex: 3 });

export function useBottomRoom(): number {
  const insets = useSafeAreaInsets();
  return useKeyboardShown() ? 0 : insets.bottom;
}

export function DockFrame({ children }: { children: ReactNode }): ReactNode {
  return <Frame docked flush={false}>{children}</Frame>;
}

export function Frame({ docked, flush, above, children }: { docked: boolean; flush: boolean; above?: ReactNode; children: ReactNode }): ReactNode {
  const room = useBottomRoom();
  if (!docked) return children;
  if (flush)
    return (
      <Column style={DOCKED}>
        <JumpToLatest />
        <Column padding={{ x: PANE_GUTTER }}>{above}</Column>
        {children}
      </Column>
    );
  return (
    <Column style={DOCKED}>
      <Column width="100%" maxWidth={CHAT_WIDTH + 2 * PANE_GUTTER} padding={{ x: PANE_GUTTER, bottom: PANE_GUTTER + room }} style={CENTER_SELF}>
        <JumpToLatest />
        {above}
        {children}
      </Column>
    </Column>
  );
}

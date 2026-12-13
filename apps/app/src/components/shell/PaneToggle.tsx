import { type ReactNode } from 'react';
import { RoundButton } from '../ui/RoundButton.js';
import { useIsNarrow } from '../../lib/media.js';
import { toggleListPane, useListPaneOpen } from '../../lib/list-pane-open.js';

export function PaneToggle(): ReactNode {
  const open = useListPaneOpen();
  if (useIsNarrow()) return null;
  return <RoundButton ghost label={open ? 'Close sidebar' : 'Open sidebar'} icon="sidebarLeft" onPress={toggleListPane} />;
}

export function ClosedPaneToggle(): ReactNode {
  return useListPaneOpen() ? null : <PaneToggle />;
}

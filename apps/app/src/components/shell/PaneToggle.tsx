import { type ReactNode } from 'react';
import { RoundButton } from '../ui/RoundButton.js';
import { underTip } from './RailTip.js';
import { useIsNarrow } from '../../lib/media.js';
import { toggleListPane, useListPaneOpen } from '../../lib/list-pane-open.js';

export function PaneToggle(): ReactNode {
  const open = useListPaneOpen();
  if (useIsNarrow()) return null;
  const label = open ? 'Close sidebar' : 'Open sidebar';
  return <RoundButton ghost label={label} icon="sidebarLeft" tip={underTip(label)} onPress={toggleListPane} />;
}

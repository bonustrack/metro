import { type ReactNode } from 'react';
import { View } from 'react-native';
import { RoundButton } from '../ui/RoundButton.js';
import { CHAT_BAR_PAD, ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { webOnly } from '../../lib/style.js';
import { useIsNarrow } from '../../lib/media.js';
import { toggleListPane, useListPaneOpen } from '../../lib/list-pane-open.js';

const TOGGLE_LEFT = 4;

export const TOGGLE_ROOM = TOGGLE_LEFT + ROUND_BUTTON_SIZE + 10;

const FLOAT = webOnly({ position: 'fixed', top: CHAT_BAR_PAD, left: TOGGLE_LEFT, zIndex: 4 });

export function useToggleRoom(): boolean {
  const open = useListPaneOpen();
  return !useIsNarrow() && !open;
}

export function FloatingToggle(): ReactNode {
  return (
    <View style={FLOAT}>
      <PaneToggle />
    </View>
  );
}

export function PaneToggle(): ReactNode {
  const open = useListPaneOpen();
  if (useIsNarrow()) return null;
  return <RoundButton ghost label={open ? 'Close sidebar' : 'Open sidebar'} icon="sidebarLeft" onPress={toggleListPane} />;
}

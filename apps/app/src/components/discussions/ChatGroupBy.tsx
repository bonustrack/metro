import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { DROPDOWN_MENU, DropdownMenuItem } from '@stage-labs/kit/react-native/menu';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatGroupBy } from '@metro-labs/core/chat-tags';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { TAG_ICONS } from './ChatTags.js';
import { GROUP_BY_CHOICES, GROUP_BY_LABELS } from '../../lib/chat-groups.js';
import { changeChatView, useChatViewQuery } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';

const MENU_WIDTH = 200;

const styles = StyleSheet.create({
  button: { alignSelf: 'stretch', justifyContent: 'center', paddingRight: PANE_GUTTER },
  shown: { paddingLeft: 8 },
  hidden: { display: 'none' },
  menu: { minWidth: MENU_WIDTH },
  caps: { letterSpacing: 1, textTransform: 'uppercase' },
});

function GroupByMenu({ groupBy, onPick }: { groupBy: ChatGroupBy; onPick: (next: ChatGroupBy) => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <View accessibilityRole="menu" accessibilityLabel="Group by" style={styles.menu}>
      <Column padding={{ x: DROPDOWN_MENU.itemPadX, top: DROPDOWN_MENU.itemPadY + 2, bottom: 2 }}>
        <Text size="2xs" color="secondary" style={styles.caps}>Group by</Text>
      </Column>
      {GROUP_BY_CHOICES.map((kind) => (
        <DropdownMenuItem key={kind} label={GROUP_BY_LABELS[kind]} icon={<Icon name={TAG_ICONS[kind]} size={DROPDOWN_MENU.icon} color={palette.link} />} selected={groupBy === kind} onPress={() => { onPick(kind); }} />
      ))}
      <DropdownMenuItem label="No grouping" selected={groupBy === null} onPress={() => { onPick(null); }} />
    </View>
  );
}

export function GroupByButton({ shown, onClose }: { shown: boolean; onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  const client = useQueryClient();
  const groupBy = useChatViewQuery().data?.groupBy ?? null;
  const pick = (next: ChatGroupBy, close: () => void): void => {
    close();
    if (next !== groupBy) changeChatView(client, { groupBy: next }).catch(logError('chat list view'));
  };
  return (
    <Dropdown label="Group chats by" align="start" style={styles.button} onClose={onClose} menu={(close) => <GroupByMenu groupBy={groupBy} onPick={(next) => { pick(next, close); }} />}>
      {(lit: boolean) => (
        <View style={shown || lit ? styles.shown : styles.hidden}>
          <Icon name="filter" size={ICON_SIZE.sm} color={lit ? palette.link : palette.sub} />
        </View>
      )}
    </Dropdown>
  );
}

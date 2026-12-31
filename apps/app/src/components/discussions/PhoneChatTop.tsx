import { type ReactNode, useRef, useState } from 'react';
import { Pressable, type NativeSyntheticEvent, type TextInput, type TextInputKeyPressEventData } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { FORM_FIELD_HEIGHT, SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Chat } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { usePicker } from '../jump/Jump.js';
import { JumpList } from '../jump/JumpList.js';
import { chatJumpKey, useJumpEntries } from '../jump/jump-entries.js';
import { BAR_ICON_PRESS } from '../shell/PhonePane.js';
import { ShellIcon } from '../shell/ShellIcon.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ViewBarButton } from './ChatViewMenu.js';
import { setChatSearch } from '../../lib/chat-search.js';
import { rankJump } from '../../lib/jump.js';
import { go } from '../../lib/nav.js';

const FIELD_GAP = 4;
const CLEAR = { size: 18, room: 24, touch: 8 } as const;
const JUMP_ROW_PAD = 14;

function NewChatButton(): ReactNode {
  const [lit, hover] = useHover();
  return (
    <RouteLink to={routeHash({ kind: 'chat-new' })} label="New chat" style={BAR_ICON_PRESS} {...hover}>
      <ShellIcon name="newChat" lit={lit} />
    </RouteLink>
  );
}

export function ChatBar({ ready }: { ready: boolean }): ReactNode {
  return (
    <>
      <NewChatButton />
      <ViewBarButton ready={ready} />
      <Dropdown label="More" style={BAR_ICON_PRESS} items={[{ label: 'Scheduled', icon: 'clock', onSelect: () => { go({ kind: 'org-scheduled' }); } }]}>
        {(lit: boolean) => <ShellIcon name="dotsVertical" lit={lit} />}
      </Dropdown>
    </>
  );
}

export function ChatSearchField({ query }: { query: string }): ReactNode {
  const palette = useKitPalette();
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInput>(null);
  const clear = (): void => {
    setChatSearch('');
    input.current?.focus();
  };
  const onKeyPress = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): void => {
    SEARCH_INPUT_PROPS.onKeyPress?.(event);
    if (event.nativeEvent.key === 'Escape' && query === '') input.current?.blur();
  };
  return (
    <Row height={FORM_FIELD_HEIGHT + FIELD_GAP} padding={{ x: PANE_GUTTER, bottom: FIELD_GAP }} align="center">
      <Column weight={1}>
        <TextField ref={input} appearance="filled" value={query} placeholder="Search" onChangeText={setChatSearch}
          inputProps={{ accessibilityLabel: 'Search', autoCapitalize: 'none', autoCorrect: false, returnKeyType: 'search', ...SEARCH_INPUT_PROPS, onKeyPress, onFocus: () => { setFocused(true); }, onBlur: () => { setFocused(false); } }}
          leading={<Icon name="search" size={ICON_SIZE.md} color={focused ? palette.link : palette.text} />}
          trailingWidth={query === '' ? undefined : CLEAR.room}
          trailing={query === '' ? undefined : (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={CLEAR.touch} onPress={clear}>
              <Icon name="close" size={CLEAR.size} color={palette.text} />
            </Pressable>
          )} />
      </Column>
    </Row>
  );
}

export function OtherMatches({ query, listed }: { query: string; listed: readonly Chat[] }): ReactNode {
  const { running, error, pick } = usePicker();
  const above = new Set(listed.map((chat) => chatJumpKey(chat.id)));
  const items = rankJump(useJumpEntries().filter((entry) => !above.has(entry.key)), query);
  if (items.length === 0)
    return listed.length > 0 ? null : (
      <Column align="center" padding={24}>
        <Text size="xs" fontWeight="semibold" textAlign="center">No chat, agent or page matches.</Text>
      </Column>
    );
  return (
    <Column gap={8} padding={{ x: PANE_GUTTER - JUMP_ROW_PAD, top: 16 }}>
      {error === null ? null : <Column padding={{ x: JUMP_ROW_PAD }}><Text size="xs" color="danger">{error}</Text></Column>}
      <JumpList items={items} query={query} cursor={-1} running={running} hints={false} caps onCursor={() => undefined} onPick={pick} />
    </Column>
  );
}

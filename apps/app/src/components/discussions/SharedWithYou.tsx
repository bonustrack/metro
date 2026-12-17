import { type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { fetchSharedChats } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { sharedChatHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { RouteLink } from '../RouteLink.js';
import { allSides } from '../ui/edges.js';
import { AVATAR_SIZE } from '../ui/sizes.js';

export function SharedWithYou(): ReactNode {
  const palette = useKitPalette();
  const { data } = useQuery({ queryKey: ['shared-chats', activeAccount()?.user.id ?? ''], queryFn: fetchSharedChats, staleTime: 30_000, retry: false });
  if (data === undefined || data.length === 0) return null;
  return (
    <Column gap={8}>
      <Text size="sm" color="secondary">Chats shared with you</Text>
      {data.map((chat) => {
        const title = chat.title === '' ? 'Chat' : chat.title;
        return (
          <RouteLink key={chat.id} to={sharedChatHash(chat.id)} label={`Open ${title}`}>
            <Row align="center" gap={12} padding={{ x: 12, y: 8 }} radius={10} border={allSides(palette.border)}>
              <AgentAvatar seed={chat.agent.id} src={chat.agent.avatar} size={AVATAR_SIZE.row} />
              <Column weight={1} minWidth={0}>
                <Text size="md" numberOfLines={1}>{title}</Text>
                {chat.organization === null ? null : <Text size="xs" color="secondary" numberOfLines={1}>{chat.organization}</Text>}
              </Column>
            </Row>
          </RouteLink>
        );
      })}
    </Column>
  );
}

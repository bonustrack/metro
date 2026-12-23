import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatListField } from '@metro-labs/core/chat-tags';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon, type IconName } from '../Icon.js';
import { SHRINK } from '../../lib/style.js';
import type { ChatMemberFace, VisibleChatField } from '../../lib/chat-fields.js';

export const CHAT_FIELD_ICONS: Record<ChatListField, IconName> = {
  members: 'user',
  project: 'folder',
  status: 'circleDashed',
  labels: 'tag',
  priority: 'flag',
  avatar: 'userCircle',
  lastMessage: 'chat',
};

const MAX_PEOPLE = 3;
const PEOPLE_AVATAR = 20;
const FIELD_ICON = 14;
const CHIP_HEIGHT = 20;
const CHIP_PADDING_X = 7;

const styles = StyleSheet.create({
  chip: {
    height: CHIP_HEIGHT,
    paddingLeft: CHIP_PADDING_X,
    paddingRight: CHIP_PADDING_X,
    paddingTop: 0,
    paddingBottom: 0,
    flexShrink: 1,
    minWidth: 0,
  },
  chipText: { lineHeight: CHIP_HEIGHT, flexShrink: 1, userSelect: 'none' },
});

function FieldLabels({ labels }: { labels: readonly string[] }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row wrap align="center" gap={3} minWidth={0} style={SHRINK}>
      {labels.map((label, index) => (
        <Badge
          key={`${label}-${String(index)}`}
          label={label}
          textSize="2xs"
          fontWeight="normal"
          truncate
          color={palette.text}
          background={palette.inputBg}
          style={styles.chip}
          textStyle={styles.chipText}
        />
      ))}
    </Row>
  );
}

function FieldPeople({ people, label }: { people: readonly ChatMemberFace[]; label: string }): ReactNode {
  const shown = people.slice(0, MAX_PEOPLE);
  const overflow = people.length - shown.length;
  return (
    <Row align="center" gap={3} accessible accessibilityLabel={`${label}: ${people.map((person) => person.name).join(', ')}`}>
      {shown.map((person) => (
        <AgentAvatar key={person.key} seed={person.seed} src={person.avatar} size={PEOPLE_AVATAR} />
      ))}
      {overflow > 0 ? <Text size="2xs" color="secondary">{`+${String(overflow)}`}</Text> : null}
    </Row>
  );
}

export function ChatRowFields({ fields }: { fields: readonly VisibleChatField[] }): ReactNode {
  const palette = useKitPalette();
  if (fields.length === 0) return null;
  return (
    <Row wrap align="center" gap={8} padding={{ top: 6 }}>
      {fields.map((field) =>
        field.id === 'labels' ? (
          <FieldLabels key={field.id} labels={field.labels} />
        ) : field.id === 'members' ? (
          <FieldPeople key={field.id} people={field.people} label={field.label} />
        ) : (
          <Row key={field.id} align="center" gap={4} minWidth={0} style={SHRINK}>
            <Icon name={CHAT_FIELD_ICONS[field.id]} size={FIELD_ICON} color={palette.sub} />
            <Text size="2xs" color="secondary" truncate style={SHRINK} accessibilityLabel={`${field.label}: ${field.value}`}>
              {field.value}
            </Text>
          </Row>
        ),
      )}
    </Row>
  );
}

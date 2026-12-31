import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { AgentAvatar } from '../AgentAvatar.js';
import { Dropdown } from '../Dropdown.js';
import { side } from '../ui/edges.js';
import { type Person } from '../../lib/sender-people.js';
import { AVATAR_SIZE } from '../ui/sizes.js';

const styles = StyleSheet.create({
  trigger: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
});

interface PersonRowProps {
  person: Person;
  busy: boolean;
  onRemove: () => void;
}

export function PersonRow({ person, busy, onRemove }: PersonRowProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={14} minHeight={60} border={{ bottom: side(palette.border) }}>
      <Column weight={1} minWidth={0}>
        <Dropdown items={[{ label: 'Remove', icon: 'trash', danger: true, onSelect: () => { if (!busy) onRemove(); } }]} label={`Actions for ${person.title}`} align="start" style={styles.trigger}>
          <AgentAvatar seed={person.id} src={person.avatar} size={AVATAR_SIZE.row} />
          <Column weight={1} minWidth={0} gap={2}>
            <Text size="md" numberOfLines={1}>
              {person.title}
            </Text>
            {person.subtitle === null ? null : (
              <Text size="xs" color="secondary" numberOfLines={1}>
                {person.subtitle}
              </Text>
            )}
          </Column>
        </Dropdown>
      </Column>
    </Row>
  );
}

import { type ReactNode, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Sites } from '@metro-labs/client/phone/sites';
import { IconPress } from '../discussions/IconPress.js';
import { Item } from '../ui/Item.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { CHOICE_WORDS } from '../../lib/phone-state.js';

export function PhoneSites({ sites, agent, onClose }: { sites: Sites; agent: string; onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  const [list, setList] = useState(() => sites.list());
  const forget = (host: string): void => {
    sites.forget(host);
    setList(sites.list());
  };
  return (
    <ScrollView style={StyleSheet.flatten([StyleSheet.absoluteFill, { backgroundColor: palette.bg }])}>
      <Column gap={8} padding={PHONE_PAD}>
        <Row align="center" justify="spaceBetween">
          <Text size="md" fontWeight="semibold">Sites</Text>
          <IconPress icon="close" label="Close the sites" color={palette.sub} onPress={onClose} />
        </Row>
        <Text size="xs" color="secondary">
          {list.length === 0 ? `${agent} has asked for no site yet.` : `Remove a site, and the phone asks you again when ${agent} wants it.`}
        </Text>
        {list.map(({ host, choice }) => (
          <Item key={host} title={host} subtitle={CHOICE_WORDS[choice]} trailing={<IconPress icon="trash" label={`Remove ${host}`} color={palette.sub} onPress={() => { forget(host); }} />} />
        ))}
      </Column>
    </ScrollView>
  );
}

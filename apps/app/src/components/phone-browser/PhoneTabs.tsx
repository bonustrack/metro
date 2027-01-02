import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { FORM_FIELD_RADIUS } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { type Phone, type PhoneView, TABS_MAX } from '@metro-labs/client/phone/phone';
import { Modal } from '../Modal.js';
import { IconPress } from '../discussions/IconPress.js';
import { PhoneRow, tabTitle } from './PhoneRow.js';

const COUNT = 24;

const styles = StyleSheet.create({ count: { width: COUNT, height: COUNT, borderWidth: 2, borderRadius: FORM_FIELD_RADIUS, alignItems: 'center', justifyContent: 'center' } });

function Sheet({ phone, view: { tabs, active }, onClose }: { phone: Phone; view: PhoneView; onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  const full = tabs.length >= TABS_MAX;
  return (
    <Modal open title="Tabs" onClose={onClose}>
      <Column padding={{ x: 8 }}>
        {tabs.map((tab) => (
          <PhoneRow key={tab.id} icon="globe" title={tabTitle(tab)} subtitle={tab.host === '' ? undefined : tab.host} selected={tab.id === active} onPress={() => { phone.switchTo(tab.id); onClose(); }}
            trailing={<IconPress icon="close" label={`Close ${tabTitle(tab)}`} color={palette.sub} onPress={() => { phone.close(tab.id); if (tabs.length === 1) onClose(); }} />} />
        ))}
        <PhoneRow icon="plus" title="New tab" subtitle={full ? `${String(TABS_MAX)} tabs at most. Close one first.` : `${String(tabs.length)} of ${String(TABS_MAX)} open`} disabled={full} onPress={() => { phone.newTab(); onClose(); }} />
      </Column>
    </Modal>
  );
}

export function PhoneTabs({ phone, view }: { phone: Phone; view: PhoneView }): ReactNode {
  const palette = useKitPalette();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Tabs, ${String(view.tabs.length)} open`} hitSlop={10} onPress={() => { setOpen(true); }} style={StyleSheet.flatten([styles.count, { borderColor: palette.link }])}>
        <Text size="2xs" fontWeight="semibold" color={palette.link}>{view.tabs.length}</Text>
      </Pressable>
      {open ? <Sheet phone={phone} view={view} onClose={() => { setOpen(false); }} /> : null}
    </>
  );
}

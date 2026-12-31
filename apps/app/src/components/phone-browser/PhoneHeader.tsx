import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { PhoneView } from '@metro-labs/client/phone/phone';
import { Dropdown, type MenuItem } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { KebabMenu } from '../KebabMenu.js';
import { Spinner } from '../Spinner.js';
import { IconPress } from '../discussions/IconPress.js';
import { side } from '../ui/edges.js';
import { CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { closePhoneBrowser, showPhoneBrowser, type PhoneSession } from '../../lib/phone-browser.js';
import { phoneHost, type PhoneMood } from '../../lib/phone-state.js';
import { SHRINK } from '../../lib/style.js';
import { PhoneStatus } from './PhoneStatus.js';

const styles = StyleSheet.create({ tabs: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 8 } });

const collapse = (): void => { showPhoneBrowser(false); };

function TabsMenu({ phone, view, ended }: { phone: PhoneSession['phone']; view: PhoneView; ended: boolean }): ReactNode {
  const palette = useKitPalette();
  const { tabs, active } = view;
  const title = <Text size="md" fontWeight="semibold" numberOfLines={1} style={SHRINK}>{phoneHost(view)}</Text>;
  if (ended || tabs.length === 0) return title;
  const items: MenuItem[] = tabs.map(({ id, title: name, host }, i) => ({ label: `${String(i + 1)}. ${name || host || 'New tab'}`, selected: id === active, onSelect: () => { phone.switchTo(id); } }));
  const close: MenuItem = { label: 'Close this tab', icon: 'close', separated: true, onSelect: () => { phone.close(active); } };
  return (
    <Dropdown shrink align="start" label={`Tabs, ${String(tabs.length)} open`} items={[...items, close]} style={styles.tabs}>
      {title}
      <Text size="xs" color="secondary">{tabs.length}</Text>
      <Icon name="chevronDown" size={ICON_SIZE.md} color={palette.sub} />
    </Dropdown>
  );
}

interface PhoneHeaderProps {
  session: PhoneSession;
  view: PhoneView;
  mood: PhoneMood;
  menu: MenuItem[];
}

export function PhoneHeader({ session: { phone }, view, mood, menu }: PhoneHeaderProps): ReactNode {
  const palette = useKitPalette();
  const person = view.control === 'person';
  const ended = mood === 'ended';
  const loading = view.tabs.some((tab) => tab.id === view.active && tab.loading);
  return (
    <Column padding={{ x: PANE_GUTTER, bottom: 10 }} border={{ bottom: side(palette.border) }}>
      <Row height={CHAT_TOP_BAR} align="center" gap={12}>
        <IconPress icon="chevronDown" label="Back to the chat" color={palette.link} onPress={collapse} />
        <Row weight={1} minWidth={0} align="center" gap={8}>
          <TabsMenu phone={phone} view={view} ended={ended} />
          {loading ? <Spinner /> : null}
        </Row>
        {ended ? null : <KebabMenu ghost label="Phone browser menu" items={menu} />}
      </Row>
      <Row align="center" gap={8}>
        <PhoneStatus mood={mood} step={view.step} />
        {ended ? null : <Button size="sm" color="secondary" label={person ? 'Give back' : 'Take over'} onPress={() => { if (person) phone.giveBack(); else phone.takeOver(); }} />}
        <Button size="sm" color="secondary" label={ended ? 'Close' : 'Stop'} accessibilityLabel="Stop the phone browser" onPress={closePhoneBrowser} />
      </Row>
    </Column>
  );
}

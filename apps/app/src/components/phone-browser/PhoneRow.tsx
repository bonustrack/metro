import type { ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { FORM_FIELD_RADIUS } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Phone, TabView } from '@metro-labs/client/phone/phone';
import { Icon, type IconName } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { CHOICE_WORDS } from '../../lib/phone-state.js';

const INSET = 12;
const SITES_SHOWN = 6;

const styles = StyleSheet.create({
  row: { flex: 1, minWidth: 0, minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 14 },
  out: { marginHorizontal: -INSET },
});

interface PhoneRowProps {
  icon: IconName;
  title: string;
  subtitle?: string;
  selected?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
  onPress: () => void;
}

export function PhoneRow({ icon, title, subtitle, selected = false, disabled = false, trailing, onPress }: PhoneRowProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={12} padding={{ x: INSET }} radius={FORM_FIELD_RADIUS} background={selected ? palette.border : undefined} style={styles.out}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={styles.row}>
        <Icon name={icon} size={ICON_SIZE.md} color={selected ? palette.link : palette.sub} />
        <Column weight={1} minWidth={0}>
          <Text size="md" color={disabled ? 'secondary' : undefined} numberOfLines={1}>{title}</Text>
          {subtitle === undefined ? null : <Text size="xs" color="secondary" numberOfLines={1}>{subtitle}</Text>}
        </Column>
      </Pressable>
      {trailing}
    </Row>
  );
}

export const tabTitle = ({ title, host }: TabView): string => title || host || 'New tab';

function Section({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <Column padding={{ top: 16 }}>
      <Text size="xs" fontWeight="semibold" color="secondary">{title}</Text>
      {children}
    </Column>
  );
}

export function PhonePlaces({ phone, tabs, onPick }: { phone: Phone; tabs: TabView[]; onPick?: () => void }): ReactNode {
  const sites = phone.sites.list().filter(({ choice }) => choice === 'always').slice(-SITES_SHOWN).reverse();
  const pick = (open: () => void) => (): void => {
    open();
    onPick?.();
  };
  return (
    <>
      {tabs.length === 0 ? null : (
        <Section title="Open tabs">
          {tabs.map((tab) => <PhoneRow key={tab.id} icon="globe" title={tabTitle(tab)} subtitle={tab.host} onPress={pick(() => { phone.switchTo(tab.id); })} />)}
        </Section>
      )}
      {sites.length === 0 ? null : (
        <Section title="Your allowed sites">
          {sites.map(({ host, choice }) => <PhoneRow key={host} icon="shield" title={host} subtitle={CHOICE_WORDS[choice]} onPress={pick(() => { phone.visit(host); })} />)}
        </Section>
      )}
    </>
  );
}

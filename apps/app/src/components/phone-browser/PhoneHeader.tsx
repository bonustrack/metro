import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { FORM_FIELD_HEIGHT } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { PhoneView } from '@metro-labs/client/phone/phone';
import type { MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { IconPress } from '../discussions/IconPress.js';
import { side } from '../ui/edges.js';
import { showPhoneBrowser, type PhoneSession } from '../../lib/phone-browser.js';
import { PhoneAddress } from './PhoneAddress.js';
import { PhoneTabs } from './PhoneTabs.js';

const LINE = 2;
const LEAST = 0.1;

const styles = StyleSheet.create({ line: { position: 'absolute', left: 0, bottom: -1, height: LINE } });

const collapse = (): void => { showPhoneBrowser(false); };

function LoadLine({ progress }: { progress: number }): ReactNode {
  const { success } = useKitPalette();
  return <View accessibilityLabel="Loading" style={StyleSheet.flatten([styles.line, { width: `${Math.max(LEAST, progress) * 100}%`, backgroundColor: success }])} />;
}

interface PhoneHeaderProps {
  session: PhoneSession;
  view: PhoneView;
  ended: boolean;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  menu: MenuItem[];
}

export function PhoneHeader({ session: { phone }, view, ended, editing, onEdit, menu }: PhoneHeaderProps): ReactNode {
  const palette = useKitPalette();
  const tab = view.tabs.find(({ id }) => id === view.active);
  const url = tab === undefined ? '' : tab.url || tab.visit.url;
  return (
    <Column border={{ bottom: side(palette.border) }}>
      <Row height={FORM_FIELD_HEIGHT + 16} align="center" gap={12} padding={{ x: 12 }}>
        <IconPress icon="chevronBottom" label="Back to the chat" color={palette.link} onPress={collapse} />
        {ended ? <Column weight={1}><Text size="md" fontWeight="semibold">Phone browser</Text></Column> : (
          <>
            <PhoneAddress key={view.active} phone={phone} url={url} editing={editing} onEdit={onEdit} />
            {editing || tab === undefined ? null : <PhoneTabs phone={phone} view={view} />}
            <KebabMenu ghost label="Phone browser menu" items={menu} />
          </>
        )}
      </Row>
      {tab?.loading === true && !ended ? <LoadLine progress={tab.progress} /> : null}
    </Column>
  );
}

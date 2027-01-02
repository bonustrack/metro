import { type ReactNode, useRef, useState } from 'react';
import { Pressable, StyleSheet, type TextInput } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { FORM_FIELD_HEIGHT, FORM_FIELD_RADIUS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Phone } from '@metro-labs/client/phone/phone';
import { Icon } from '../Icon.js';
import { IconPress } from '../discussions/IconPress.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { addressParts } from '../../lib/phone-state.js';

const styles = StyleSheet.create({ place: { flex: 1, minWidth: 0, height: FORM_FIELD_HEIGHT, justifyContent: 'center' } });

interface PhoneAddressProps {
  phone: Phone;
  url: string;
  editing: boolean;
  onEdit: (editing: boolean) => void;
}

function Field({ phone, url, editing, onEdit }: PhoneAddressProps): ReactNode {
  const palette = useKitPalette();
  const [draft, setDraft] = useState(url);
  const input = useRef<TextInput>(null);
  const go = (): void => {
    phone.visit(draft);
    onEdit(false);
  };
  const clear = (): void => {
    setDraft('');
    input.current?.focus();
  };
  return (
    <TextField ref={input} appearance="filled" value={draft} placeholder="Search or type an address" autoFocus={url !== ''} onChangeText={setDraft}
      leading={<Icon name="search" size={ICON_SIZE.md} color={editing ? palette.link : palette.sub} />}
      trailing={draft === '' ? undefined : <IconPress icon="close" label="Clear the address" color={palette.sub} onPress={clear} />}
      inputProps={{ accessibilityLabel: 'Address', selectTextOnFocus: true, autoCapitalize: 'none', autoCorrect: false, keyboardType: 'web-search', returnKeyType: 'go', onSubmitEditing: go, onFocus: () => { onEdit(true); }, onBlur: () => { onEdit(false); } }} />
  );
}

export function PhoneAddress({ phone, url, editing, onEdit }: PhoneAddressProps): ReactNode {
  const palette = useKitPalette();
  if (editing || url === '') return <Column weight={1} minWidth={0}><Field phone={phone} url={url} editing={editing} onEdit={onEdit} /></Column>;
  const { host, path } = addressParts(url);
  return (
    <Row weight={1} minWidth={0} height={FORM_FIELD_HEIGHT} align="center" gap={8} padding={{ left: 16, right: 12 }} radius={FORM_FIELD_RADIUS} background={palette.border}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Edit the address, ${host}`} onPress={() => { onEdit(true); }} style={styles.place}>
        <Text size="md" color={palette.link} numberOfLines={1}>{host}<Text size="md" color="secondary">{path}</Text></Text>
      </Pressable>
      <IconPress icon="refresh" label="Reload" color={palette.sub} onPress={() => { phone.reload(phone.view.active); }} />
    </Row>
  );
}

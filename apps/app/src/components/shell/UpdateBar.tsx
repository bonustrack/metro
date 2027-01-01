import { type ReactNode, useState } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { IconPress } from '../discussions/IconPress.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { applyAppUpdate } from '../../lib/app-update.js';
import { installApk } from '../../lib/dev-client.js';
import { logError } from '../../lib/log.js';
import { GROW } from '../../lib/style.js';
import { type UpdateKind, type UpdateOffer } from '../../lib/update-offer.js';

export const UPDATE_BAR = 56;

const OFFERS: Record<UpdateKind, { text: string; action: string; run: () => Promise<void> }> = {
  install: { text: 'New version of the app', action: 'Install', run: installApk },
  restart: { text: 'Update ready', action: 'Restart', run: () => applyAppUpdate(true) },
};

export function UpdateBar({ offer, top }: { offer: UpdateOffer; top: number }): ReactNode {
  const palette = useKitPalette();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { text, action, run } = OFFERS[offer.kind];
  const press = (): void => {
    setBusy(true);
    setFailed(false);
    run()
      .catch((err: unknown) => {
        setFailed(true);
        logError('update-bar')(err);
      })
      .finally(() => { setBusy(false); });
  };
  return (
    <Row height={UPDATE_BAR + top} align="center" gap={12} padding={{ x: PANE_GUTTER, top }} background={palette.bg}>
      <Text size="sm" color={failed ? 'danger' : undefined} numberOfLines={1} style={GROW}>{failed ? 'Could not update Metro' : text}</Text>
      <Button size="sm" label={action} disabled={busy} loading={busy} onPress={press} />
      <IconPress icon="close" label="Later" color={palette.link} onPress={offer.dismiss} />
    </Row>
  );
}

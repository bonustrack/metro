import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@stage-labs/kit/react-native/button';
import { Card } from '@stage-labs/kit/react-native/card';
import { Column } from '@stage-labs/kit/react-native/column';
import { Image } from '@stage-labs/kit/react-native/image';
import { Modal } from '@stage-labs/kit/react-native/modal';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import type { BrowserCursor } from '@metro-labs/core/browser';
import { useLiveBrowser, type BrowserSource } from '../../lib/live-browser.js';
import { RoundButton } from '../ui/RoundButton.js';
import { useBannerSpace } from '../shell/OfflineBanner.js';
import { IconPress } from './IconPress.js';
import { LiveCursor } from './LiveCursor.js';

const RATIO = 1280 / 800;
const EXPAND = 'Expand browser';
const styles = StyleSheet.create({
  picture: { width: '100%', aspectRatio: RATIO, borderRadius: 8, overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

interface Picture {
  image: string;
  cursor: BrowserCursor | null;
}

function LivePicture({ image, cursor, ...area }: Picture & { width: number; height: number }): ReactNode {
  return (
    <View style={area}>
      <Image url={image} description="Live browser" fit="contain" {...area} />
      {cursor === null ? null : <LiveCursor cursor={cursor} area={area} />}
    </View>
  );
}

function LargeView({ close, ...picture }: Picture & { close: () => void }): ReactNode {
  const insets = useSafeAreaInsets();
  const above = useBannerSpace();
  const { width, height } = useWindowDimensions();
  const palette = useKitPalette();
  const corner = { position: 'absolute' as const, top: Math.max(above, insets.top) + 12, right: insets.right + 12 };
  const fill = StyleSheet.flatten([styles.center, { backgroundColor: palette.bg }]);
  return (
    <Modal open onClose={close} animationType="none" fullBleedPanel gestureRoot>
      <View style={fill}>
        <LivePicture {...picture} width={width} height={height} />
        <View style={corner}><RoundButton icon="close" label="Close" onPress={close} /></View>
      </View>
    </Modal>
  );
}

function Ended(): ReactNode {
  return <Text size="xs" color="secondary">Browser session ended</Text>;
}

const heading = (title: string): string => title || 'Browser';

function LiveBrowser(source: BrowserSource): ReactNode {
  const { title, url, image, cursor, status, reconnect } = useLiveBrowser(source);
  const [large, setLarge] = useState(false);
  const [width, setWidth] = useState(0);
  const palette = useKitPalette();
  const scheme = useKitScheme();
  const expand = (): void => { setLarge(true); };
  const live = status === 'Live';
  if (status === 'Ended') return <Ended />;
  return (
    <Card dark={scheme === 'dark'} background={palette.bg} padding={12}>
      <Column gap={12}>
        <Row align="center" gap={10}>
          <Column weight={1} minWidth={0} gap={2}>
            <Text size="xs" fontWeight="semibold" numberOfLines={1}>{heading(title)}</Text>
            <Text size="2xs" color="secondary" numberOfLines={1}>{url || 'On the agent’s server'}</Text>
          </Column>
          <Row align="center" gap={6}>
            <Column width={8} height={8} radius="full" background={live ? palette.success : palette.sub} />
            <Text size="2xs" fontWeight="semibold">{status}</Text>
          </Row>
          {image === null ? null : <IconPress icon="fullscreen" label={EXPAND} color={palette.sub} onPress={expand} />}
        </Row>
        {status === 'Disconnected' ? <Button color="secondary" size="sm" label="Reconnect" onPress={reconnect} /> : (
          <View style={styles.picture} onLayout={(event) => { setWidth(event.nativeEvent.layout.width); }}>
            {image === null || width === 0 ? <Column weight={1} background={palette.inputBg} /> : (
              <Pressable accessibilityRole="button" accessibilityLabel={EXPAND} style={styles.fill} onPress={expand}>
                <LivePicture image={image} cursor={cursor} width={width} height={width / RATIO} />
              </Pressable>
            )}
          </View>
        )}
      </Column>
      {large && image !== null ? <LargeView image={image} cursor={cursor} close={() => { setLarge(false); }} /> : null}
    </Card>
  );
}

export function BrowserRow({ id, ...source }: Omit<BrowserSource, 'id'> & { id: string | undefined }): ReactNode {
  return id === undefined ? <Ended /> : <LiveBrowser key={id} id={id} {...source} />;
}

import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { modelSite } from '@metro-labs/client/api/providers';
import { Icon } from '../Icon.js';
import { useHover } from '../ui/hover.js';
import { ModelLogo } from './ModelLogo.js';
import { ALL_PLACE, FAVORITES_PLACE } from '../../lib/model-filters.js';
import { useIsNarrow } from '../../lib/media.js';
import { hoverColor } from '../../lib/theme.js';

const LOGO = 22;

const styles = StyleSheet.create({
  rail: { flexGrow: 0, flexShrink: 0, borderRightWidth: 1 },
  items: { padding: 10, paddingTop: 14 },
  tight: { padding: 6, paddingTop: 14 },
  apart: { gap: 8 },
  close: { gap: 4 },
  item: { width: 46, height: 46, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});

interface ItemProps {
  place: string;
  label: string;
  active: boolean;
  go: (place: string) => void;
}

function Mark({ place, label, lit }: { place: string; label: string; lit: boolean }): ReactNode {
  const palette = useKitPalette();
  const color = lit ? palette.link : palette.text;
  if (place === FAVORITES_PLACE) return <Icon name={lit ? 'starFilled' : 'star'} size={LOGO} color={color} />;
  if (place === ALL_PLACE) return <Icon name="layers" size={LOGO} color={color} />;
  return <ModelLogo site={modelSite(place, undefined)} name={label} size={LOGO} />;
}

function RailItem({ place, label, active, go }: ItemProps): ReactNode {
  const palette = useKitPalette();
  const [over, hover] = useHover();
  const backgroundColor = active ? palette.border : over ? hoverColor(palette) : undefined;
  return (
    <Pressable testID="model-place" accessibilityRole="button" accessibilityLabel={label} aria-pressed={active} onPress={() => { go(place); }} style={[styles.item, { backgroundColor }]} {...hover}>
      <Mark place={place} label={label} lit={active} />
    </Pressable>
  );
}

export function ModelRail({ families, place, go }: { families: string[]; place: string; go: (place: string) => void }): ReactNode {
  const palette = useKitPalette();
  const narrow = useIsNarrow();
  const places = [{ id: FAVORITES_PLACE, label: 'Favorites' }, ...families.map((id) => ({ id, label: id })), { id: ALL_PLACE, label: 'All models' }];
  return (
    <ScrollView style={[styles.rail, { borderRightColor: palette.border }]} contentContainerStyle={narrow ? styles.tight : styles.items} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
      <View accessibilityRole="toolbar" accessibilityLabel="Model providers" style={narrow ? styles.close : styles.apart}>
        {places.map(({ id, label }) => <RailItem key={id} place={id} label={label} active={place === id} go={go} />)}
      </View>
    </ScrollView>
  );
}

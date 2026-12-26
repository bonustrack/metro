import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { VideoModel } from '@metro-labs/core/approval-fields';
import type { Approval } from '@metro-labs/client/api/approvals';
import { modelSite } from '@metro-labs/client/api/providers';
import { useDropdownTrigger } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ModelPane } from '../shell/ModelPane.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { Header, ROW_PAD, SearchRow } from './MenuParts.js';
import { ModelLogo } from './ModelLogo.js';
import { choiceStyles } from './ModelName.js';
import { VideoModelRow } from './ModelRow.js';
import { useIsTouch } from '../../lib/media.js';
import { focusModel, useMenuKeys } from '../../lib/menu-keys.js';
import { SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

const styles = StyleSheet.create({
  pane: { flex: 1, minWidth: 0, minHeight: 0 },
  trigger: { minHeight: 44, height: 'auto', paddingVertical: 8 },
});

interface MenuProps {
  models: VideoModel[];
  current: VideoModel;
  pick: (model: string) => void;
  close: () => void;
}

const priceOf = ({ estimate }: VideoModel): string => estimate === null ? 'Price unknown' : `≈ $${estimate.toFixed(4)}`;

const NONE = 'No matching models. Try another search.';
const FITS = 'Compatible with this video · Estimated price in USD';
const OTHERS = 'Other models · Picking one changes the video to the closest settings it supports';

function Note({ words }: { words: string }): ReactNode {
  return <Column padding={{ x: ROW_PAD, y: 12 }}><Text size="sm" color="secondary">{words}</Text></Column>;
}

function VideoMenu({ models, current, pick, close }: MenuProps): ReactNode {
  const [query, change] = useState('');
  const own = useRef<View>(null);
  const touch = useIsTouch();
  const clear = (): void => { change(''); };
  useEffect(() => {
    if (!touch) focusModel(own, 'search');
  }, [touch]);
  const shown = models.filter(({ id, name }) => `${id} ${name}`.toLowerCase().includes(query.trim().toLowerCase()));
  const fits = shown.filter(({ reason }) => reason === undefined);
  const others = shown.filter(({ reason }) => reason !== undefined);
  useMenuKeys(own, (key) => {
    if (key !== 'Escape') return false;
    if (query === '') close(); else clear();
    return true;
  });
  const choose = (id: string): void => {
    close();
    if (id !== current.id) pick(id);
  };
  const rowOf = (model: VideoModel): ReactNode =>
    <VideoModelRow key={model.id} id={model.id} name={model.name} price={priceOf(model)} reason={model.reason} selected={current.id === model.id} pick={() => { choose(model.id); }} />;
  return (
    <View ref={own} tabIndex={-1} style={styles.pane} accessibilityLabel="Video models">
      <Header full={false} edit={false} toggle={close} close={close} />
      <SearchRow query={query} count={shown.length} change={change} clear={clear} filter={false} zdrOnly={false} onFilter={clear} />
      <ScrollView style={styles.pane} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {shown.length === 0 ? <Note words={NONE} /> : null}
        {fits.length > 0 ? <Note words={FITS} /> : null}
        {fits.map(rowOf)}
        {others.length > 0 ? <Note words={OTHERS} /> : null}
        {others.map(rowOf)}
      </ScrollView>
    </View>
  );
}

interface VideoProps {
  approval: Approval;
  disabled: boolean;
  changing: boolean;
  pick: (model: string) => void;
}

function optionWords(input: Record<string, unknown>): string {
  const audio = input.generate_audio === true ? 'With audio' : input.generate_audio === false ? 'No audio' : 'Model audio default';
  return `${String(input.duration)} s · ${String(input.resolution)} · ${String(input.aspect_ratio)} · ${audio}`;
}

export function VideoPicker({ approval, disabled, changing, pick }: VideoProps): ReactNode {
  const [open, show] = useState(false);
  const { press, hover, lit } = useDropdownTrigger(open);
  const palette = useKitPalette();
  const { input, video } = approval;
  const current = video?.models.find((model) => model.id === input?.model);
  if (!current || !video || !input) return null;
  const close = (): void => { show(false); };
  const active = { backgroundColor: hoverColor(palette) };
  return (
    <Column gap={8}>
      <Row align="center" gap={8} wrap>
        <Pressable ref={press} accessibilityRole="button" accessibilityLabel={`Video model: ${current.name}`} aria-expanded={open} disabled={disabled} onPress={() => { show(true); }} style={[choiceStyles.trigger, styles.trigger, lit && active]} {...hover}>
          <ModelLogo site={modelSite(current.id, 'openrouter')} name={current.name} />
          <Text size="md" color="link" style={SHRINK}>{current.name}</Text>
          <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.link} />
        </Pressable>
        <Text size="md" fontWeight="semibold" accessibilityLiveRegion="polite">{changing ? 'Checking price…' : priceOf(current)}</Text>
      </Row>
      <Text size="sm">{optionWords(input)}</Text>
      {current.reason === undefined ? null : <Text size="sm" color="link">{`Settings changed to fit this model: ${current.reason}`}</Text>}
      <Text size="sm" color="secondary">{`OpenRouter · ${String(input.openrouter_account)}`}</Text>
      <Text size="sm" color="secondary">The credit hold may be higher. Video does not support zero data retention.</Text>
      {open && !disabled ? <ModelPane close={close}><VideoMenu models={video.models} current={current} pick={pick} close={close} /></ModelPane> : null}
    </Column>
  );
}

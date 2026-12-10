import { Fragment, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { fetchModel, type ModelSettings } from '@metro-labs/client/api/model';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { PassiveTip } from '../Tip.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { choiceLabel } from '../../lib/chat-choice.js';
import { chatModelView, mainModelOf, type ChatModelView } from '../../lib/chat-model.js';
import { ZDR_NOTE, zdrCaveat, zdrCover, zdrTip } from '../../lib/chat-zdr.js';
import { useIsStacked } from '../../lib/media.js';
import { useConnectionModelsQuery } from '../../lib/model-queries.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';

export const controlStyles = StyleSheet.create({ control: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, flexShrink: 1, minWidth: 0 } });

export const CHOICE_HEIGHT = 32;
const MODEL_MAX = 220;
const NAME_PLACEHOLDER = { wide: 120, stacked: 80 } as const;
const EFFORT_PLACEHOLDER = { wide: 36, stacked: 28 } as const;

const styles = StyleSheet.create({
  name: { flexShrink: 1, minWidth: 0, maxWidth: MODEL_MAX },
  chevron: { width: ICON_SIZE.sm, height: ICON_SIZE.sm },
});

export const choiceStyles = StyleSheet.create({
  trigger: { flexDirection: 'row', alignItems: 'center', gap: 6, height: CHOICE_HEIGHT, paddingLeft: 10, paddingRight: 8, borderRadius: 8, flexShrink: 1, minWidth: 0 },
  shown: { flexDirection: 'row', alignItems: 'center', gap: 6, height: CHOICE_HEIGHT, paddingHorizontal: 10, flexShrink: 1, minWidth: 0 },
});

type ShownModel = Extract<ChatModelView, { kind: 'shown' }>;

export function ZdrBadge(): ReactNode {
  const palette = useKitPalette();
  const light = useKitScheme() === 'light';
  return <Badge label="ZDR" color={light ? 'success' : palette.success} variant={light ? 'solid' : 'soft'} size="2xs" textSize="3xs" accessibility={{ label: ZDR_NOTE }} />;
}

export function useModelRead(host: string): UseQueryResult<ModelSettings> {
  const base = baseFromSegment(host);
  return useQuery({ queryKey: ['model', base], queryFn: () => fetchModel(base), staleTime: 30_000, retry: false });
}

export const readFailed = (read: UseQueryResult<ModelSettings>): boolean => read.data === undefined && read.error !== null;

export const listSettled = (read: { data: unknown; error: unknown }): boolean => read.data !== undefined || read.error !== null;

export function useRouteModel(host: string): ChatModelView {
  const read = useModelRead(host);
  const main = read.data === undefined ? null : mainModelOf(read.data);
  const options = useConnectionModelsQuery(main?.connection);
  return chatModelView({ settings: read.data, failed: readFailed(read), options: options.data, optionsSettled: listSettled(options) });
}

export function ModelName({ view, tip, lit = false }: { view: ShownModel; tip: string; lit?: boolean }): ReactNode {
  return (
    <Fragment>
      {view.zdr ? (
        <View style={NO_SHRINK}>
          <PassiveTip label={tip}><ZdrBadge /></PassiveTip>
        </View>
      ) : null}
      <Text size="xs" color={lit ? 'link' : 'text'} numberOfLines={1} style={styles.name}>{view.label}</Text>
    </Fragment>
  );
}

export function PlaceholderLines({ effort = true }: { effort?: boolean }): ReactNode {
  const size = useIsStacked() ? 'stacked' : 'wide';
  return (
    <Fragment>
      <SkeletonText size="xs" width={NAME_PLACEHOLDER[size]} />
      {effort ? (
        <Fragment>
          <Text size="xs" color="secondary" style={NO_SHRINK}>·</Text>
          <SkeletonText size="xs" width={EFFORT_PLACEHOLDER[size]} />
        </Fragment>
      ) : null}
    </Fragment>
  );
}

export function ChoicePlaceholder({ effort = true }: { effort?: boolean }): ReactNode {
  return (
    <Column style={SHRINK}>
      <Skeleton>
        <View style={effort ? choiceStyles.trigger : choiceStyles.shown}>
          <PlaceholderLines effort={effort} />
          {effort ? <View style={styles.chevron} /> : null}
        </View>
      </Skeleton>
    </Column>
  );
}

export function ChatModel({ host }: { host: string }): ReactNode {
  const view = useRouteModel(host);
  const cover = zdrCover(useModelRead(host).data, null);
  if (view.kind === 'none') return null;
  if (view.kind === 'pending') return <ChoicePlaceholder effort={false} />;
  return (
    <View accessible style={choiceStyles.shown} accessibilityLabel={choiceLabel(view, null, zdrCaveat(cover))}>
      <ModelName view={view} tip={zdrTip(cover)} />
    </View>
  );
}

import { Fragment, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { fetchModel, type ModelSettings } from '@metro-labs/client/api/model';
import { providerInfo } from '@metro-labs/client/api/providers';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ProviderLogo } from '../ProviderLogo.js';
import { SkeletonBlock, SkeletonLine } from '../ui/RowsSkeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { EFFORT_CHOICES, effortAllowed, effortItem, effortLabel, mainEffortOf, type EffortChoice } from '../../lib/chat-effort.js';
import { chatModelView, mainModelOf, type ChatModelView } from '../../lib/chat-model.js';
import { useConnectionModelsQuery } from '../../lib/model-queries.js';
import { SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

export const controlStyles = StyleSheet.create({ control: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 } });

const MODEL_PLACEHOLDER = 120;
const EFFORT_PLACEHOLDER = 100;
const MODEL_MAX = 260;
const LOGO = 16;

function useModelRead(host: string): UseQueryResult<ModelSettings> {
  const base = baseFromSegment(host);
  return useQuery({ queryKey: ['model', base], queryFn: () => fetchModel(base), staleTime: 30_000, retry: false });
}

function EffortPicker({ host, effort, onPick }: { host: string; effort: EffortChoice; onPick: (effort: EffortChoice) => void }): ReactNode {
  const palette = useKitPalette();
  const main = mainEffortOf(useModelRead(host).data);
  const lit = { backgroundColor: hoverColor(palette) };
  const items = EFFORT_CHOICES.map((choice) => ({ label: effortItem(choice, main), selected: choice === effort, onSelect: () => { onPick(choice); } }));
  return (
    <Dropdown label="Choose the effort" align="start" items={items} style={controlStyles.control} hoverStyle={lit}>
      <Icon name="gauge" size={ICON_SIZE.sm} color={palette.sub} />
      <Text size="xs" color="secondary">{effortLabel(effort, main)}</Text>
      <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.sub} />
    </Dropdown>
  );
}

function useChatModel(host: string): ChatModelView {
  const read = useModelRead(host);
  const main = read.data === undefined ? null : mainModelOf(read.data);
  const options = useConnectionModelsQuery(main?.connection);
  return chatModelView({ settings: read.data, failed: read.error !== null, options: options.data, optionsSettled: options.data !== undefined || options.error !== null });
}

function ModelName({ view }: { view: Exclude<ChatModelView, { kind: 'none' }> }): ReactNode {
  if (view.kind === 'pending')
    return (
      <Fragment>
        <SkeletonBlock width={LOGO} height={LOGO} radius={LOGO / 4} />
        <SkeletonLine width={MODEL_PLACEHOLDER} />
      </Fragment>
    );
  return (
    <Fragment>
      <ProviderLogo provider={view.provider === null ? undefined : providerInfo(view.provider)} size={LOGO} />
      <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK} accessibilityLabel={`Model: ${view.label}`}>{view.label}</Text>
    </Fragment>
  );
}

function ChatModel({ host }: { host: string }): ReactNode {
  const view = useChatModel(host);
  if (view.kind === 'none') return null;
  return (
    <Row align="center" gap={8} padding={{ x: 10 }} maxWidth={MODEL_MAX} style={SHRINK}>
      <ModelName view={view} />
    </Row>
  );
}

function ControlsPlaceholder(): ReactNode {
  return (
    <Row align="center" gap={18} padding={{ x: 10 }}>
      <Row align="center" gap={8}>
        <SkeletonBlock width={LOGO} height={LOGO} radius={LOGO / 2} />
        <SkeletonLine width={MODEL_PLACEHOLDER} />
      </Row>
      <Row align="center" gap={8}>
        <SkeletonBlock width={LOGO} height={LOGO} radius={LOGO / 2} />
        <SkeletonLine width={EFFORT_PLACEHOLDER} />
      </Row>
    </Row>
  );
}

interface ChatControlsProps {
  host: string | null;
  status: ServerStatus | undefined;
  effort: EffortChoice;
  onPick: (effort: EffortChoice) => void;
}

export function ChatControls({ host, status, effort, onPick }: ChatControlsProps): ReactNode {
  if (host === null) return null;
  if (status === undefined) return <ControlsPlaceholder />;
  return (
    <Row align="center" justify="end" gap={2}>
      {status.state === 'live' ? <ChatModel host={host} /> : null}
      {effortAllowed(status) ? <EffortPicker host={host} effort={effort} onPick={onPick} /> : null}
    </Row>
  );
}

import { Fragment, type ReactNode, useState } from 'react';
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
import { EFFORT_CHOICES, effortAllowed, effortButton, effortItem, effortLabel, effortOf, keepEffort, mainEffortOf, type EffortChoice } from '../../lib/chat-effort.js';
import { chatModelView, mainModelOf, type ChatModelView } from '../../lib/chat-model.js';
import { useConnectionModelsQuery } from '../../lib/model-queries.js';
import { SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

export const controlStyles = StyleSheet.create({ control: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 } });

const MODEL_PLACEHOLDER = 120;
const EFFORT_PLACEHOLDER = 100;
const MODEL_MAX = 260;
const LOGO = 24;
const SMALL_LOGO = 16;

function useModelRead(host: string): UseQueryResult<ModelSettings> {
  const base = baseFromSegment(host);
  return useQuery({ queryKey: ['model', base], queryFn: () => fetchModel(base), staleTime: 30_000, retry: false });
}

function EffortPicker({ host, effort, onPick, small = false }: { host: string; effort: EffortChoice; onPick: (effort: EffortChoice) => void; small?: boolean }): ReactNode {
  const palette = useKitPalette();
  const main = mainEffortOf(useModelRead(host).data);
  const lit = { backgroundColor: hoverColor(palette) };
  const items = EFFORT_CHOICES.map((choice) => ({ label: effortItem(choice, main), selected: choice === effort, onSelect: () => { onPick(choice); } }));
  return (
    <Dropdown label="Choose the effort" align="start" items={items} style={controlStyles.control} hoverStyle={lit}>
      <Icon name="gauge" size={ICON_SIZE.sm} color={palette.sub} />
      <Text size={small ? 'xs' : 'sm'} color="secondary">{small ? effortLabel(effort, main) : effortButton(effort)}</Text>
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

function ModelName({ view, small }: { view: Exclude<ChatModelView, { kind: 'none' }>; small: boolean }): ReactNode {
  const logo = small ? SMALL_LOGO : LOGO;
  if (view.kind === 'pending')
    return (
      <Fragment>
        <SkeletonBlock width={logo} height={logo} radius={logo / 4} />
        <SkeletonLine width={MODEL_PLACEHOLDER} />
      </Fragment>
    );
  return (
    <Fragment>
      <ProviderLogo provider={view.provider === null ? undefined : providerInfo(view.provider)} size={logo} />
      <Text size={small ? 'xs' : 'sm'} color="secondary" numberOfLines={1} style={SHRINK} accessibilityLabel={`Model: ${view.label}`}>{view.label}</Text>
    </Fragment>
  );
}

function ChatModel({ host, small = false }: { host: string; small?: boolean }): ReactNode {
  const view = useChatModel(host);
  if (view.kind === 'none') return null;
  return (
    <Row align="center" gap={8} padding={{ x: 10 }} maxWidth={MODEL_MAX} style={SHRINK}>
      <ModelName view={view} small={small} />
    </Row>
  );
}

function ChatEffortPicker({ chat, host }: { chat: string; host: string }): ReactNode {
  const [effort, setEffort] = useState<EffortChoice>(() => effortOf(chat));
  const pick = (choice: EffortChoice): void => {
    keepEffort(chat, choice);
    setEffort(choice);
  };
  return <EffortPicker host={host} effort={effort} onPick={pick} small />;
}

function ControlsPlaceholder(): ReactNode {
  return (
    <Row align="center" gap={18} padding={{ x: 10 }}>
      <Row align="center" gap={8}>
        <SkeletonBlock width={SMALL_LOGO} height={SMALL_LOGO} radius={SMALL_LOGO / 2} />
        <SkeletonLine width={MODEL_PLACEHOLDER} />
      </Row>
      <Row align="center" gap={8}>
        <SkeletonBlock width={SMALL_LOGO} height={SMALL_LOGO} radius={SMALL_LOGO / 2} />
        <SkeletonLine width={EFFORT_PLACEHOLDER} />
      </Row>
    </Row>
  );
}

export function ChatControls({ chat, host, status }: { chat: string; host: string | null; status: ServerStatus | undefined }): ReactNode {
  if (host === null) return null;
  if (status === undefined) return <ControlsPlaceholder />;
  return (
    <Row align="center" justify="end" gap={2}>
      {status?.state === 'live' ? <ChatModel host={host} small /> : null}
      {effortAllowed(status) ? <ChatEffortPicker key={chat} chat={chat} host={host} /> : null}
    </Row>
  );
}

interface EffortAndModelProps {
  host: string | null;
  status: ServerStatus | undefined;
  effort: EffortChoice;
  onPick: (effort: EffortChoice) => void;
}

export function EffortAndModel({ host, status, effort, onPick }: EffortAndModelProps): ReactNode {
  return (
    <Fragment>
      {host !== null && effortAllowed(status) ? <EffortPicker host={host} effort={effort} onPick={onPick} /> : null}
      {host === null || status?.state !== 'live' ? null : <ChatModel host={host} />}
    </Fragment>
  );
}

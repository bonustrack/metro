import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatModel } from '@metro-labs/core/chat';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ModelMenu } from './ModelMenu.js';
import { MODEL_MAX, ModelName, controlStyles, useModelRead, useRouteModel } from './ModelName.js';
import type { ModelChoice } from '../../lib/chat-choice.js';
import { mainModelOf, pickedModelView, shownModel, type ChatModelView, type PickedView } from '../../lib/chat-model.js';
import { useModelListQuery } from '../../lib/model-queries.js';
import { NO_SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

const PENDING = { kind: 'pending' } as const;
const TRIGGER = StyleSheet.flatten([controlStyles.control, { maxWidth: MODEL_MAX }]);

interface PickerProps {
  host: string;
  pick: ModelChoice;
  onPick: (pick: ModelChoice) => void;
}

function usePicked(host: string, pick: ChatModel): PickedView {
  const read = useModelRead(host);
  const list = useModelListQuery(pick.connection);
  return pickedModelView({ pick, connections: read.data?.connections, failed: read.data === undefined && read.error !== null, options: list.data, optionsSettled: list.data !== undefined || list.error !== null });
}

function PickedName({ host, pick, route, onPick }: PickerProps & { pick: ChatModel; route: ChatModelView }): ReactNode {
  const picked = usePicked(host, pick);
  const gone = picked.kind === 'gone';
  useEffect(() => {
    if (gone) onPick(null);
  }, [gone, onPick]);
  const view = shownModel(route, picked);
  return view.kind === 'none' ? null : <ModelName view={view} />;
}

const routeConnectionOf = (settings: ModelSettings | undefined): string | null => (settings === undefined ? null : (mainModelOf(settings)?.connection?.id ?? null));

export function ModelPicker({ host, pick, onPick }: PickerProps): ReactNode {
  const palette = useKitPalette();
  const read = useModelRead(host);
  const route = useRouteModel(host);
  if (route.kind === 'none' && pick === null) return null;
  const lit = { backgroundColor: hoverColor(palette) };
  const menu = (close: () => void, room: number): ReactNode => (
    <ModelMenu connections={read.data?.connections} failed={read.data === undefined && read.error !== null} pick={pick} route={route.kind === 'shown' ? route.label : null}
      routeConnection={routeConnectionOf(read.data)} room={room} onPick={onPick} close={close} />
  );
  return (
    <Dropdown label="Choose the model for this chat" align="start" style={TRIGGER} hoverStyle={lit} menu={menu} shrink>
      {pick === null ? <ModelName view={route.kind === 'none' ? PENDING : route} /> : <PickedName host={host} pick={pick} route={route} onPick={onPick} />}
      <View style={NO_SHRINK}>
        <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.sub} />
      </View>
    </Dropdown>
  );
}

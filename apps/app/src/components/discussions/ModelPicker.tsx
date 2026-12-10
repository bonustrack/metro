import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Dropdown, type MenuSide } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ModelMenu, type ChoiceFacts } from './ModelMenu.js';
import { ChoicePlaceholder, ModelName, PlaceholderLines, choiceStyles, listSettled, readFailed, useModelRead, useRouteModel } from './ModelName.js';
import { choiceLabel, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import { effortLabel, effortShort, mainEffortOf, type EffortChoice } from '../../lib/chat-effort.js';
import { pickedModelView, shownModel, type PickedView } from '../../lib/chat-model.js';
import { zdrCaveat, zdrCover, zdrTip } from '../../lib/chat-zdr.js';
import { useModelListQuery } from '../../lib/model-queries.js';
import { NO_SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

function usePicked(host: string, pick: ModelChoice): PickedView | null {
  const read = useModelRead(host);
  const list = useModelListQuery(pick?.connection ?? null);
  if (pick === null) return null;
  return pickedModelView({ pick, connections: read.data?.connections, failed: readFailed(read), options: list.data, optionsSettled: listSettled(list) });
}

function useChoiceFacts(host: string, pick: ModelChoice, onModel: (pick: ModelChoice) => void): ChoiceFacts {
  const read = useModelRead(host);
  const route = useRouteModel(host);
  const picked = usePicked(host, pick);
  const gone = picked?.kind === 'gone';
  useEffect(() => {
    if (gone) onModel(null);
  }, [gone, onModel]);
  const live = picked?.kind === 'shown' ? pick : null;
  const shown = picked === null ? route : shownModel(route, picked);
  return { read, shown, live, routeName: route.kind === 'shown' ? route.label : null, zdr: zdrCover(read.data, live), main: mainEffortOf(read.data) };
}

function useRevealed(pending: boolean): boolean {
  const [revealed, setRevealed] = useState(!pending);
  useEffect(() => {
    if (!pending) setRevealed(true);
  }, [pending]);
  return revealed || !pending;
}

function FaceWords({ facts, effort, lit }: { facts: ChoiceFacts; effort: EffortChoice; lit: boolean }): ReactNode {
  if (facts.shown.kind === 'pending') return <PlaceholderLines />;
  return (
    <>
      {facts.shown.kind === 'shown' ? (
        <>
          <ModelName view={facts.shown} tip={zdrTip(facts.zdr)} lit={lit} />
          <Text size="xs" color="secondary" style={NO_SHRINK}>·</Text>
        </>
      ) : null}
      <Text size="xs" color={lit ? 'text' : 'secondary'} numberOfLines={1} style={NO_SHRINK}>{effortShort(effort, facts.main)}</Text>
    </>
  );
}

function Face({ facts, effort, lit }: { facts: ChoiceFacts; effort: EffortChoice; lit: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <>
      <FaceWords facts={facts} effort={effort} lit={lit} />
      <View style={NO_SHRINK}>
        <Icon name="chevronDown" size={ICON_SIZE.sm} color={lit ? palette.link : palette.text} />
      </View>
    </>
  );
}

interface PickerProps {
  host: string;
  mode: 'effort' | 'full';
  scope: ChoiceScope;
  pick: ModelChoice;
  onModel: (pick: ModelChoice) => void;
  effort: EffortChoice;
  onEffort: (effort: EffortChoice) => void;
}

export function ModelPicker({ host, mode, scope, pick, onModel, effort, onEffort }: PickerProps): ReactNode {
  const palette = useKitPalette();
  const shownPick = mode === 'full' ? pick : null;
  const facts = useChoiceFacts(host, shownPick, onModel);
  const revealed = useRevealed(facts.shown.kind === 'pending');
  if (!revealed) return <ChoicePlaceholder />;
  const lit = { backgroundColor: hoverColor(palette) };
  const menu = (close: () => void, room: number, side: MenuSide): ReactNode => (
    <ModelMenu mode={mode} scope={scope} facts={facts} pick={shownPick} effort={effort} room={room} side={side} onModel={onModel} onEffort={onEffort} close={close} />
  );
  return (
    <Dropdown label={choiceLabel(facts.shown, effortLabel(effort, facts.main), zdrCaveat(facts.zdr))} align="end" style={choiceStyles.trigger} hoverStyle={lit} menu={menu} shrink>
      {(on: boolean) => <Face facts={facts} effort={effort} lit={on} />}
    </Dropdown>
  );
}

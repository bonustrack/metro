import { useEffect, useState, type ReactNode } from 'react';
import { chatSentModelOf, type SentModel } from '@metro-labs/core/chat';
import type { ModelSettings, Provider } from '@metro-labs/client/api/model';
import { modelSite } from '@metro-labs/client/api/providers';
import { View } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Dropdown, type MenuSide } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ModelMenu, type ChoiceFacts } from './ModelMenu.js';
import { ModelLogo } from './ModelLogo.js';
import { ChoicePlaceholder, ModelName, PlaceholderLines, choiceStyles, listSettled, useModelRead, useRouteModel, type ModelSource } from './ModelName.js';
import { choiceLabel, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import { effortLabel, effortShort, levelFixed, mainEffortOf, type EffortChoice } from '../../lib/chat-effort.js';
import { mainModelOf, pickedModelView, shownModel, type PickedView } from '../../lib/chat-model.js';
import { chatConnections } from '../../lib/chat-model-menu.js';
import { zdrCaveat, zdrCover, zdrTip } from '../../lib/chat-zdr.js';
import { useModelListQuery } from '../../lib/model-queries.js';
import { NO_SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

function usePicked(source: ModelSource, pick: ModelChoice): PickedView | null {
  const read = useModelRead(source);
  const list = useModelListQuery(pick?.connection ?? null);
  if (pick === null) return null;
  return pickedModelView({ pick, connections: read.data === undefined ? undefined : chatConnections(read.data), failed: read.failed, options: list.data, optionsSettled: listSettled(list) });
}

const routeId = (settings: ModelSettings | undefined): string | null => (settings === undefined ? null : mainModelOf(settings)?.model ?? null);

function providerOf(settings: ModelSettings | undefined, live: ModelChoice): Provider | undefined {
  if (settings === undefined) return undefined;
  return live === null ? mainModelOf(settings)?.connection?.provider : settings.connections.find((c) => c.id === live.connection)?.provider;
}

export function useSentModel(source: ModelSource, pick: ModelChoice): SentModel | null {
  const read = useModelRead(source);
  const route = useRouteModel(source);
  const picked = usePicked(source, pick);
  const shown = picked === null ? route : shownModel(route, picked);
  const live = picked?.kind === 'shown' ? pick : null;
  const id = live === null ? routeId(read.data) : live.model;
  return chatSentModelOf(shown.kind === 'shown' ? { id, name: shown.label, provider: providerOf(read.data, live) } : null);
}

function logoOf(settings: ModelSettings | undefined, live: ModelChoice): string | null {
  if (settings === undefined) return null;
  const model = live === null ? mainModelOf(settings)?.model : live.model;
  return model === undefined ? null : modelSite(model, providerOf(settings, live));
}

function useChoiceFacts(source: ModelSource, pick: ModelChoice, onModel: (pick: ModelChoice) => void): ChoiceFacts {
  const read = useModelRead(source);
  const route = useRouteModel(source);
  const picked = usePicked(source, pick);
  const gone = picked?.kind === 'gone';
  useEffect(() => {
    if (gone) onModel(null);
  }, [gone, onModel]);
  const live = picked?.kind === 'shown' ? pick : null;
  const shown = picked === null ? route : shownModel(route, picked);
  const fixed = levelFixed(providerOf(read.data, live), live === null ? routeId(read.data) : live.model);
  return { read, shown, live, logo: logoOf(read.data, live), routeName: route.kind === 'shown' ? route.label : null, zdr: zdrCover(read.data, live), main: mainEffortOf(read.data), fixed };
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
  const word = <Text size="xs" color={lit ? 'text' : 'secondary'} numberOfLines={1} style={NO_SHRINK}>{effortShort(effort, facts.main)}</Text>;
  if (facts.shown.kind !== 'shown') return word;
  return (
    <>
      <ModelLogo site={facts.logo} name={facts.shown.label} />
      <ModelName view={facts.shown} tip={zdrTip(facts.zdr)} lit={lit} />
      {facts.fixed ? null : (
        <>
          <Text size="xs" color="secondary" style={NO_SHRINK}>·</Text>
          {word}
        </>
      )}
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
  source: ModelSource;
  mode: 'effort' | 'full';
  scope: ChoiceScope;
  pick: ModelChoice;
  onModel: (pick: ModelChoice) => void;
  effort: EffortChoice;
  onEffort: (effort: EffortChoice) => void;
}

export function ModelPicker({ source, mode, scope, pick, onModel, effort, onEffort }: PickerProps): ReactNode {
  const palette = useKitPalette();
  const shownPick = mode === 'full' ? pick : null;
  const facts = useChoiceFacts(source, shownPick, onModel);
  const revealed = useRevealed(facts.shown.kind === 'pending');
  if (!revealed) return <ChoicePlaceholder />;
  const lit = { backgroundColor: hoverColor(palette) };
  const menu = (close: () => void, room: number, side: MenuSide): ReactNode => (
    <ModelMenu mode={mode} scope={scope} facts={facts} pick={shownPick} effort={effort} room={room} side={side} onModel={onModel} onEffort={onEffort} close={close} />
  );
  return (
    <Dropdown label={choiceLabel(facts.shown, facts.fixed ? null : effortLabel(effort, facts.main), zdrCaveat(facts.zdr))} align="end" style={choiceStyles.trigger} hoverStyle={lit} menu={menu} shrink>
      {(on: boolean) => <Face facts={facts} effort={effort} lit={on} />}
    </Dropdown>
  );
}

import { useEffect, useState, type ReactNode } from 'react';
import { chatSentModelOf, type SentModel } from '@metro-labs/core/chat';
import type { ModelSettings, Provider } from '@metro-labs/client/api/model';
import { modelSite } from '@metro-labs/client/api/providers';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { DropdownMenuSheet } from '@stage-labs/kit/react-native/menu';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { BarPortal } from '../shell/BarSlot.js';
import { useModelPane } from '../shell/ModelPane.js';
import { useDropdownTrigger } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ModelMenu, type ChoiceFacts } from './ModelMenu.js';
import { ModelLogo } from './ModelLogo.js';
import { ChoicePlaceholder, ModelName, PlaceholderLines, choiceStyles, listSettled, useModelRead, useRouteModel, type ModelSource } from './ModelName.js';
import { choiceLabel, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import { effortLabel, effortShort, modelEffort, mainEffortOf, type EffortChoice } from '../../lib/chat-effort.js';
import { mainModelOf, pickedModelView, shownModel, type ChatModelView, type PickedView } from '../../lib/chat-model.js';
import { connectionProvider, runtimeOf, switchWords, type ChatRuntime } from '../../lib/chat-last-model.js';
import { chatConnections } from '../../lib/chat-model-menu.js';
import { zdrCaveat, zdrCover, zdrTip } from '../../lib/chat-zdr.js';
import { useModelListQuery } from '../../lib/model-queries.js';
import { useModelShortcut } from '../../lib/menu-keys.js';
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

function connectionOf(settings: ModelSettings | undefined, live: ModelChoice): string | undefined {
  if (live !== null) return live.connection;
  return settings === undefined ? undefined : mainModelOf(settings)?.connection?.id;
}

export function useSentModel(source: ModelSource, pick: ModelChoice): SentModel | null {
  const read = useModelRead(source);
  const route = useRouteModel(source);
  const picked = usePicked(source, pick);
  const shown = picked === null ? route : shownModel(route, picked);
  const live = picked?.kind === 'shown' ? pick : null;
  const id = live === null ? routeId(read.data) : live.model;
  return chatSentModelOf(shown.kind === 'shown' ? { id, name: shown.label, provider: providerOf(read.data, live), connection: connectionOf(read.data, live) } : null);
}

function logoOf(settings: ModelSettings | undefined, live: ModelChoice): string | null {
  if (settings === undefined) return null;
  const model = live === null ? mainModelOf(settings)?.model : live.model;
  return model === undefined ? null : modelSite(model, providerOf(settings, live));
}

const PENDING_VIEW: ChatModelView = { kind: 'pending' };

function switchesOf(settings: ModelSettings | undefined, from: ChatRuntime | null): (account: string) => string | null {
  if (settings === undefined || from === null) return () => null;
  return (account) => switchWords(from, runtimeOf(connectionProvider(settings, account), settings.runner));
}

interface FactsInput {
  effort: EffortChoice;
  source: ModelSource;
  pick: ModelChoice;
  pending: boolean;
  from: ChatRuntime | null;
  onModel: (pick: ModelChoice) => void;
}

function useChoiceFacts({ source, effort, pick, pending, from, onModel }: FactsInput): ChoiceFacts {
  const read = useModelRead(source);
  const route = useRouteModel(source);
  const picked = usePicked(source, pick);
  const gone = picked?.kind === 'gone' && !pending;
  useEffect(() => {
    if (gone) onModel(null);
  }, [gone, onModel]);
  const live = picked?.kind === 'shown' ? pick : null;
  const shown = picked === null ? route : shownModel(route, picked);
  const reasoning = modelEffort(providerOf(read.data, live), live === null ? routeId(read.data) : live.model, effort, mainEffortOf(read.data));
  const base = { read, live, logo: logoOf(read.data, live), routeName: route.kind === 'shown' ? route.label : null, zdr: zdrCover(read.data, live), ...reasoning };
  return { ...base, shown: pending ? PENDING_VIEW : shown, switchOf: switchesOf(read.data, from) };
}

function useRevealed(pending: boolean): boolean {
  const [revealed, setRevealed] = useState(!pending);
  useEffect(() => {
    if (!pending) setRevealed(true);
  }, [pending]);
  return revealed || !pending;
}

function FaceWords({ facts, lit }: { facts: ChoiceFacts; lit: boolean }): ReactNode {
  if (facts.shown.kind === 'pending') return <PlaceholderLines />;
  const word = <Text size="xs" color={lit ? 'text' : 'secondary'} numberOfLines={1} style={NO_SHRINK}>{effortShort(facts.value, facts.main)}</Text>;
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

function Face({ facts, lit }: { facts: ChoiceFacts; lit: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <>
      <FaceWords facts={facts} lit={lit} />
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
  pending: boolean;
  from: ChatRuntime | null;
  onModel: (pick: ModelChoice) => void;
  effort: EffortChoice;
  onEffort: (effort: EffortChoice) => void;
}

function ModelSheet({ children, close }: { children: ReactNode; close: () => void }): ReactNode {
  const { height } = useWindowDimensions();
  const palette = useKitPalette();
  return (
    <DropdownMenuSheet open onClose={close} background={palette.bg} avoidKeyboard>
      <Column height={Math.min(580, Math.round(height * 0.84))}>{children}</Column>
    </DropdownMenuSheet>
  );
}

function PickerButton({ mode, scope, onModel, onEffort, facts, pick }: Pick<PickerProps, 'mode' | 'scope' | 'onModel' | 'onEffort' | 'pick'> & { facts: ChoiceFacts }): ReactNode {
  const palette = useKitPalette();
  const pane = useModelPane();
  const [sheet, setSheet] = useState(false);
  const { open, show, node } = pane ?? { open: sheet, show: setSheet, node: null };
  const { press: trigger, hover, lit } = useDropdownTrigger(open);
  const close = (): void => { show(false); };
  const toggle = (): void => { show(!open); };
  useModelShortcut(toggle, open);
  useEffect(() => () => { show(false); }, [show]);
  const active = { backgroundColor: hoverColor(palette) };
  const label = choiceLabel(facts.shown, facts.fixed ? null : effortLabel(facts.value, facts.main), zdrCaveat(facts.zdr));
  const menu = <ModelMenu mode={mode} scope={scope} facts={facts} pick={pick} onModel={onModel} onEffort={onEffort} close={close} />;
  return (
    <>
      <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={label} aria-expanded={open} onPress={toggle} style={[choiceStyles.trigger, lit && active]} {...hover}>
        <Face facts={facts} lit={lit} />
      </Pressable>
      {!open ? null : node === null ? <ModelSheet close={close}>{menu}</ModelSheet> : <BarPortal content={menu} node={node} />}
    </>
  );
}

export function ModelPicker({ source, mode, scope, pick, pending, from, onModel, effort, onEffort }: PickerProps): ReactNode {
  const full = mode === 'full';
  const shownPick = full ? pick : null;
  const facts = useChoiceFacts({ source, effort, pick: shownPick, pending: full && pending, from: full ? from : null, onModel });
  const revealed = useRevealed(facts.shown.kind === 'pending');
  if (!revealed) return <ChoicePlaceholder />;
  return <PickerButton key={source.agent} mode={mode} scope={scope} facts={facts} pick={shownPick} onModel={onModel} onEffort={onEffort} />;
}

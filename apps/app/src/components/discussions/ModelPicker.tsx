import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { DROPDOWN_MENU, DropdownMenuItem, DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatModel } from '@metro-labs/core/chat';
import { providerInfo } from '@metro-labs/client/api/providers';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ProviderLogo } from '../ProviderLogo.js';
import { SkeletonBlock, SkeletonLine } from '../ui/RowsSkeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { LOGO, MODEL_MAX, ModelName, controlStyles, useRouteModel } from './ModelName.js';
import type { ModelChoice } from '../../lib/chat-choice.js';
import { pickedModelView, shownModel, type ChatModelView, type PickedView } from '../../lib/chat-model.js';
import { defaultItem, modelMenu, usableAccounts, type MenuGroup, type ModelMenu } from '../../lib/chat-model-menu.js';
import { useIsNarrow } from '../../lib/media.js';
import { useModelLists } from '../../lib/model-lists.js';
import { useModelListQuery, useOrgModelsQuery } from '../../lib/model-queries.js';
import { GROW, SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

const MENU_WIDTH = 320;
const ROW_PLACEHOLDERS = [140, 110];
const PAD = { x: DROPDOWN_MENU.itemPadX, y: DROPDOWN_MENU.itemPadY } as const;
const HEAD_PAD = { x: DROPDOWN_MENU.itemPadX, top: 10, bottom: 4 } as const;
const PENDING = { kind: 'pending' } as const;
const TRIGGER = StyleSheet.flatten([controlStyles.control, { maxWidth: MODEL_MAX }]);

interface PickerProps {
  host: string;
  pick: ModelChoice;
  onPick: (pick: ModelChoice) => void;
}

function usePicked(pick: ChatModel): PickedView {
  const org = useOrgModelsQuery();
  const list = useModelListQuery(pick.connection);
  return pickedModelView({ pick, connections: org.data?.connections, orgFailed: org.data === undefined && org.error !== null, options: list.data, optionsSettled: list.data !== undefined || list.error !== null });
}

function PickedName({ pick, route, onPick }: { pick: ChatModel; route: ChatModelView; onPick: (pick: ModelChoice) => void }): ReactNode {
  const picked = usePicked(pick);
  const gone = picked.kind === 'gone';
  useEffect(() => {
    if (gone) onPick(null);
  }, [gone, onPick]);
  const view = shownModel(route, picked);
  return view.kind === 'none' ? null : <ModelName view={view} />;
}

function Line({ text, tone = 'secondary' }: { text: string; tone?: 'secondary' | 'danger' }): ReactNode {
  return (
    <Row padding={PAD}>
      <Text size="sm" color={tone}>{text}</Text>
    </Row>
  );
}

function Placeholders(): ReactNode {
  return ROW_PLACEHOLDERS.map((width) => (
    <Row key={width} padding={PAD}>
      <SkeletonLine width={width} />
    </Row>
  ));
}

function GroupHead({ group }: { group: Pick<MenuGroup, 'provider' | 'label'> }): ReactNode {
  return (
    <Row align="center" gap={8} padding={HEAD_PAD}>
      <ProviderLogo provider={providerInfo(group.provider)} size={LOGO} />
      <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK}>{group.label}</Text>
    </Row>
  );
}

function Group({ group, choose }: { group: MenuGroup; choose: (pick: ModelChoice) => void }): ReactNode {
  return (
    <Fragment>
      <GroupHead group={group} />
      {group.kind === 'loading' ? <Placeholders /> : null}
      {group.kind === 'failed' ? <Line text={`Could not list the models of ${group.label}.`} tone="danger" /> : null}
      {group.kind === 'models' && group.rows.length === 0 ? <Line text="No model is listed." /> : null}
      {group.kind === 'models' ? group.rows.map((row) => <DropdownMenuItem key={row.id} label={row.name} selected={row.selected} onPress={() => { choose({ connection: group.id, model: row.id }); }} />) : null}
    </Fragment>
  );
}

function Groups({ menu, choose }: { menu: ModelMenu; choose: (pick: ModelChoice) => void }): ReactNode {
  if (menu.state === 'failed') return <Line text="Could not read the organization's models." tone="danger" />;
  if (menu.state === 'loading')
    return (
      <Fragment>
        <Row align="center" gap={8} padding={HEAD_PAD}>
          <SkeletonBlock width={LOGO} height={LOGO} radius={LOGO / 4} />
          <SkeletonLine width={90} />
        </Row>
        <Placeholders />
      </Fragment>
    );
  if (menu.noMatch) return <Line text="No model matches your search." />;
  if (menu.groups.length === 0) return <Line text="No other account is connected on the Gateway page." />;
  return menu.groups.map((group) => <Group key={group.id} group={group} choose={choose} />);
}

function Search({ query, onQuery }: { query: string; onQuery: (query: string) => void }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <Row padding={{ x: 8, top: 4, bottom: 4 }}>
      <TextField name="chat-model-search" value={query} placeholder="Search models" size="sm" autoFocus={!narrow} onChangeText={onQuery} style={GROW}
        inputProps={{ ...SEARCH_INPUT_PROPS, autoCapitalize: 'none', autoCorrect: false, spellCheck: false }} />
    </Row>
  );
}

function MenuBody({ pick, route, onPick, close }: { pick: ModelChoice; route: ChatModelView; onPick: (pick: ModelChoice) => void; close: () => void }): ReactNode {
  const narrow = useIsNarrow();
  const [query, setQuery] = useState('');
  const org = useOrgModelsQuery();
  const accounts = usableAccounts(org.data?.connections ?? []);
  const lists = useModelLists(accounts.map((account) => account.id));
  const menu = modelMenu({ connections: org.data?.connections, orgFailed: org.data === undefined && org.error !== null, lists, pick, query });
  const choose = (next: ModelChoice): void => {
    close();
    onPick(next);
  };
  return (
    <Column width={narrow ? '100%' : MENU_WIDTH}>
      <DropdownMenuItem label={defaultItem(route.kind === 'shown' ? route.label : null)} selected={pick === null} onPress={() => { choose(null); }} />
      <DropdownMenuSeparator />
      {menu.state === 'ready' && menu.searchable ? <Search query={query} onQuery={setQuery} /> : null}
      <Groups menu={menu} choose={choose} />
    </Column>
  );
}

export function ModelPicker({ host, pick, onPick }: PickerProps): ReactNode {
  const palette = useKitPalette();
  const route = useRouteModel(host);
  if (route.kind === 'none' && pick === null) return null;
  const lit = { backgroundColor: hoverColor(palette) };
  return (
    <Dropdown label="Choose the model for this chat" align="start" style={TRIGGER} hoverStyle={lit}
      menu={(close) => <MenuBody pick={pick} route={route} onPick={onPick} close={close} />}>
      {pick === null ? <ModelName view={route.kind === 'none' ? PENDING : route} /> : <PickedName pick={pick} route={route} onPick={onPick} />}
      <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.sub} />
    </Dropdown>
  );
}

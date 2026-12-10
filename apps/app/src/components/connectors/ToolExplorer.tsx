import { type ReactNode, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ConnectorTool } from '@metro-labs/client/api/connectors';
import { groupAccess, stricterAccess, type Access, type ToolGroup, type ToolPolicy } from '@metro-labs/client/api/policy';
import type { OrgConnector } from '@metro-labs/client/api/org-connectors';
import { Icon } from '../Icon.js';
import { ErrorState } from '../ui/ErrorState.js';
import { PermissionControl, PermissionControlSkeleton } from '../ui/PermissionControl.js';
import { Skeleton, SkeletonText, type SkeletonWidth } from '../ui/Skeleton.js';
import { Wide } from '../ui/Layout.js';
import { side } from '../ui/edges.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ToolRow, ToolRowSkeleton, type StricterName } from './ToolRow.js';
import { ToolsSignIn } from './ToolsSignIn.js';
import { toolsNeedSignIn } from '../org-connector-status.js';
import {
  FILTER_WORD, TOOL_GROUPS, visibleFilters, explorerTools, filterCounts, filterTools, groupChoice, groupFloor, isChanged, stricterAgents, toolChoice, toolFloor,
  withGroupChoice, withToolChoice, type ExplorerTool, type RuleScope, type ToolFilter,
} from '../../lib/connector-rules.js';
import { useOrgConnectorToolsQuery } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';
import { selectedColor, shapeColor } from '../../lib/theme.js';
import { useIsNarrow } from '../../lib/media.js';
import type { PermissionChoice } from '../../lib/permission-words.js';

const styles = StyleSheet.create({ search: { flex: 1, minWidth: 220, maxWidth: 470, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: 12 }, field: { flex: 1, minWidth: 0, backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0, paddingHorizontal: 0, paddingVertical: 0 }, chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 } });

const GROUP_TITLE: Record<ToolGroup, string> = { read: 'Read', write: 'Write' };
const GROUP_NOTE: Record<ToolGroup, string> = { read: 'Look things up. Changes nothing.', write: 'Create, change, send or delete.' };
const EXPLORER_GAP = 24;
const GROUPS_GAP = 28;

interface ToolPending {
  title: number;
  name: number;
  description: SkeletonWidth;
}

const COUNT_PENDING = 15;
const GROUP_COUNT_PENDING = 24;
const GROUP_TOOLS_SAMPLE = 12;
const TITLE_SPACE = 4;
const CHIP_FILTERS: readonly ToolFilter[] = ['all', ...TOOL_GROUPS];
const CHANGED_CHIPS: readonly ToolFilter[] = [...CHIP_FILTERS, 'changed'];
const TOOLS_PENDING: Record<ToolGroup, readonly ToolPending[]> = {
  read: [{ title: 104, name: 78, description: '92%' }, { title: 76, name: 56, description: '68%' }, { title: 84, name: 66, description: '100%' }],
  write: [{ title: 92, name: 70, description: '76%' }, { title: 88, name: 64, description: '100%' }, { title: 100, name: 82, description: '58%' }],
};

const groupNote = (group: ToolGroup, total: number): string => `${GROUP_NOTE[group]} Setting it sets all ${String(total)} ${total === 1 ? 'tool' : 'tools'}.`;

const ruledTool = (name: string, group: ToolGroup): ExplorerTool => ({ name, title: name, description: '', readOnly: group === 'read', destructive: false, openWorld: false, inputSchema: null, group, listed: true });

const groupChanged = (scope: RuleScope, group: ToolGroup): boolean => {
  const floor: Access = scope.organization === undefined ? 'allow' : groupAccess(scope.organization, group);
  return stricterAccess(floor, groupAccess(scope.policy, group)) !== floor;
};

const toolChanged = (scope: RuleScope, name: string): boolean => TOOL_GROUPS.every((group) => isChanged(scope, ruledTool(name, group)));

const changedKnown = (scope: RuleScope | undefined): boolean =>
  scope !== undefined && (TOOL_GROUPS.some((group) => groupChanged(scope, group)) || Object.keys(scope.policy.tools ?? {}).some((name) => toolChanged(scope, name)));

export interface NamedPolicy {
  id: string;
  name: string;
  policy: ToolPolicy;
}

interface ExplorerProps {
  connector: OrgConnector;
  scope: RuleScope;
  editable: boolean;
  save: (next: ToolPolicy) => Promise<unknown>;
  agents?: NamedPolicy[];
}

function useDraft(save: (next: ToolPolicy) => Promise<unknown>): { draft: ToolPolicy | null; busy: boolean; error: string | null; apply: (next: ToolPolicy) => void } {
  const [draft, setDraft] = useState<ToolPolicy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const apply = (next: ToolPolicy): void => {
    if (pending.current) return;
    pending.current = true;
    setDraft(next);
    setError(null);
    save(next)
      .catch((err: unknown) => { setError(queryError(err, 'Could not save the rule.')); })
      .finally(() => { pending.current = false; setDraft(null); });
  };
  return { draft, busy: draft !== null, error, apply };
}

const chipFrame = (palette: KitPalette, on: boolean): ViewStyle => StyleSheet.flatten([styles.chip, on ? { backgroundColor: selectedColor(palette) } : null]);

function ChipsFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row gap={4} wrap>
      {children}
    </Row>
  );
}

function Chips({ value, counts, onChange }: { value: ToolFilter; counts: Record<ToolFilter, number>; onChange: (filter: ToolFilter) => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <ChipsFrame>
      {visibleFilters(counts, value).map((filter) => {
        const on = filter === value;
        return (
          <Pressable key={filter} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => { onChange(filter); }} style={chipFrame(palette, on)}>
            <Text size="md" color={on ? undefined : 'secondary'}>{FILTER_WORD[filter]}</Text>
            <Text size="md" color="secondary">{String(counts[filter])}</Text>
          </Pressable>
        );
      })}
    </ChipsFrame>
  );
}

function GroupHead({ title, note, control }: { title: ReactNode; note: ReactNode; control: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" justify="spaceBetween" gap={16} padding={{ y: 14 }} border={{ bottom: side(palette.border) }}>
      <Column weight={1} minWidth={0} gap={2}>
        {title}
        {note}
      </Column>
      {control}
    </Row>
  );
}

interface GroupProps {
  group: ToolGroup;
  all: ExplorerTool[];
  shown: ExplorerTool[];
  scope: RuleScope;
  disabled: boolean;
  onGroup: (group: ToolGroup, choice: PermissionChoice) => void;
  row: (tool: ExplorerTool) => ReactNode;
}

function ToolGroupRows({ group, all, shown, scope, disabled, onGroup, row }: GroupProps): ReactNode {
  const total = all.filter((tool) => tool.group === group).length;
  const note = groupNote(group, total);
  const title = (
    <Text size="md" fontWeight="semibold">
      {GROUP_TITLE[group]} <Text size="md" color="secondary">{`(${String(total)})`}</Text>
    </Text>
  );
  const control = <PermissionControl label={`${GROUP_TITLE[group]} tools`} value={groupChoice(scope, all, group)} atLeast={groupFloor(scope, all, group)} disabled={disabled} onChange={(choice) => { onGroup(group, choice); }} />;
  return (
    <Column>
      <GroupHead title={title} note={<Text size="xs" color="secondary">{note}</Text>} control={control} />
      {shown.map(row)}
    </Column>
  );
}

function stricterOf(scope: RuleScope, agents: NamedPolicy[] | undefined, tool: ExplorerTool): StricterName[] {
  if (agents === undefined || scope.organization !== undefined) return [];
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));
  return stricterAgents(scope.policy, agents, tool).map((agent) => ({ name: names.get(agent.id) ?? agent.id, choice: agent.choice }));
}

function ToolbarFrame({ children }: { children: ReactNode }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <Row gap={narrow ? 12 : 16} align="center" wrap>
      {children}
    </Row>
  );
}

function Toolbar({ query, setQuery, filter, setFilter, counts }: { query: string; setQuery: (q: string) => void; filter: ToolFilter; setFilter: (f: ToolFilter) => void; counts: Record<ToolFilter, number> }): ReactNode {
  const palette = useKitPalette();
  return (
    <ToolbarFrame>
      <Column style={StyleSheet.flatten([styles.search, { backgroundColor: palette.border }])}>
        <Icon name="search" size={ICON_SIZE.md} color={palette.sub} />
        <TextField value={query} placeholder={`Search ${String(counts.all)} ${counts.all === 1 ? 'tool' : 'tools'}`} onChangeText={setQuery} style={styles.field}
          inputProps={{ ...SEARCH_INPUT_PROPS, accessibilityLabel: 'Search tools', autoCapitalize: 'none', autoCorrect: false }} />
      </Column>
      <Chips value={filter} counts={counts} onChange={setFilter} />
    </ToolbarFrame>
  );
}

interface NotesProps {
  refreshError: Error | null;
  saveError: string | null;
  editable: boolean;
  total: number;
  shown: number;
  query: string;
}

function emptyText(total: number, shown: number, query: string): string | null {
  if (total === 0) return 'The service lists no tools yet.';
  if (shown > 0) return null;
  return query.trim() === '' ? 'No tool here.' : `No tool matches “${query.trim()}”.`;
}

function MemberNote(): ReactNode {
  return <Text size="xs" color="secondary">Only an admin of the organization can change these rules.</Text>;
}

function Notes({ refreshError, saveError, editable, total, shown, query }: NotesProps): ReactNode {
  const empty = emptyText(total, shown, query);
  return (
    <>
      {refreshError === null ? null : <Text size="xs" color="secondary">{`${queryError(refreshError, 'Could not refresh the tools.')} This is the last list.`}</Text>}
      {saveError === null ? null : <Text size="xs" color="danger">{saveError}</Text>}
      {editable ? null : <MemberNote />}
      {empty === null ? null : <Text size="md" color="secondary">{empty}</Text>}
    </>
  );
}

function ChipsSkeleton({ changed }: { changed: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <ChipsFrame>
      {(changed ? CHANGED_CHIPS : CHIP_FILTERS).map((filter) => (
        <View key={filter} style={chipFrame(palette, filter === 'all')}>
          <Text size="md" color={filter === 'all' ? undefined : 'secondary'}>{FILTER_WORD[filter]}</Text>
          <SkeletonText size="md" width={COUNT_PENDING} />
        </View>
      ))}
    </ChipsFrame>
  );
}

function GroupSkeleton({ group }: { group: ToolGroup }): ReactNode {
  const note = <SkeletonText size="xs" sample={groupNote(group, GROUP_TOOLS_SAMPLE)} />;
  const title = (
    <Row align="center" gap={TITLE_SPACE}>
      <Text size="md" fontWeight="semibold">{GROUP_TITLE[group]}</Text>
      <SkeletonText size="md" width={GROUP_COUNT_PENDING} />
    </Row>
  );
  return (
    <Column>
      <GroupHead title={title} note={note} control={<PermissionControlSkeleton />} />
      {TOOLS_PENDING[group].map((tool) => (
        <ToolRowSkeleton key={tool.title} title={tool.title} name={tool.name} description={tool.description} />
      ))}
    </Column>
  );
}

export function ToolExplorerSkeleton({ editable, scope }: { editable?: boolean | undefined; scope?: RuleScope | undefined }): ReactNode {
  const search = StyleSheet.flatten([styles.search, { backgroundColor: shapeColor(useKitPalette()) }]);
  return (
    <Skeleton>
      <Wide gap={EXPLORER_GAP}>
        <ToolbarFrame>
          <Column style={search} />
          <ChipsSkeleton changed={changedKnown(scope)} />
        </ToolbarFrame>
        {editable === false ? <MemberNote /> : null}
        <Column gap={GROUPS_GAP}>
          {TOOL_GROUPS.map((group) => (
            <GroupSkeleton key={group} group={group} />
          ))}
        </Column>
      </Wide>
    </Skeleton>
  );
}

export function ToolExplorer(props: ExplorerProps): ReactNode {
  const tools = useOrgConnectorToolsQuery(props.connector);
  if (toolsNeedSignIn(props.connector, tools.error)) return <ToolsSignIn connector={props.connector} admin={props.editable} />;
  if (tools.data === undefined && tools.error !== null)
    return <ErrorState title="Could not list the tools" text={`${queryError(tools.error, 'The service did not answer.')} Saved rules are kept.`} onRetry={tools.refetch} />;
  if (tools.data === undefined) return <ToolExplorerSkeleton editable={props.editable} scope={props.scope} />;
  return <Explorer {...props} list={tools.data} refreshError={tools.error} />;
}

function Explorer({ scope, editable, save, agents, list, refreshError }: ExplorerProps & { list: ConnectorTool[]; refreshError: Error | null }): ReactNode {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ToolFilter>('all');
  const saving = useDraft(save);
  const shownScope: RuleScope = { ...scope, policy: saving.draft ?? scope.policy };
  const all = explorerTools(list, [scope.policy, ...(scope.organization === undefined ? [] : [scope.organization])]);
  const shown = filterTools(all, shownScope, filter, query);
  const disabled = !editable || saving.busy;
  const row = (tool: ExplorerTool): ReactNode => (
    <ToolRow key={tool.name} tool={tool} choice={toolChoice(shownScope, tool)} floor={toolFloor(shownScope, tool)} stricter={stricterOf(shownScope, agents, tool)} disabled={disabled}
      onChange={(choice) => { saving.apply(withToolChoice(shownScope, tool, choice)); }} />
  );
  return (
    <Wide gap={EXPLORER_GAP}>
      <Toolbar query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} counts={filterCounts(all, shownScope)} />
      <Notes refreshError={refreshError} saveError={saving.error} editable={editable} total={all.length} shown={shown.length} query={query} />
      <Column gap={GROUPS_GAP}>
        {TOOL_GROUPS.map((group) => {
          const members = shown.filter((tool) => tool.group === group);
          return members.length === 0 ? null : (
            <ToolGroupRows key={group} group={group} all={all} shown={members} scope={shownScope} disabled={disabled}
              onGroup={(target, choice) => { saving.apply(withGroupChoice(shownScope, all, target, choice)); }} row={row} />
          );
        })}
      </Column>
    </Wide>
  );
}

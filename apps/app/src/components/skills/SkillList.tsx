import { type ReactNode, useState } from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { activeAccount } from '@metro-labs/client/auth/account';
import { createOrgSkill, type SkillList, type SkillRow } from '@metro-labs/client/api/org-skills';
import type { Server } from '@metro-labs/client/api/servers';
import type { SkillsUsage as Usage, UsageDays } from '@metro-labs/client/api/skill-usage';
import { routeHash } from '@metro-labs/client/route';
import { NameModal } from '../NameModal.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups, Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { Readable } from '../ui/Layout.js';
import { ListPaneRow } from '../ui/ListPaneRow.js';
import { PageHeader } from '../ui/PageHeader.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { RoundButton } from '../ui/RoundButton.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ListPane } from '../shell/ListPane.js';
import { TabRoot } from '../shell/TabRoot.js';
import { SkillMark } from './SkillMark.js';
import { SkillsMore } from './SkillsMore.js';
import { SkillsUsage } from './SkillsUsage.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { refreshSkills, useOrgSkillsQuery, useSkillsUsageQuery } from '../../lib/org-skill-queries.js';
import { queryError, useOrganizationsQuery, useServersQuery } from '../../lib/queries.js';
import { copyOffered } from '../../lib/skill-copy.js';
import { skillNameProblem } from '../../lib/skill-words.js';
import { LIST_DAYS, rowLine } from '../../lib/skill-usage.js';
import { useDocumentTitle } from '../../lib/title.js';

const EMPTY = 'A skill teaches agents how to do a task your way. Give it to the agents that need it.';
const HOME_HINT = "How your agents use the organization's skills.";

export const isSkillAdmin = (): boolean => activeAccount()?.role === 'admin';

interface RowLine {
  line: string | undefined;
  pending: boolean;
}

function useRowLines(): (skill: SkillRow) => RowLine {
  const usage = useSkillsUsageQuery(LIST_DAYS);
  const data = usage.data;
  if (data === undefined) return () => ({ line: undefined, pending: usage.error === null });
  return (skill) => ({ line: rowLine(data.skills.find((one) => one.id === skill.id), data.days), pending: false });
}

function NoSkills({ onNew }: { onNew: () => void }): ReactNode {
  return <StateBlock icon="book" title="No skill yet" text={EMPTY} action={isSkillAdmin() ? { label: 'New skill', primary: true, onPress: onNew } : undefined} />;
}

function Failed({ error, refetch }: Pick<UseQueryResult<SkillList>, 'error' | 'refetch'>): ReactNode {
  return <ErrorState title="Could not load the skills" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
}

function PaneBody({ selected }: { selected: string | null }): ReactNode {
  const { data, error, refetch } = useOrgSkillsQuery();
  const lineOf = useRowLines();
  if (data === undefined && error !== null)
    return (
      <Column padding={{ x: PANE_GUTTER, top: 12 }}>
        <Failed error={error} refetch={refetch} />
      </Column>
    );
  if (data === undefined) return <RowsSkeleton rows={3} pane leading={false} />;
  if (data.skills.length === 0)
    return (
      <Column padding={{ x: PANE_GUTTER, top: 12 }}>
        <Text size="xs" color="secondary">No skill yet.</Text>
      </Column>
    );
  return (
    <Column>
      {data.skills.map((skill) => {
        const row = lineOf(skill);
        return <ListPaneRow key={skill.id} title={skill.name} line={row.line} linePending={row.pending} selected={skill.id === selected} href={routeHash({ kind: 'org-skill', id: skill.id })} />;
      })}
    </Column>
  );
}

interface Home {
  list: UseQueryResult<SkillList>;
  copy: boolean | null;
  usage: UseQueryResult<Usage>;
  servers: readonly Server[] | undefined;
  days: UsageDays;
  setDays: (days: UsageDays) => void;
  settled: boolean;
}

function useHome(): Home {
  const list = useOrgSkillsQuery();
  const organizations = useOrganizationsQuery();
  const servers = useServersQuery();
  const [days, setDays] = useState<UsageDays>(LIST_DAYS);
  const usage = useSkillsUsageQuery(days);
  const copy = copyOffered(isSkillAdmin(), organizations, activeAccount()?.organization ?? null);
  const settled = (usage.data !== undefined || usage.error !== null) && (servers.data !== undefined || servers.error !== null);
  return { list, copy, usage, servers: servers.data, days, setDays, settled };
}

function Overview({ home, list }: { home: Home; list: SkillList }): ReactNode {
  return (
    <>
      {list.skills.length === 0 ? null : <SkillsUsage query={home.usage} servers={home.servers} days={home.days} onDays={home.setDays} />}
      <SkillsMore list={list} copy={home.copy === true} admin={isSkillAdmin()} />
    </>
  );
}

function PhoneBody({ onNew }: { onNew: () => void }): ReactNode {
  const home = useHome();
  const lineOf = useRowLines();
  const list = home.list.data;
  if (list === undefined && home.list.error !== null) return <Failed error={home.list.error} refetch={home.list.refetch} />;
  if (list === undefined || home.copy === null) return <RowsSkeleton rows={3} trailing={false} />;
  const rows = list.skills.map((skill) => {
    const row = lineOf(skill);
    return <Item key={skill.id} title={skill.name} subtitle={row.line} subtitlePending={row.pending} leading={<SkillMark skill={skill} />} href={routeHash({ kind: 'org-skill', id: skill.id })} />;
  });
  return (
    <Groups>
      {list.skills.length === 0 ? <NoSkills onNew={onNew} /> : <Rows>{rows}</Rows>}
      {home.settled || list.skills.length === 0 ? <Overview home={home} list={list} /> : <RowsSkeleton rows={4} leading={false} trailing={false} />}
    </Groups>
  );
}

function NewSkillModal({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  return (
    <NameModal
      title="New skill"
      action="Create"
      placeholder="write-as-less"
      text="Name it after the task it teaches. You write its instructions next."
      failure="Could not create the skill."
      open={open}
      onClose={onClose}
      onSubmit={async (name) => {
        const problem = skillNameProblem(name);
        if (problem !== null) throw new Error(problem);
        const made = await createOrgSkill(name.trim());
        await refreshSkills(client);
        go({ kind: 'org-skill', id: made.id });
      }}
    />
  );
}

function useNaming(): { onNew: () => void; modal: ReactNode } {
  const [naming, setNaming] = useState(false);
  return { onNew: () => { setNaming(true); }, modal: <NewSkillModal key={String(naming)} open={naming} onClose={() => { setNaming(false); }} /> };
}

export function OrgSkillList({ pane, selected = null }: { pane: boolean; selected?: string | null }): ReactNode {
  const scope = useConnectorScope();
  const { onNew, modal } = useNaming();
  const action = isSkillAdmin() ? <RoundButton label="New skill" icon="plus" onPress={onNew} /> : undefined;
  if (pane)
    return (
      <ListPane title="Skills" action={action}>
        <PaneBody key={scope} selected={selected} />
        {modal}
      </ListPane>
    );
  return <SkillsRoot action={action} body={<PhoneBody key={scope} onNew={onNew} />} modal={modal} />;
}

function SkillsRoot({ action, body, modal }: { action: ReactNode; body: ReactNode; modal: ReactNode }): ReactNode {
  useDocumentTitle('Skills');
  return (
    <TabRoot title="Skills" action={action}>
      {body}
      {modal}
    </TabRoot>
  );
}

export function SkillsLink(): ReactNode {
  return (
    <Group>
      <Item title="Skills" subtitle="What agents know how to do, given to the agents that need it" leading={<SkillMark skill={{ origin: 'page' }} />} href={routeHash({ kind: 'org-skills' })} />
    </Group>
  );
}

function HomeBody(): ReactNode {
  const home = useHome();
  const { onNew, modal } = useNaming();
  const list = home.list.data;
  if (list === undefined && home.list.error !== null) return <Failed error={home.list.error} refetch={home.list.refetch} />;
  if (list === undefined || home.copy === null || (list.skills.length > 0 && !home.settled)) return <RowsSkeleton rows={4} leading={false} trailing={false} />;
  return (
    <>
      <Groups>
        {list.skills.length === 0 ? <NoSkills onNew={onNew} /> : null}
        <Overview home={home} list={list} />
      </Groups>
      {modal}
    </>
  );
}

export function SkillsHome(): ReactNode {
  const scope = useConnectorScope();
  useDocumentTitle('Skills');
  return (
    <Readable gap={24}>
      <PageHeader title="Skills" subtitle={HOME_HINT} />
      <HomeBody key={scope} />
    </Readable>
  );
}

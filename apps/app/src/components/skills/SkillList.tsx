import { type ReactNode, useState } from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { activeAccount } from '@metro-labs/client/auth/account';
import { createOrgSkill, type SkillList, type SkillRow } from '@metro-labs/client/api/org-skills';
import type { Server } from '@metro-labs/client/api/servers';
import type { SkillsUsage as Usage, UsageDays } from '@metro-labs/client/api/skill-usage';
import { routeHash } from '@metro-labs/client/route';
import { NameModal } from '../NameModal.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { TabRoot } from '../shell/TabRoot.js';
import { MarkSkeleton, SkillMark } from './SkillMark.js';
import { SkillsMore } from './SkillsMore.js';
import { SkillsUsage, SkillsUsageSkeleton } from './SkillsUsage.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { refreshSkills, useOrgSkillsQuery, useSkillsUsageQuery } from '../../lib/org-skill-queries.js';
import { queryError, useOrganizationsQuery, useServersQuery } from '../../lib/queries.js';
import { copyOffered } from '../../lib/skill-copy.js';
import { skillNameProblem } from '../../lib/skill-words.js';
import { LIST_DAYS, rowLine } from '../../lib/skill-usage.js';
import { useDocumentTitle } from '../../lib/title.js';
import { NotShared } from '../people/NotShared.js';

const EMPTY = 'A skill teaches agents how to do a task your way. Give it to the agents that need it.';
const SKILLS = 'Skills';
const ROWS_PENDING = [
  { title: 92, line: 166 },
  { title: 124, line: 120 },
  { title: 104, line: 72 },
] as const;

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
  if (!isSkillAdmin()) return <NotShared icon="book" />;
  return <StateBlock icon="book" title="No skill yet" text={EMPTY} action={{ label: 'New skill', primary: true, onPress: onNew }} />;
}

function Failed({ error, refetch }: Pick<UseQueryResult<SkillList>, 'error' | 'refetch'>): ReactNode {
  return <ErrorState title="Could not load the skills" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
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

function Overview({ home, list, rows }: { home: Home; list: SkillList; rows?: ReactNode }): ReactNode {
  return (
    <>
      {list.skills.length === 0 ? rows : <SkillsUsage query={home.usage} servers={home.servers} days={home.days} onDays={home.setDays} after={rows} />}
      <SkillsMore list={list} copy={home.copy === true} admin={isSkillAdmin()} />
    </>
  );
}

function SkillRows({ list, onNew, label }: { list: SkillList; onNew: () => void; label?: string }): ReactNode {
  const lineOf = useRowLines();
  if (list.skills.length === 0) return <NoSkills onNew={onNew} />;
  return (
    <Group label={label}>
      {list.skills.map((skill) => {
        const row = lineOf(skill);
        return <Item key={skill.id} title={skill.name} subtitle={row.line} subtitlePending={row.pending} leading={<SkillMark skill={skill} />} href={routeHash({ kind: 'org-skill', id: skill.id })} />;
      })}
    </Group>
  );
}

function SkillRowsSkeleton({ label }: { label: string | undefined }): ReactNode {
  return (
    <Skeleton>
      <Group label={label}>
        {ROWS_PENDING.map((row) => (
          <ItemSkeleton key={row.title} title={row.title} subtitle={row.line} leading={<MarkSkeleton />} chevron />
        ))}
      </Group>
    </Skeleton>
  );
}

function Waiting({ home, narrow, rows }: { home: Home; narrow: boolean; rows: ReactNode }): ReactNode {
  return (
    <Groups>
      {narrow ? rows : null}
      <SkillsUsageSkeleton days={home.days} onDays={home.setDays} />
      {narrow ? null : rows}
    </Groups>
  );
}

function Loaded({ home, list, narrow, onNew }: { home: Home; list: SkillList; narrow: boolean; onNew: () => void }): ReactNode {
  const rows = <SkillRows list={list} onNew={onNew} label={narrow ? undefined : SKILLS} />;
  if (!home.settled && list.skills.length > 0) return <Waiting home={home} narrow={narrow} rows={rows} />;
  return (
    <Groups>
      {narrow ? rows : null}
      <Overview home={home} list={list} rows={narrow ? undefined : rows} />
    </Groups>
  );
}

function Body({ onNew }: { onNew: () => void }): ReactNode {
  const home = useHome();
  const narrow = useIsNarrow();
  const list = home.list.data;
  if (list === undefined && home.list.error !== null) return <Failed error={home.list.error} refetch={home.list.refetch} />;
  if (list === undefined || home.copy === null) return <Waiting home={home} narrow={narrow} rows={<SkillRowsSkeleton label={narrow ? undefined : SKILLS} />} />;
  return <Loaded home={home} list={list} narrow={narrow} onNew={onNew} />;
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

export function OrgSkillList(): ReactNode {
  const scope = useConnectorScope();
  const { onNew, modal } = useNaming();
  useDocumentTitle('Skills');
  return (
    <TabRoot title="Skills" action={isSkillAdmin() ? <RoundButton label="New skill" icon="plus" onPress={onNew} /> : undefined}>
      <Body key={scope} onNew={onNew} />
      {modal}
    </TabRoot>
  );
}

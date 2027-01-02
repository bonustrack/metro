import { type ReactNode, useState } from 'react';
import { Tabs } from '@stage-labs/kit/react-native/tabs';
import { activeAccount } from '@metro-labs/client/auth/account';
import { NewTagRow, TagRow, TagRowsSkeleton } from './OrganizationTags.js';
import { TabRoot } from './shell/TabRoot.js';
import { ErrorState } from './ui/ErrorState.js';
import { Group, Groups } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { useTagUsageQuery } from '../lib/chat-queries.js';
import { useMembers } from '../lib/members.js';
import { optionTabs } from '../lib/option-tabs.js';
import { creatorLine, filterProjects, PROJECT_FILTERS, PROJECT_GROUP, type ProjectFilter } from '../lib/organization-tags.js';
import { queryError } from '../lib/queries.js';
import { useDocumentTitle } from '../lib/title.js';

const CREATOR_PENDING = 120;
const EMPTY: Record<ProjectFilter, string> = { all: PROJECT_GROUP.empty, mine: 'No project created by you', others: 'No project created by others' };

function ProjectRows({ filter, onMade }: { filter: ProjectFilter; onMade: () => void }): ReactNode {
  const { data, error, refetch } = useTagUsageQuery();
  const members = useMembers();
  const account = activeAccount();
  const admin = account?.role === 'admin';
  const me = account?.user.id ?? '';
  if (data === undefined && error !== null) return <ErrorState title="Could not read the projects" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined || members === null) return <TagRowsSkeleton group={PROJECT_GROUP} admin={admin} subtitle={CREATOR_PENDING} />;
  const rows = filterProjects(data.projects, filter, me);
  return (
    <>
      {rows.map((row) => <TagRow key={row.name} group={PROJECT_GROUP} row={row} admin={admin} subtitle={creatorLine(row.createdBy, me, members)} />)}
      {rows.length === 0 ? <Item title={EMPTY[filter]} /> : null}
      {admin ? <NewTagRow group={PROJECT_GROUP} onMade={onMade} /> : null}
    </>
  );
}

export function Projects(): ReactNode {
  useDocumentTitle('Projects');
  const [filter, setFilter] = useState<ProjectFilter>('all');
  const onMade = (): void => { if (filter === 'others') setFilter('all'); };
  return (
    <TabRoot title="Projects">
      <Groups>
        <Tabs variant="underline" {...optionTabs(PROJECT_FILTERS, filter, setFilter)} />
        <Group note={PROJECT_GROUP.note}>
          <ProjectRows filter={filter} onMade={onMade} />
        </Group>
      </Groups>
    </TabRoot>
  );
}

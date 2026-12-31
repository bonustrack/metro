import { type ReactNode, useState } from 'react';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Tabs } from '@stage-labs/kit/react-native/tabs';
import type { Change, News } from '@metro-labs/client/api/news';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { TabRoot } from './shell/TabRoot.js';
import { Group, Groups } from './ui/Group.js';
import { ErrorState } from './ui/ErrorState.js';
import { Item } from './ui/Item.js';
import { RowsSkeleton } from './ui/RowsSkeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { go } from '../lib/nav.js';
import { changeDays, useNews, useNewsVisit } from '../lib/news.js';
import { optionTabs } from '../lib/option-tabs.js';
import { queryError } from '../lib/queries.js';
import { useDocumentTitle } from '../lib/title.js';

const VIEWS = [{ value: 'whats-new', label: 'New' }, { value: 'all-changes', label: 'All changes' }] as const;
type View = (typeof VIEWS)[number]['value'];
const TITLE = "What's new";
const dayLabel = (date: string): string => new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

function ChangeRow({ change, fresh }: { change: Change; fresh: boolean }): ReactNode {
  const href = change.page === undefined ? undefined : routeHash({ kind: change.page });
  return <Item title={change.title} detail={change.text} detailLines={0} href={href} trailing={fresh ? <Badge label="New" /> : undefined} />;
}

function Visit({ data, all }: { data: News; all: boolean }): ReactNode {
  const [since] = useState(data.read);
  const { error, retry } = useNewsVisit(data);
  const days = changeDays(data.news, all ? 0 : since);
  if (days.size === 0) return <StateBlock icon="sparkles" title="Nothing new since your last visit." action={{ label: 'All changes', onPress: () => { go({ kind: 'all-changes' }); } }} />;
  return (
    <Groups>
      {error === null ? null : <ErrorState title="Could not mark changes as read" onRetry={retry} />}
      {Array.from(days, ([date, changes]) => (
        <Group key={date} label={dayLabel(date)}>
          {changes.map((change) => <ChangeRow key={change.id} change={change} fresh={all && change.id > since} />)}
        </Group>
      ))}
    </Groups>
  );
}

function Changes({ view }: { view: View }): ReactNode {
  const { data, error, refetch } = useNews();
  if (data === undefined && error !== null) return <ErrorState title="Could not load changes" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined) return <RowsSkeleton title={180} detail={300} />;
  const account = activeAccount();
  return <Visit key={`${account?.organization}:${account?.user.id}`} data={data} all={view === 'all-changes'} />;
}

export function WhatsNew({ view }: { view: View }): ReactNode {
  useDocumentTitle(TITLE);
  return (
    <TabRoot title={TITLE}>
      <Groups>
        <Tabs variant="underline" {...optionTabs(VIEWS, view, (kind) => { go({ kind }); })} />
        <Changes view={view} />
      </Groups>
    </TabRoot>
  );
}

import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { removeSkillSource, sourceUrl, syncSkillSource, type SkillSource } from '@metro-labs/client/api/org-skill-sources';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { KebabMenu } from '../KebabMenu.js';
import { type MenuItem } from '../Dropdown.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { PageHeader } from '../ui/PageHeader.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { MarkSkeleton, MenuSkeleton, SourcesMark } from './SkillMark.js';
import { isSkillAdmin } from './SkillList.js';
import { ChangeSourceModal, READING_GITHUB } from './ChangeSource.js';
import { go } from '../../lib/nav.js';
import { openExternal } from '../../lib/open.js';
import { refreshSkills, useSkillSourcesQuery } from '../../lib/org-skill-queries.js';
import { queryError } from '../../lib/queries.js';
import { sourceLine, sourceState } from '../../lib/skill-words.js';
import { useDocumentTitle } from '../../lib/title.js';

const LEAD = 'Skills synced from GitHub repositories, read-only here. Metro checks each one every 10 minutes.';
const MEMBER_NOTE = 'Only an admin of the organization can add, sync or remove a source.';
const EMPTY = 'Sync the skills of a GitHub repository into the organization. Its skills stay read-only here and follow the repository.';

const SOURCES_LIMIT = 10;
const FULL_NOTE = `An organization can sync ${String(SOURCES_LIMIT)} repositories at most. Remove one to add another.`;

const LAST_SYNC = 'Last sync';
const SOURCE_PENDING = { title: 124, line: 128 } as const;
const SYNC_BUTTON = { width: 87, height: 32 } as const;

const styles = StyleSheet.create({ button: { alignSelf: 'flex-start' } });

const newSource = (): void => { go({ kind: 'org-skill-source-new' }); };

function useSync(source: SkillSource): { busy: boolean; error: string | null; run: () => void } {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (): void => {
    setBusy(true);
    setError(null);
    syncSkillSource(source.id)
      .then(() => refreshSkills(client))
      .catch((err: unknown) => { setError(queryError(err, 'Could not sync this source.')); })
      .finally(() => { setBusy(false); });
  };
  return { busy, error, run };
}

function SourceMenu({ source, onChange, onRemove }: { source: SkillSource; onChange: () => void; onRemove: () => void }): ReactNode {
  const url = sourceUrl(source);
  const items: MenuItem[] = [
    { label: 'Change branch, folder or token', onSelect: onChange },
    ...(url === null ? [] : [{ label: 'Open on GitHub', onSelect: () => { openExternal(url); } }]),
    { label: 'Remove', icon: 'trash', danger: true, separated: true, onSelect: onRemove },
  ];
  return <KebabMenu label={`Actions for ${source.repository}`} items={items} ghost />;
}

function SourceGroup({ source, admin }: { source: SkillSource; admin: boolean }): ReactNode {
  const client = useQueryClient();
  const sync = useSync(source);
  const [changing, setChanging] = useState(false);
  const removing = useConfirm(async () => {
    await removeSkillSource(source.id);
    await refreshSkills(client);
  }, 'Could not remove this source.');
  const state = sourceState(source);
  return (
    <Group error={sync.error}>
      <Item title={source.repository} subtitle={sourceLine(source)} leading={<SourcesMark />} chevron={false}
        trailing={admin ? <SourceMenu source={source} onChange={() => { setChanging(true); }} onRemove={removing.show} /> : undefined} />
      <Item title={LAST_SYNC} subtitle={sync.busy ? READING_GITHUB : state.text} subtitleTone={state.bad && !sync.busy ? 'danger' : 'secondary'}
        trailing={admin ? <Button size="sm" color="secondary" label="Sync now" loading={sync.busy} disabled={sync.busy} onPress={sync.run} /> : undefined} />
      {source.problem === null ? null : <Item title="Problem" subtitle={source.problem} subtitleTone="danger" />}
      <ConfirmDialog confirming={removing} title={`Remove ${source.repository}?`} action="Remove source"
        lines={['Its skills leave the organization and every agent that has them. The token is forgotten now.', 'Revoke the token at GitHub yourself if nothing else uses it.']} />
      {changing ? <ChangeSourceModal source={source} onClose={() => { setChanging(false); }} /> : null}
    </Group>
  );
}

function SourceSkeleton({ admin }: { admin: boolean }): ReactNode {
  const button = (
    <View style={styles.button}>
      <SkeletonBlock width={SYNC_BUTTON.width} height={SYNC_BUTTON.height} radius={SYNC_BUTTON.height / 2} />
    </View>
  );
  return (
    <Skeleton>
      <Group>
        <ItemSkeleton title={SOURCE_PENDING.title} subtitle={SOURCE_PENDING.line} leading={<MarkSkeleton />} trailing={admin ? <MenuSkeleton /> : undefined} />
        <Item title={LAST_SYNC} subtitlePending trailing={admin ? button : undefined} />
      </Group>
    </Skeleton>
  );
}

function Body({ admin }: { admin: boolean }): ReactNode {
  const { data, error, refetch } = useSkillSourcesQuery();
  if (data === undefined && error !== null) return <ErrorState title="Could not load the sources" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined) return <SourceSkeleton admin={admin} />;
  if (data.length === 0) return <StateBlock icon="book" title="No source yet" text={EMPTY} action={admin ? { label: 'Add a source', primary: true, onPress: newSource } : undefined} />;
  return (
    <Groups>
      {data.map((source) => <SourceGroup key={source.id} source={source} admin={admin} />)}
    </Groups>
  );
}

function headerNote(admin: boolean, full: boolean): string | null {
  if (!admin) return MEMBER_NOTE;
  return full ? FULL_NOTE : null;
}

export function SkillSourcesPage(): ReactNode {
  const admin = isSkillAdmin();
  const count = useSkillSourcesQuery().data?.length;
  const full = count !== undefined && count >= SOURCES_LIMIT;
  const note = headerNote(admin, full);
  useDocumentTitle('GitHub sources');
  const crumbs = useSectionCrumbs('skills', 'GitHub sources');
  return (
    <Groups>
      <Column gap={12}>
        <PageHeader crumbs={crumbs} title="GitHub sources" subtitle={LEAD} action={admin && !full ? <RoundButton label="Add a source" icon="plus" onPress={newSource} /> : undefined} />
        {note === null ? null : <Text size="md" color="secondary">{note}</Text>}
      </Column>
      <Body admin={admin} />
    </Groups>
  );
}

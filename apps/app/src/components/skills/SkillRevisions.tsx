import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { restoreSkillRevision, type SkillDetail, type SkillFile, type SkillRevision, type SkillRow } from '@metro-labs/client/api/org-skills';
import type { Member } from '@metro-labs/client/api/organization';
import { routeHash } from '@metro-labs/client/route';
import { AskDialog } from '../settings/AskDialog.js';
import { type MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { TextEditor, TextEditorSkeleton } from '../TextEditor.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { PageHeader, type Crumb } from '../ui/PageHeader.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { FileMark, MarkSkeleton, MenuSkeleton } from './SkillMark.js';
import { isSkillAdmin } from './SkillList.js';
import { useDownload } from './SkillFiles.js';
import { go } from '../../lib/nav.js';
import { refreshSkills, useOrgSkillQuery, useSkillRevisionQuery } from '../../lib/org-skill-queries.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';
import { SKILL_MD } from '../../lib/skill-draft.js';
import { revisionLine, storageWords } from '../../lib/skill-words.js';
import { useDocumentTitle } from '../../lib/title.js';

const READ_ONLY = 'Read only.';
const NO_BREAK_SPACE = '\u00a0';
const FILES = 'Files';
const SKILL = 'Skill';
const FILE_PENDING = { title: 68, line: 132 } as const;
const ADD_PENDING = { title: 63, note: 480 } as const;
const WHO_PENDING = 86;
const NAME_PENDING = 81;
const EDITOR_PENDING = [18, 138, '100%', '58%', 18, 0, 110, 0, '99%', '97%', '42%', 0, 64, '76%', '98%', '34%', '61%', 0, '88%'] as const;

function useMembers(): readonly Member[] | undefined {
  const { data, error } = useOrganizationQuery();
  if (data !== undefined) return data.members;
  return error === null ? undefined : [];
}

export function FilesSkeleton({ adding = false }: { adding?: boolean }): ReactNode {
  return (
    <Skeleton>
      <Group label={FILES} note={adding ? <SkeletonText size="xs" width={ADD_PENDING.note} /> : undefined}>
        <ItemSkeleton title={FILE_PENDING.title} subtitle={FILE_PENDING.line} leading={<MarkSkeleton />} trailing={<MenuSkeleton />} />
        {adding ? <ItemSkeleton title={ADD_PENDING.title} leading={<MarkSkeleton />} /> : null}
      </Group>
    </Skeleton>
  );
}

export function EditorSkeleton(): ReactNode {
  return (
    <Group wide>
      <TextEditorSkeleton label={SKILL_MD} lines={EDITOR_PENDING} />
    </Group>
  );
}

export function SkillRevisions({ detail }: { detail: SkillDetail }): ReactNode {
  const members = useMembers();
  const { skill, revisions } = detail;
  if (revisions.length === 0) return null;
  return (
    <Group label="Revisions" note="Every save keeps the one before, the 200 newest in all. Open one to read it or bring it back.">
      {revisions.map((row) => {
        const current = row.revision === skill.revision;
        return (
          <Item key={row.revision} title={`Revision ${String(row.revision)}`} subtitle={revisionLine(row, members ?? [])} subtitlePending={members === undefined} value={current ? 'Current' : storageWords(row.size)}
            href={current ? undefined : routeHash({ kind: 'org-skill-revision', id: skill.id, revision: row.revision })} />
        );
      })}
    </Group>
  );
}

function useRestore(id: string, revision: number): { open: boolean; busy: boolean; error: string | null; show: () => void; close: () => void; run: () => void } {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (): void => {
    setBusy(true);
    setError(null);
    restoreSkillRevision(id, revision)
      .then(() => refreshSkills(client))
      .then(() => { go({ kind: 'org-skill', id }); })
      .catch((err: unknown) => { setError(queryError(err, 'Could not bring this revision back.')); })
      .finally(() => { setBusy(false); });
  };
  return { open, busy, error, show: () => { setError(null); setOpen(true); }, close: () => { if (!busy) setOpen(false); }, run };
}

function Restore({ id, revision }: { id: string; revision: number }): ReactNode {
  const restore = useRestore(id, revision);
  const lines = [`This saves the files of revision ${String(revision)} as a new revision. Nothing is lost: the current one stays in the list.`];
  return (
    <>
      <Button size="md" color="secondary" label="Restore" onPress={restore.show} />
      <AskDialog open={restore.open} title="Restore this revision" lines={lines} action="Restore" busy={restore.busy} error={restore.error} onClose={restore.close} onConfirm={restore.run} />
    </>
  );
}

function revisionItems(file: SkillFile, show: (path: string) => void, download: (file: SkillFile) => void): MenuItem[] {
  return [...(file.text === null ? [] : [{ label: 'Show below', onSelect: () => { show(file.path); } }]), { label: 'Download', onSelect: () => { download(file); } }];
}

function RevisionFiles({ id, revision }: { id: string; revision: SkillRevision }): ReactNode {
  const download = useDownload(id, revision.revision);
  const [open, setOpen] = useState(SKILL_MD);
  const shown: SkillFile | undefined = revision.files.find((file) => file.path === open && file.text !== null) ?? revision.files.find((file) => file.path === SKILL_MD);
  return (
    <>
      <Group label={FILES} error={download.error}>
        {revision.files.map((file) => (
          <Item key={file.path} title={file.path} subtitle={[storageWords(file.size), file.path === shown?.path ? 'Shown below' : null].filter((part) => part !== null).join(' · ')}
            leading={<FileMark icon={file.text === null ? 'file' : 'documentText'} />} chevron={false}
            trailing={<KebabMenu label={`Actions for ${file.path}`} items={revisionItems(file, setOpen, download.run)} ghost />} />
        ))}
      </Group>
      {shown === undefined || shown.text === null ? null : (
        <Group wide>
          <TextEditor label={shown.path} name="skill-revision-file" value={shown.text} disabled onChangeText={() => undefined} />
        </Group>
      )}
    </>
  );
}

function RevisionBody({ id, number }: { id: string; number: number }): ReactNode {
  const { data, error, refetch } = useSkillRevisionQuery(id, number);
  if (data === undefined && error !== null) return <ErrorState title="Could not read this revision" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined)
    return (
      <>
        <FilesSkeleton />
        <EditorSkeleton />
      </>
    );
  return <RevisionFiles id={id} revision={data} />;
}

function PendingLine(): ReactNode {
  return (
    <Row align="center">
      <Text size="xs" color="secondary" numberOfLines={1}>
        {`${READ_ONLY}${NO_BREAK_SPACE}`}
      </Text>
      <SkeletonText size="xs" width={WHO_PENDING} />
    </Row>
  );
}

function subtitleOf(detail: { data?: SkillDetail; loading: boolean }, revision: number, members: readonly Member[] | undefined): ReactNode {
  if (detail.loading || members === undefined) return <PendingLine />;
  const row = detail.data?.revisions.find((item) => item.revision === revision);
  return row === undefined ? READ_ONLY : `${READ_ONLY} ${revisionLine(row, members)}`;
}

const mayRestore = (skill: SkillRow | undefined, revision: number): boolean => skill !== undefined && isSkillAdmin() && skill.origin !== 'github' && skill.revision !== revision;

function nameCrumb(id: string, name: string, loading: boolean): Crumb {
  const crumb = { label: name, href: routeHash({ kind: 'org-skill', id }) };
  return loading ? { ...crumb, pending: NAME_PENDING } : crumb;
}

function crumbsOf(id: string, name: string, title: string, loading: boolean): Crumb[] {
  return [{ label: 'Skills', href: routeHash({ kind: 'org-skills' }) }, nameCrumb(id, name, loading), { label: title }];
}

export function SkillRevisionPage({ id, revision }: { id: string; revision: number }): ReactNode {
  const detail = useOrgSkillQuery(id);
  const members = useMembers();
  const skill = detail.data?.skill;
  const loading = detail.data === undefined && detail.error === null;
  const title = `Revision ${String(revision)}`;
  useDocumentTitle(`${skill?.name ?? SKILL} ${title}`);
  const crumbs = crumbsOf(id, skill?.name ?? SKILL, title, loading);
  const restorable = mayRestore(skill, revision);
  return (
    <Groups>
      <PageHeader crumbs={crumbs} title={title} subtitle={subtitleOf({ data: detail.data, loading }, revision, members)} action={restorable ? <Restore id={id} revision={revision} /> : undefined} />
      <RevisionBody id={id} number={revision} />
    </Groups>
  );
}

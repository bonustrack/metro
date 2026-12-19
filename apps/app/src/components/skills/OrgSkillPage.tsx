import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { NotFoundError } from '@metro-labs/client/api/client';
import { deleteOrgSkill, type SkillDetail } from '@metro-labs/client/api/org-skills';
import { sourceFileUrl } from '@metro-labs/client/api/org-skill-sources';
import { DeleteMenu } from '../DeleteMenu.js';
import { type MenuItem } from '../Dropdown.js';
import { TextLink } from '../TextLink.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { PageHeader, PageTitleSkeleton, type Crumb } from '../ui/PageHeader.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { isSkillAdmin } from './SkillList.js';
import { SkillAgents } from './SkillAgents.js';
import { People } from '../people/People.js';
import { SkillEditor, SkillFiles } from './SkillFiles.js';
import { FilesSkeleton, SkillRevisions } from './SkillRevisions.js';
import { PreviewSkeleton } from './SkillPreview.js';
import { SkillUsage } from './SkillUsage.js';
import { useSkillEdit, type SkillEdit } from './skill-edit.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { refreshSkillList, useOrgSkillQuery, useSkillSourcesQuery } from '../../lib/org-skill-queries.js';
import { queryError } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const MEMBER_NOTE = 'Only an admin of the organization can change skills. You can read them and download their files.';
const SKILL = 'Skill';
const TITLE_PENDING = 124;
const NAME_PENDING = 81;
const DESCRIPTION_PENDING = ['96%', '58%'] as const;

function Head({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={12}>{children}</Column>;
}

function MemberNote({ admin }: { admin: boolean }): ReactNode {
  if (admin) return null;
  return (
    <Text size="md" color="secondary">
      {MEMBER_NOTE}
    </Text>
  );
}

function SaveButton({ edit }: { edit: SkillEdit }): ReactNode {
  return <Button size="md" color="secondary" label={edit.busy ? 'Saving…' : 'Save'} loading={edit.busy} disabled={edit.busy || !edit.changed} onPress={edit.save} />;
}

function DeleteSkill({ detail, edit }: { detail: SkillDetail; edit: SkillEdit }): ReactNode {
  const client = useQueryClient();
  const { skill } = detail;
  const items: MenuItem[] = edit.changed ? [{ label: 'Revert changes', onSelect: edit.revert }] : [];
  return (
    <DeleteMenu
      label={`Actions for ${skill.name}`}
      items={items}
      item="Delete"
      action="Delete skill"
      title={`Delete ${skill.name}?`}
      lines={['This removes the skill, its files and every revision from the organization.', 'Agents that have it stop loading it at their next sync.']}
      failure="Could not delete that skill."
      run={async () => {
        await deleteOrgSkill(skill.id);
        await refreshSkillList(client);
      }}
      onDone={() => { go({ kind: 'org-skills' }); }}
    />
  );
}

const OPEN_ON_GITHUB = 'Open SKILL.md on GitHub';

const headerLine = (detail: SkillDetail): string => detail.skill.description.trim() || 'No description yet. Add one in the front matter of SKILL.md.';

function SourceLink({ detail }: { detail: SkillDetail }): ReactNode {
  const sources = useSkillSourcesQuery();
  if (sources.data === undefined) return sources.error === null ? <SkeletonText size="md" sample={OPEN_ON_GITHUB} /> : null;
  const source = sources.data.find((row) => row.id === detail.skill.source);
  const url = source === undefined ? null : sourceFileUrl(source, detail.skill.name);
  return url === null ? null : <TextLink url={url}>{OPEN_ON_GITHUB}</TextLink>;
}

function GitHubNote({ detail }: { detail: SkillDetail }): ReactNode {
  return (
    <Column gap={4}>
      <Text size="md" color="secondary">This skill comes from GitHub. Edit it there: Metro syncs the change. Here you only choose which agents have it.</Text>
      <SourceLink detail={detail} />
    </Column>
  );
}

function Conflict({ edit }: { edit: SkillEdit }): ReactNode {
  return (
    <Column gap={8}>
      <Text size="md" color="danger">Another admin saved this skill while you were editing it. Reload to see their version: your changes here are dropped.</Text>
      <Row>
        <Button size="md" color="secondary" label="Reload" loading={edit.busy} disabled={edit.busy} onPress={edit.reload} />
      </Row>
    </Column>
  );
}

function Notes({ detail, edit, admin }: { detail: SkillDetail; edit: SkillEdit; admin: boolean }): ReactNode {
  return (
    <>
      <MemberNote admin={admin} />
      {detail.skill.origin === 'github' ? <GitHubNote detail={detail} /> : null}
      {edit.conflict ? <Conflict edit={edit} /> : null}
      {edit.error === null ? null : <Text size="md" color="danger">{edit.error}</Text>}
      {edit.note === null ? null : <Text size="md" color="secondary">{edit.note}</Text>}
    </>
  );
}

function Loaded({ detail }: { detail: SkillDetail }): ReactNode {
  const admin = isSkillAdmin();
  const crumbs = useSectionCrumbs('skills', detail.skill.name);
  const editable = admin && detail.skill.origin !== 'github';
  const edit = useSkillEdit(detail);
  const action = editable ? (
    <Row gap={12} align="center">
      <SaveButton edit={edit} />
      <DeleteSkill detail={detail} edit={edit} />
    </Row>
  ) : undefined;
  return (
    <Groups>
      <Head>
        <PageHeader crumbs={crumbs} title={detail.skill.name} subtitle={headerLine(detail)} action={action} />
        <Notes detail={detail} edit={edit} admin={admin} />
      </Head>
      <SkillFiles detail={detail} edit={edit} editable={editable} />
      <SkillEditor detail={detail} edit={edit} editable={editable} />
      <SkillAgents skill={detail.skill} admin={admin} />
      {admin ? <People item={{ kind: 'skill', id: detail.skill.id }} name={detail.skill.name} /> : null}
      <SkillUsage id={detail.skill.id} />
      <SkillRevisions detail={detail} />
    </Groups>
  );
}

function usePendingCrumbs(): Crumb[] | undefined {
  return useSectionCrumbs('skills', SKILL)?.map((crumb) => (crumb.href === undefined ? { ...crumb, pending: NAME_PENDING } : crumb));
}

function PageSkeleton(): ReactNode {
  const crumbs = usePendingCrumbs();
  const admin = isSkillAdmin();
  return (
    <Groups>
      <Head>
        <PageHeader crumbs={crumbs} title={<PageTitleSkeleton width={TITLE_PENDING} />} subtitle={<SkeletonText size="xs" width={DESCRIPTION_PENDING} />} />
        <MemberNote admin={admin} />
      </Head>
      <FilesSkeleton adding={admin} />
      <PreviewSkeleton />
    </Groups>
  );
}

function Body({ id }: { id: string }): ReactNode {
  const { data, error, refetch } = useOrgSkillQuery(id);
  useDocumentTitle(data?.skill.name ?? SKILL);
  if (data === undefined && error instanceof NotFoundError)
    return <StateBlock icon="book" title="This skill is gone" text="It is not in this organization any more." action={{ label: 'Back to Skills', onPress: () => { go({ kind: 'org-skills' }); } }} />;
  if (data === undefined && error !== null) return <ErrorState title="Could not load this skill" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined) return <PageSkeleton />;
  return <Loaded detail={data} />;
}

export function OrgSkillPage({ id }: { id: string }): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${id}`} id={id} />;
}

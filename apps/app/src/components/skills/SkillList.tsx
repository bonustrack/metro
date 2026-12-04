import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { activeAccount } from '@metro-labs/client/auth/account';
import { createOrgSkill, type SkillList, type SkillRow } from '@metro-labs/client/api/org-skills';
import { routeHash } from '@metro-labs/client/route';
import { NameModal } from '../NameModal.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups, Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { ListPaneRow } from '../ui/ListPaneRow.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { RoundButton } from '../ui/RoundButton.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ListPane } from '../shell/ListPane.js';
import { TabRoot } from '../shell/TabRoot.js';
import { FileMark, SkillMark, SourcesMark } from './SkillMark.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { refreshSkills, useOrgSkillsQuery } from '../../lib/org-skill-queries.js';
import { queryError, useOrganizationsQuery } from '../../lib/queries.js';
import { copyOffered } from '../../lib/skill-copy.js';
import { skillLine, skillNameProblem, usageWords } from '../../lib/skill-words.js';
import { useDocumentTitle } from '../../lib/title.js';

const MEMBER_NOTE = 'Only an admin of the organization can add or change skills.';
const EMPTY = 'A skill teaches agents how to do a task your way. Give it to the agents that need it.';
const SOURCES_LINE = 'Sync skills from a GitHub repository';
const COPY_TITLE = 'Copy to another organization';
const COPY_LINE = 'Copy skills with their files to an organization you also manage';

export const isSkillAdmin = (): boolean => activeAccount()?.role === 'admin';

function SkillRowView({ skill, pane, selected }: { skill: SkillRow; pane: boolean; selected: boolean }): ReactNode {
  const href = routeHash({ kind: 'org-skill', id: skill.id });
  if (pane) return <ListPaneRow title={skill.name} selected={selected} href={href} />;
  return <Item title={skill.name} subtitle={skillLine(skill)} leading={<SkillMark skill={skill} />} href={href} />;
}

function SourcesRow({ pane, selected }: { pane: boolean; selected: boolean }): ReactNode {
  const href = routeHash({ kind: 'org-skill-sources' });
  if (pane) return <ListPaneRow title="GitHub sources" selected={selected} href={href} />;
  return <Item title="GitHub sources" subtitle={SOURCES_LINE} leading={<SourcesMark />} href={href} />;
}

function CopyRow({ pane }: { pane: boolean }): ReactNode {
  const href = routeHash({ kind: 'org-skills-copy' });
  if (pane) return <ListPaneRow title={COPY_TITLE} href={href} />;
  return <Item title={COPY_TITLE} subtitle={COPY_LINE} leading={<FileMark icon="copy" />} href={href} />;
}

function Quiet({ text, pane }: { text: string; pane: boolean }): ReactNode {
  return (
    <Column padding={pane ? { x: PANE_GUTTER, top: 12 } : undefined}>
      <Text size="xs" color="secondary">{text}</Text>
    </Column>
  );
}

function NoSkills({ onNew }: { onNew: () => void }): ReactNode {
  return <StateBlock icon="book" title="No skill yet" text={EMPTY} action={isSkillAdmin() ? { label: 'New skill', primary: true, onPress: onNew } : undefined} />;
}

interface ListProps {
  list: SkillList;
  pane: boolean;
  selected: string | null;
  copy: boolean;
  onNew: () => void;
}

function Listing({ list, pane, selected, copy, onNew }: ListProps): ReactNode {
  const rows = list.skills.map((skill) => <SkillRowView key={skill.id} skill={skill} pane={pane} selected={skill.id === selected} />);
  const sources = <SourcesRow pane={pane} selected={selected === 'sources'} />;
  const copying = copy && list.skills.length > 0 ? <CopyRow pane={pane} /> : null;
  if (pane) return <Column>{list.skills.length === 0 ? <Quiet text="No skill yet." pane /> : rows}{sources}{copying}</Column>;
  return (
    <Groups>
      {list.skills.length === 0 ? <NoSkills onNew={onNew} /> : <Rows>{rows}</Rows>}
      <Rows>
        {sources}
        {copying}
      </Rows>
    </Groups>
  );
}

function Body({ pane, selected, onNew }: Omit<ListProps, 'list' | 'copy'>): ReactNode {
  const { data, error, refetch } = useOrgSkillsQuery();
  const organizations = useOrganizationsQuery();
  const copy = copyOffered(isSkillAdmin(), organizations, activeAccount()?.organization ?? null);
  if (data === undefined && error !== null)
    return (
      <Column padding={pane ? { x: PANE_GUTTER, top: 12 } : undefined}>
        <ErrorState title="Could not load the skills" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />
      </Column>
    );
  if (data === undefined || copy === null) return <RowsSkeleton rows={3} pane={pane} single={pane} trailing={false} />;
  return (
    <Column gap={16}>
      <Listing list={data} pane={pane} selected={selected} copy={copy} onNew={onNew} />
      {data.usage === null ? null : <Quiet text={usageWords(data.usage)} pane={pane} />}
      {isSkillAdmin() ? null : <Quiet text={MEMBER_NOTE} pane={pane} />}
    </Column>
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

export function OrgSkillList({ pane, selected = null }: { pane: boolean; selected?: string | null }): ReactNode {
  const scope = useConnectorScope();
  const [naming, setNaming] = useState(false);
  const onNew = (): void => { setNaming(true); };
  const action = isSkillAdmin() ? <RoundButton label="New skill" icon="plus" onPress={onNew} /> : undefined;
  const modal = <NewSkillModal key={String(naming)} open={naming} onClose={() => { setNaming(false); }} />;
  if (pane)
    return (
      <ListPane title="Skills" action={action}>
        <Body key={scope} pane selected={selected} onNew={onNew} />
        {modal}
      </ListPane>
    );
  return <SkillsRoot action={action} body={<Body key={scope} pane={false} selected={null} onNew={onNew} />} modal={modal} />;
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

export function SkillsIdle(): ReactNode {
  const { data } = useOrgSkillsQuery();
  const [naming, setNaming] = useState(false);
  useDocumentTitle('Skills');
  if (data === undefined) return null;
  const modal = <NewSkillModal key={String(naming)} open={naming} onClose={() => { setNaming(false); }} />;
  if (data.skills.length === 0)
    return (
      <>
        <NoSkills onNew={() => { setNaming(true); }} />
        {modal}
      </>
    );
  return <StateBlock icon="book" title="Choose a skill" text="Pick one on the left to read it, change it or give it to agents." />;
}


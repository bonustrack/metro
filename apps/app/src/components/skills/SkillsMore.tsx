import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import type { SkillList } from '@metro-labs/client/api/org-skills';
import { routeHash } from '@metro-labs/client/route';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { FileMark, SourcesMark } from './SkillMark.js';
import { usageWords } from '../../lib/skill-words.js';

const MEMBER_NOTE = 'Only an admin of the organization can add or change skills.';
const SOURCES_LINE = 'Sync skills from a GitHub repository';
const COPY_TITLE = 'Copy to another organization';
const COPY_LINE = 'Copy skills with their files to an organization you also manage';

export function SkillsMore({ list, copy, admin }: { list: SkillList; copy: boolean; admin: boolean }): ReactNode {
  return (
    <>
      <Group label="Sync and copy" note={list.usage === null ? undefined : `Storage: ${usageWords(list.usage)}`}>
        <Item title="GitHub sources" subtitle={SOURCES_LINE} leading={<SourcesMark />} href={routeHash({ kind: 'org-skill-sources' })} />
        {copy && list.skills.length > 0 ? <Item title={COPY_TITLE} subtitle={COPY_LINE} leading={<FileMark icon="copy" />} href={routeHash({ kind: 'org-skills-copy' })} /> : null}
      </Group>
      {admin ? null : (
        <Text size="xs" color="secondary">
          {MEMBER_NOTE}
        </Text>
      )}
    </>
  );
}

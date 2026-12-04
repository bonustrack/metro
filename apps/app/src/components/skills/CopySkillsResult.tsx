import { type ReactNode } from 'react';
import type { OrganizationRow } from '@metro-labs/client/api/auth';
import type { CopiedSkills } from '@metro-labs/client/api/org-skills';
import { Actions } from '../ui/Actions.js';
import { FocusIntro } from '../ui/FocusFrame.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { copyOrganizationName } from '../../lib/organization-copy.js';
import { copiedSkillsHash, copyResultText, copyResultTitle } from '../../lib/skill-copy.js';

export interface CopyDone {
  answer: CopiedSkills;
  destination: OrganizationRow;
}

export function CopySkillsResult({ done, onClose }: { done: CopyDone; onClose: () => void }): ReactNode {
  const name = copyOrganizationName(done.destination);
  return (
    <>
      <FocusIntro title={copyResultTitle(done.answer, name)} text={copyResultText(done.answer)} />
      <Groups>
        {done.answer.skipped.length === 0 ? null : (
          <Group label="Not copied">
            {done.answer.skipped.map((row) => <Item key={row.id} title={row.name ?? 'A skill no longer here'} subtitle={row.reason} />)}
          </Group>
        )}
        <Group note="You stay in this organization until you open the other one.">
          <Item title={`Open Skills in ${name}`} href={copiedSkillsHash(done.destination)} chevron />
        </Group>
      </Groups>
      <Actions cancel={{ label: 'Done', onPress: onClose }} />
    </>
  );
}

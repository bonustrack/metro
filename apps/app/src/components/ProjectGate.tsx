import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { Group } from './ui/Group.js';
import { ItemSkeleton } from './ui/Item.js';
import { Skeleton } from './ui/Skeleton.js';
import { PageTitle } from './PageTitle.js';
import { useHomeProject } from '../lib/agent-hooks.js';

const CONVERSATIONS_PENDING = [
  { title: 232, when: 47 },
  { title: 176, when: 67 },
  { title: 208, when: 47 },
  { title: 152, when: 60 },
] as const;

interface ProjectGateProps {
  title: string;
  claudeProject: string | null;
  none: string;
  children: (picked: string) => ReactNode;
}

function ConversationsSkeleton(): ReactNode {
  return (
    <Group>
      <Skeleton>
        {CONVERSATIONS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.when} chevron />)}
      </Skeleton>
    </Group>
  );
}

export function ProjectGate({ title, claudeProject, none, children }: ProjectGateProps): ReactNode {
  const home = useHomeProject();
  const picked = claudeProject ?? home.project;
  if (picked !== null) return children(picked);
  return (
    <Column gap={16}>
      <PageTitle>{title}</PageTitle>
      {home.loading ? <ConversationsSkeleton /> : <Text size="md" color="secondary">{none}</Text>}
    </Column>
  );
}

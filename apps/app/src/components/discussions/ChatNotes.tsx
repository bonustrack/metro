import { type ReactNode, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import type { ChannelNotes } from '@metro-labs/client/api/chat-channel';
import { fetchChatNotes } from '@metro-labs/client/api/chat-notes';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { LineRow } from '../ui/LineRow.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { Ago } from './Ago.js';
import { SideSection } from './ChatSideSection.js';
import type { AgentMember } from './ChatMembers.js';
import { orgKey, queryError } from '../../lib/queries.js';

const LINE = 20;
const PENDING = ['82%', '64%', '90%'] as const;

function NotesText({ chat, revision }: { chat: string; revision: number }): ReactNode {
  const { data, error } = useQuery({ queryKey: orgKey('chat-notes', chat, String(revision)), queryFn: ({ signal }) => fetchChatNotes(chat, signal), staleTime: Infinity });
  if (data !== undefined) return <MarkdownBlock text={data} size={FONT_SIZE.sm} lineHeight={LINE} />;
  if (error !== null) return <Text size="sm" color="danger">{queryError(error, 'The notes could not be read.')}</Text>;
  return (
    <Skeleton>
      <Column gap={6}>{PENDING.map((width) => <SkeletonText key={width} size="sm" width={width} />)}</Column>
    </Skeleton>
  );
}

export function ChatNotes({ chat, notes, agents }: { chat: string; notes: ChannelNotes; agents: readonly AgentMember[] }): ReactNode {
  const [open, setOpen] = useState(false);
  const by = agents.find((agent) => agent.id === notes.agent)?.face.name ?? 'an agent';
  return (
    <SideSection id="notes" icon="file" label="Notes">
      <Column gap={8}>
        <LineRow bleed title={`Changed by ${by}`} trailing={<Ago at={notes.at} />} selected={open} to={() => { setOpen((now) => !now); }} />
        {open ? <NotesText chat={chat} revision={notes.revision} /> : null}
      </Column>
    </SideSection>
  );
}

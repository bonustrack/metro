import { type ReactNode, useEffect, useMemo } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { SharedChat } from '@metro-labs/client/api/chats';
import { NotFoundError } from '@metro-labs/client/api/client';
import { activeAccount } from '@metro-labs/client/auth/account';
import { location } from '@metro-labs/client/platform';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { BootLoading } from '../BootLoading.js';
import { side } from '../ui/edges.js';
import { ErrorState } from '../ui/ErrorState.js';
import { AVATAR_SIZE, CHAT_BAR_PAD, PHONE_PAD } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ChatFeed } from './ChatFeed.js';
import { threadRows, type AgentFace } from './ChatMessages.js';
import { BELOW_BAR, FILL, GUTTER, TOP_BAR } from './ChatTop.js';
import { ChatBoxContext } from './ServerApproval.js';
import { SharedConversation } from './SharedConversation.js';
import type { FeedPlace } from '../../lib/chat-place.js';
import { queryError } from '../../lib/queries.js';
import { sharedNote, useSharedChatQuery } from '../../lib/shared-chat.js';
import { SHRINK, webOnly } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';

const NO_PLACE: FeedPlace = { reach: { row: null, turn: 0 }, marks: new Map(), note: () => undefined };
const NOTE_BAR = webOnly({ position: 'sticky', bottom: 0, zIndex: 3 });
const readOnly = (): Promise<never> => Promise.reject(new Error('This chat is read only here.'));
const OUTSIDE = { host: null, agent: '', live: false, outside: true, decide: readOnly };
const sameKey = (id: string): string => id;

const faceOf = (page: SharedChat): AgentFace => ({ name: page.sharedAgent.name ?? 'Agent', seed: page.sharedAgent.id, avatar: page.sharedAgent.avatar });

function Top({ page, agent }: { page: SharedChat; agent: AgentFace }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column background={palette.bg} border={{ bottom: side(palette.border) }} style={TOP_BAR}>
      <Row align="center" gap={10} padding={{ x: GUTTER, y: CHAT_BAR_PAD }}>
        <AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.row} />
        <Text size="xl" numberOfLines={1} style={SHRINK}>{page.chat.title === '' ? 'Chat' : page.chat.title}</Text>
        <Column weight={1} />
        {page.organization === null ? null : <Text size="sm" color="secondary" numberOfLines={1} style={SHRINK}>{`Shared by ${page.organization}`}</Text>}
      </Row>
    </Column>
  );
}

function Opened({ page }: { page: SharedChat }): ReactNode {
  const agent = useMemo(() => faceOf(page), [page]);
  const { host } = page.sharedAgent;
  if (page.viewer === 'guest' && page.chat.access === 'write' && host !== null) return <SharedConversation page={page} host={host} agent={agent} top={<Top page={page} agent={agent} />} place={NO_PLACE} />;
  return <Reading page={page} agent={agent} />;
}

function Reading({ page, agent }: { page: SharedChat; agent: AgentFace }): ReactNode {
  const palette = useKitPalette();
  const me = page.viewer === 'guest' ? (activeAccount()?.user.id ?? null) : null;
  const rows = threadRows({ messages: page.messages, keyOf: sameKey, people: page.people, me, agent, live: null, liveAfter: null, onAnswer: readOnly, providers: new Map() });
  return (
    <ChatBoxContext.Provider value={OUTSIDE}>
      <Column weight={1} style={FILL}>
        <Top page={page} agent={agent} />
        <Column weight={1} minWidth={0} style={BELOW_BAR}>
          <ChatFeed key={page.chat.id} rows={rows} place={NO_PLACE} />
          <Column background={palette.bg} border={{ top: side(palette.border) }} padding={{ x: GUTTER, y: 12 }} align="center" style={NOTE_BAR}>
            <Text size="sm" color="secondary">{sharedNote(page.viewer, page.chat.access)}</Text>
          </Column>
        </Column>
      </Column>
    </ChatBoxContext.Provider>
  );
}

function Closed({ id, signedIn, onSignOut }: { id: string; signedIn: boolean; onSignOut: () => void }): ReactNode {
  const email = activeAccount()?.user.email ?? null;
  const signIn = (): void => { location().replace(`#/login?redirect=${encodeURIComponent(`/c/${id}`)}`); };
  if (!signedIn) return <StateBlock icon="lock" title="Sign in to open this chat" text="If this chat was shared with you, sign in with the email address it was shared with." action={{ label: 'Sign in', primary: true, onPress: signIn }} />;
  return (
    <StateBlock icon="lock" title="This chat is not shared with you" text={`It was deleted, it is no longer shared, or it was shared with another address${email === null ? '' : ` than ${email}`}.`}
      action={{ label: 'Use another account', onPress: onSignOut }} />
  );
}

function Centered({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column weight={1} align="center" justify="center" padding={{ x: PHONE_PAD }} style={FILL}>
      {children}
    </Column>
  );
}

export function SharedChatPage({ id, signedIn, onSignOut }: { id: string; signedIn: boolean; onSignOut: () => void }): ReactNode {
  const { data, error, refetch } = useSharedChatQuery(id, signedIn);
  const member = data === 'member';
  useDocumentTitle(data === undefined || data === 'member' || data.chat.title === '' ? 'Chat' : data.chat.title);
  useEffect(() => {
    if (member) location().replace(routeHash({ kind: 'chat', id }));
  }, [member, id]);
  if (error instanceof NotFoundError) return <Centered><Closed id={id} signedIn={signedIn} onSignOut={onSignOut} /></Centered>;
  if (error !== null && data === undefined) return <Centered><ErrorState title="Could not open this chat" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} /></Centered>;
  if (data === undefined || data === 'member') return <BootLoading />;
  return <Opened page={data} />;
}

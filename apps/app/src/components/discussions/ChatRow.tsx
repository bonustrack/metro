import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import type { Chat } from '@metro-labs/client/api/chats';
import type { Organization } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import type { ChatListField } from '@metro-labs/core/chat-tags';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { InlineRename } from '../ui/InlineRename.js';
import { Marked } from '../ui/Marked.js';
import { LINE_ROW, type LineRename } from '../ui/LineRow.js';
import { AVATAR_SIZE, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ActivityDot } from './ActivityDot.js';
import { Ago } from './Ago.js';
import { ChatRowFields } from './ChatRowFields.js';
import { chatAgentFace, chatRowPreview, hasChatField, visibleChatRowFields, type ChatRowPreview, type VisibleChatField } from '../../lib/chat-fields.js';
import { useKeptUnread } from '../../lib/kept-unread.js';
import { SHRINK } from '../../lib/style.js';

const PREVIEW_ROW_HEIGHT = 67;
const PREVIEW_LINE_HEIGHT = 18;
const LINE_GAP = 2;
const CARD_TITLE_LINE = 22;
const PIN_ROOM = ICON_SIZE.sm + 4;

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: PANE_GUTTER, minHeight: LINE_ROW },
  withAvatar: { gap: 12 },
  withPreview: { minHeight: PREVIEW_ROW_HEIGHT },
  card: { minHeight: 0 },
  cardTitle: { lineHeight: CARD_TITLE_LINE },
  pinRoom: { width: PIN_ROOM, height: 1 },
  pin: { position: 'absolute', top: 0, left: 0, height: CARD_TITLE_LINE, justifyContent: 'center' },
  input: { flex: 1, fontFamily: fontName.sans, fontSize: FONT_SIZE.md },
  preview: { lineHeight: PREVIEW_LINE_HEIGHT },
});

interface PreviewLineProps {
  preview: ChatRowPreview;
  dot: ReactNode;
}

function PreviewLine({ preview, dot }: PreviewLineProps): ReactNode {
  return (
    <Row align="start" gap={10} minHeight={PREVIEW_LINE_HEIGHT}>
      <Column weight={1} minWidth={0}>
        {preview.text === '' ? null : (
          <Text size="xs" color="secondary" numberOfLines={2} style={styles.preview}>
            {preview.prefix === undefined ? null : <Text size="xs" color="danger">{`${preview.prefix} `}</Text>}
            {preview.text}
          </Text>
        )}
      </Column>
      {dot === null ? null : <Row align="center" height={PREVIEW_LINE_HEIGHT}>{dot}</Row>}
    </Row>
  );
}

interface RowBodyProps {
  card: boolean;
  titleNode: ReactNode;
  updatedAt: number;
  preview: ChatRowPreview | null;
  dot: ReactNode;
  visibleFields: readonly VisibleChatField[];
}

function RowBody({ card, titleNode, updatedAt, preview, dot, visibleFields }: RowBodyProps): ReactNode {
  return (
    <Column weight={1} minWidth={0}>
      <Column gap={preview === null ? 0 : LINE_GAP}>
        <Row align={card ? 'start' : 'center'} gap={10}>
          {titleNode}
          <Row align="center" gap={8} height={card ? CARD_TITLE_LINE : undefined}>
            <Ago at={updatedAt} />
            {preview === null ? dot : null}
          </Row>
        </Row>
        {preview === null ? null : <PreviewLine preview={preview} dot={dot} />}
      </Column>
      <ChatRowFields fields={visibleFields} />
    </Column>
  );
}

interface ChatRowProps {
  chat: Chat;
  title: string;
  query: string;
  fields?: readonly ChatListField[];
  draft?: string;
  me: string | null;
  org?: Organization;
  servers?: readonly Server[];
  selected: boolean;
  card?: boolean;
  href: string;
  onPress?: () => void;
  onContextMenu?: (point: ContextMenuPoint) => void;
  rename?: LineRename;
}

function RowAvatar({ chat, servers, show, large }: { chat: Chat; servers?: readonly Server[]; show: boolean; large: boolean }): ReactNode {
  if (!show) return null;
  const avatar = chatAgentFace(chat, servers);
  return <AgentAvatar seed={avatar.seed} src={avatar.avatar} size={large ? AVATAR_SIZE.list : AVATAR_SIZE.pane} />;
}

function rowStyle(card: boolean, showAvatar: boolean, tall: boolean, selectedBg: string | null) {
  return StyleSheet.flatten([
    styles.line,
    card ? styles.card : null,
    showAvatar ? styles.withAvatar : null,
    tall ? styles.withPreview : null,
    selectedBg === null ? null : { backgroundColor: selectedBg },
  ]);
}

function RenameRow({ title, rename, frame, leading, body }: { title: string; rename: LineRename; frame: ReturnType<typeof rowStyle>; leading: ReactNode; body: (titleNode: ReactNode) => ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <View style={frame}>
      {leading}
      {body(
        <InlineRename value={title} label={rename.label} edit={rename.edit} inputStyle={[styles.input, { color: palette.link }]} onRename={rename.onRename} pressToEdit={false}>
          {() => null}
        </InlineRename>,
      )}
    </View>
  );
}

function RowTitle({ title, query }: { title: string; query: string }): ReactNode {
  return (
    <>
      <Text size="md" numberOfLines={1} style={SHRINK}><Marked text={title} query={query} /></Text>
      <Column weight={1} />
    </>
  );
}

function CardTitle({ title, query, pinned }: { title: string; query: string; pinned: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column weight={1} minWidth={0}>
      <Text size="md" fontWeight="medium" style={styles.cardTitle}>
        {pinned ? <View style={styles.pinRoom} /> : null}
        <Marked text={title} query={query} />
      </Text>
      {pinned ? <View style={styles.pin}><Icon name="thumbtack" size={ICON_SIZE.sm} color={palette.sub} /></View> : null}
    </Column>
  );
}

function previewOf({ chat, fields, draft, me, org, servers, card = false }: ChatRowProps): ChatRowPreview | null {
  if (!hasChatField(fields, 'lastMessage')) return null;
  const preview = chatRowPreview(chat, draft, me, org, servers);
  return card && preview.text === '' ? null : preview;
}

function useShownActivity(chat: Chat, selected: boolean): Chat['activity'] {
  const kept = useKeptUnread() === chat.id;
  return selected && !kept && chat.activity === 'unread' ? null : chat.activity;
}

export function ChatRow(props: ChatRowProps): ReactNode {
  const { chat, title, query, fields, org, servers, selected, card = false, href, onPress, onContextMenu, rename } = props;
  const palette = useKitPalette();
  const activity = useShownActivity(chat, selected);
  const showAvatar = hasChatField(fields, 'avatar');
  const visibleFields = visibleChatRowFields(chat, fields, org, servers);
  const preview = previewOf(props);
  const frame = rowStyle(card, showAvatar, preview !== null, selected && !card ? palette.border : null);
  const leading = <RowAvatar chat={chat} servers={servers} show={showAvatar} large={preview !== null} />;
  const dot = activity === null ? null : <ActivityDot activity={activity} />;
  const body = (titleNode: ReactNode): ReactNode => <RowBody card={card} titleNode={titleNode} updatedAt={chat.updatedAt} preview={preview} dot={dot} visibleFields={visibleFields} />;

  if (rename !== undefined && rename.edit.draft !== null) {
    return <RenameRow title={title} rename={rename} frame={frame} leading={leading} body={body} />;
  }

  return (
    <RouteLink to={href} label={title} style={frame} onPress={onPress} onContextMenu={onContextMenu}>
      {leading}
      {body(card ? <CardTitle title={title} query={query} pinned={chat.pinned} /> : <RowTitle title={title} query={query} />)}
    </RouteLink>
  );
}

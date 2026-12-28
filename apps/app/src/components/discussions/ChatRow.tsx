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
import { RouteLink } from '../RouteLink.js';
import { InlineRename } from '../ui/InlineRename.js';
import { Marked } from '../ui/Marked.js';
import { LINE_ROW, type LineRename } from '../ui/LineRow.js';
import { AVATAR_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ActivityDot } from './ActivityDot.js';
import { Ago } from './Ago.js';
import { ChatRowFields } from './ChatRowFields.js';
import { chatAgentFace, chatRowPreview, hasChatField, visibleChatRowFields, type ChatRowPreview, type VisibleChatField } from '../../lib/chat-fields.js';
import { useKeptUnread } from '../../lib/kept-unread.js';
import { SHRINK } from '../../lib/style.js';

const PREVIEW_ROW_HEIGHT = 67;
const PREVIEW_LINE_HEIGHT = 18;
const LINE_GAP = 2;

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: PANE_GUTTER, minHeight: LINE_ROW },
  withAvatar: { gap: 12 },
  withPreview: { minHeight: PREVIEW_ROW_HEIGHT },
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
  titleNode: ReactNode;
  updatedAt: number;
  preview: ChatRowPreview | null;
  dot: ReactNode;
  visibleFields: readonly VisibleChatField[];
}

function RowBody({ titleNode, updatedAt, preview, dot, visibleFields }: RowBodyProps): ReactNode {
  return (
    <Column weight={1} minWidth={0}>
      <Column gap={preview === null ? 0 : LINE_GAP}>
        <Row align="center" gap={10}>
          {titleNode}
          <Row align="center" gap={8}>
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
  href: string;
  onContextMenu?: (point: ContextMenuPoint) => void;
  rename?: LineRename;
}

function RowAvatar({ chat, servers, show, large }: { chat: Chat; servers?: readonly Server[]; show: boolean; large: boolean }): ReactNode {
  if (!show) return null;
  const avatar = chatAgentFace(chat, servers);
  return <AgentAvatar seed={avatar.seed} src={avatar.avatar} size={large ? AVATAR_SIZE.list : AVATAR_SIZE.pane} />;
}

function rowStyle(showAvatar: boolean, showLastMessage: boolean, selected: boolean, selectedBg: string) {
  return StyleSheet.flatten([
    styles.line,
    showAvatar ? styles.withAvatar : null,
    showLastMessage ? styles.withPreview : null,
    selected ? { backgroundColor: selectedBg } : null,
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

export function ChatRow({ chat, title, query, fields, draft, me, org, servers, selected, href, onContextMenu, rename }: ChatRowProps): ReactNode {
  const palette = useKitPalette();
  const kept = useKeptUnread() === chat.id;
  const activity = selected && !kept && chat.activity === 'unread' ? null : chat.activity;
  const showAvatar = hasChatField(fields, 'avatar');
  const showLastMessage = hasChatField(fields, 'lastMessage');
  const visibleFields = visibleChatRowFields(chat, fields, org, servers);
  const preview = showLastMessage ? chatRowPreview(chat, draft, me, org, servers) : null;
  const frame = rowStyle(showAvatar, showLastMessage, selected, palette.border);
  const leading = <RowAvatar chat={chat} servers={servers} show={showAvatar} large={showLastMessage} />;
  const dot = activity === null ? null : <ActivityDot activity={activity} />;
  const body = (titleNode: ReactNode): ReactNode => <RowBody titleNode={titleNode} updatedAt={chat.updatedAt} preview={preview} dot={dot} visibleFields={visibleFields} />;

  if (rename !== undefined && rename.edit.draft !== null) {
    return <RenameRow title={title} rename={rename} frame={frame} leading={leading} body={body} />;
  }

  return (
    <RouteLink to={href} label={title} style={frame} onContextMenu={onContextMenu}>
      {leading}
      {body(
        <>
          <Text size="md" numberOfLines={1} style={SHRINK}><Marked text={title} query={query} /></Text>
          <Column weight={1} />
        </>,
      )}
    </RouteLink>
  );
}

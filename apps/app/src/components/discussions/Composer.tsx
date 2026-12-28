import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, View, type NativeSyntheticEvent, type TextInput, type TextInputKeyPressEventData } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { CHAT_FILE_MAX, CHAT_TEXT_MAX } from '@metro-labs/core/chat';
import { Icon } from '../Icon.js';
import { topTip } from '../shell/RailTip.js';
import { CHAT_LINE, CHAT_WIDTH, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { AttachButton, PickedChips } from './ComposerFiles.js';
import { DictateButton, DictationBar, joinDictationMenu } from './ComposerDictation.js';
import { JumpToLatest } from './JumpToLatest.js';
import type { SkillSource } from '@metro-labs/client/api/chat-skills';
import { ChatMenuView, MentionMenuView, useComposerMenus, type FieldMenu } from './ComposerMentions.js';
import { SkillMenuAnchor } from './ComposerSkills.js';
import type { ChatLinkChoice } from '../../lib/chat-link-choices.js';
import { useWireText, type WireText } from '../../lib/use-wire-text.js';
import type { MentionChoice } from '../../lib/mention-menu.js';
import { addPicked, type PickedFile } from '../../lib/chat-files.js';
import { composerAction } from '../../lib/chat-order.js';
import { sendDraft, type Draft } from '../../lib/chat-outbox.js';
import { NO_RECALL, recallStep, type Recall, type RecallKey } from '../../lib/chat-recall.js';
import { pickChatFiles, releasePicked, usePastedFiles } from '../../lib/chat-pick.js';
import { useFocusHandover } from '../../lib/composer-focus.js';
import { useKeyboardShown } from '../../lib/keyboard-shown.js';
import { useIsNarrow } from '../../lib/media.js';
import { queryError } from '../../lib/queries.js';
import { CENTER_SELF, webOnly, WEB } from '../../lib/style.js';
import { useAction } from '../../lib/use-action.js';
import { useComposerDictation, type ComposerDictationState } from '../../lib/use-composer-dictation.js';

const DOCKED = webOnly({ position: 'sticky', bottom: 0, zIndex: 3 });
const TEXT_CURSOR = webOnly({ cursor: 'text' });
const LINE = CHAT_LINE;
const FIELD_X = 8;
const FIELD = { autoCapitalize: 'sentences', autoCorrect: true, ...(WEB ? { rows: 1 } : null) } as const;
const STOP = 14;
const BAR = 40;
const UNDER_ROW = 38;
const INLINE_PAD = (BAR - LINE) / 2;

const styles = StyleSheet.create({
  stop: { width: STOP, height: STOP, borderRadius: 3 },
  slot: { width: BAR, height: BAR, alignItems: 'center', justifyContent: 'center' },
});

interface ComposerProps {
  placeholder: string;
  waiting: boolean;
  locked?: boolean;
  blocked: string | null;
  blockedElsewhere?: boolean;
  docked?: boolean;
  pending?: boolean;
  footer?: ReactNode;
  above?: ReactNode;
  autoFocus?: boolean;
  rows?: number;
  attach?: boolean;
  fileMax?: number;
  keepUntilSent?: boolean;
  onSend: (text: string, files: PickedFile[]) => Promise<void>;
  onStop?: () => void;
  stopping?: boolean;
  sendWhileAnswering?: boolean;
  history?: readonly string[];
  draft?: { read: () => string; keep: (text: string) => void };
  skillsOf?: SkillSource | null;
  mentionsOf?: readonly MentionChoice[] | null;
  chatsOf?: readonly ChatLinkChoice[];
}

const plainEnter = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): boolean => {
  const native: { key?: string; shiftKey?: boolean; isComposing?: boolean } = event.nativeEvent;
  return WEB && native.key === 'Enter' && native.shiftKey !== true && native.isComposing !== true;
};

interface ArrowEvent {
  key?: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  target?: { selectionStart?: number | null } | null;
}

const ARROWS: Record<string, RecallKey> = { ArrowUp: 'up', ArrowDown: 'down' };

function arrowOf(native: ArrowEvent): RecallKey | null {
  const held = [native.shiftKey, native.altKey, native.ctrlKey, native.metaKey, native.isComposing].includes(true);
  return WEB && !held ? (ARROWS[native.key ?? ''] ?? null) : null;
}

function onFirstLine(native: ArrowEvent, text: string): boolean {
  const caret = native.target?.selectionStart;
  return typeof caret === 'number' ? !text.slice(0, caret).includes('\n') : text === '';
}

function StopSquare(): ReactNode {
  const palette = useKitPalette();
  return <View style={StyleSheet.flatten([styles.stop, { backgroundColor: palette.bg }])} />;
}

interface ActionProps {
  filled: boolean;
  ready: boolean;
  busy: boolean;
  onSend: () => void;
  onStop?: () => void;
  stopping: boolean;
  sendFirst: boolean;
}

function Action({ filled, ready, busy, onSend, onStop, stopping, sendFirst }: ActionProps): ReactNode {
  const palette = useKitPalette();
  const shown = composerAction(onStop !== undefined, filled, sendFirst);
  if (shown === 'stop') return <Button variant="primary" size="md" uniform pill accessibilityLabel="Stop" disabled={stopping} onPress={onStop} icon={<StopSquare />} />;
  return (
    <Button
      variant="primary"
      size="md"
      uniform
      pill
      tintBg={palette.primary}
      accessibilityLabel="Send"
      loading={busy}
      disabled={!ready}
      onPress={onSend}
      icon={<Icon name="arrowUp" size={ICON_SIZE.md} color={palette.bg} />}
    />
  );
}

interface FieldProps {
  rows: number;
  value: WireText;
  setText: (text: string) => void;
  placeholder: string;
  autoFocus: boolean;
  history: readonly string[];
  onEnter: () => void;
  input: RefObject<TextInput | null>;
  menu: FieldMenu;
}

function Field({ rows, value: { wire, setWire, text }, setText, placeholder, autoFocus, history, onEnter, input, menu }: FieldProps): ReactNode {
  const tall = LINE * rows + 2 * INLINE_PAD;
  const palette = useKitPalette();
  const [placed, setPlaced] = useState(false);
  const [recall, setRecall] = useState<Recall>(NO_RECALL);
  const browse = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): boolean => {
    const native: ArrowEvent = event.nativeEvent;
    const key = arrowOf(native);
    const moved = key === null ? null : recallStep(history, recall, wire, key, onFirstLine(native, text));
    if (moved === null) return false;
    event.preventDefault();
    setRecall(moved.state);
    setWire(moved.text);
    return true;
  };
  const keys = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): void => {
    if (menu.onKey(event) || browse(event) || !plainEnter(event)) return;
    event.preventDefault();
    onEnter();
  };
  return (
    <Column weight={1} minWidth={0} minHeight={tall} onLayout={() => { setPlaced(true); }}>
      {placed ? (
        <TextField
          ref={input}
          value={text}
          onChangeText={setText}
          placeholder={placeholder}
          variant="longText"
          appearance="plain"
          autoGrow
          fontSize={FONT_SIZE.md}
          fontFamily={fontName.sans}
          color={palette.link}
          placeholderColor={palette.sub}
          paddingX={FIELD_X}
          paddingTop={INLINE_PAD}
          paddingBottom={INLINE_PAD}
          lineHeight={LINE}
          minHeight={tall}
          maxHeight={210}
          maxLength={CHAT_TEXT_MAX}
          autoFocus={autoFocus}
          onKeyPress={keys}
          selection={menu.selection}
          onSelectionChange={menu.onSelection}
          {...FIELD}
        />
      ) : null}
    </Column>
  );
}

interface BoxProps {
  hint: string | null;
  field: ReactNode;
  action: ReactNode;
  chips: ReactNode;
  notes: ReactNode;
  under: ReactNode;
  floating: boolean;
  onFocus: () => void;
}

function Box({ hint, field, action, chips, notes, under, floating, onFocus }: BoxProps): ReactNode {
  const palette = useKitPalette();
  const tip = hint === null ? null : topTip(hint);
  const lifted = floating ? webOnly({ boxShadow: `0 8px 28px ${palette.bg}` }) : undefined;
  return (
    <Pressable accessible={false} onPress={onFocus} style={TEXT_CURSOR}>
      <Column radius="sm" gap={2} padding={{ x: 10, top: 8, bottom: 8 }} background={palette.border} style={lifted}>
        {notes}
        {chips}
        <Row>{field}</Row>
        <Row align="center" gap={4} minHeight={UNDER_ROW}>
          {under}
          <View style={styles.slot} onPointerEnter={tip?.onHoverIn} onPointerLeave={tip?.onHoverOut}>{action}</View>
        </Row>
      </Column>
    </Pressable>
  );
}

function Under({ buttons, footer, dictation, disabled }: { buttons: ReactNode; footer: ReactNode; dictation: ComposerDictationState; disabled: boolean }): ReactNode {
  return (
    <>
      {dictation.active ? <DictationBar state={dictation} /> : <>{buttons}<Column weight={1} />{footer}</>}
      {!dictation.active || dictation.holding ? <DictateButton state={dictation} disabled={disabled} /> : null}
    </>
  );
}

function Notes({ blocked, refused, failed }: { blocked: string | null; refused: string | null; failed: string | null }): ReactNode {
  if (blocked === null && refused === null && failed === null) return null;
  return (
    <Column gap={6} padding={{ x: FIELD_X, top: 4 }}>
      {blocked === null ? null : <Text size="sm" color="secondary">{blocked}</Text>}
      {refused === null ? null : <Text size="sm" color="danger">{refused}</Text>}
      {failed === null ? null : <Text size="sm" color="danger">{failed}</Text>}
    </Column>
  );
}

const NO_HISTORY: readonly string[] = [];

const WAIT = (): void => undefined;

const filledDraft = (text: string, files: readonly PickedFile[]): boolean => text.trim() !== '' || files.length > 0;

const blockWords = (props: ComposerProps): { note: string | null; hint: string | null } => (props.blockedElsewhere === true ? { note: null, hint: props.blocked } : { note: props.blocked, hint: null });

const sendable = (filled: boolean, busy: boolean, props: ComposerProps): boolean => filled && !busy && !props.waiting && props.locked !== true && props.blocked === null;

interface ComposerFiles {
  files: PickedFile[];
  refused: string | null;
  pick: () => void;
  remove: (key: string) => void;
  put: (files: PickedFile[]) => void;
}

function useComposerFiles(attach: boolean, max: number): ComposerFiles {
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  const add = (picked: PickedFile[]): void => {
    if (picked.length === 0) return;
    const added = addPicked(files, picked, max);
    for (const file of picked) if (!added.files.includes(file)) releasePicked(file);
    setFiles(added.files);
    setRefused(added.refused);
  };
  usePastedFiles(attach, add);
  const pick = (): void => {
    pickChatFiles()
      .then(add)
      .catch((err: unknown) => { setRefused(queryError(err, 'The files could not be read.')); });
  };
  const remove = (key: string): void => {
    for (const file of files) if (file.key === key) releasePicked(file);
    setFiles(files.filter((file) => file.key !== key));
    setRefused(null);
  };
  const put = (next: PickedFile[]): void => {
    setFiles(next);
    setRefused(null);
  };
  return { files, refused, pick, remove, put };
}

export function DockFrame({ children }: { children: ReactNode }): ReactNode {
  return <Frame docked>{children}</Frame>;
}

function Frame({ docked, above, children }: { docked: boolean; above?: ReactNode; children: ReactNode }): ReactNode {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardShown();
  if (!docked) return children;
  return (
    <Column style={DOCKED}>
      <Column width="100%" maxWidth={CHAT_WIDTH + 2 * PANE_GUTTER} padding={{ x: PANE_GUTTER, bottom: PANE_GUTTER + (keyboard ? 0 : insets.bottom) }} style={CENTER_SELF}>
        <JumpToLatest />
        {above}
        {children}
      </Column>
    </Column>
  );
}

interface Sending {
  busy: boolean;
  failed: string | null;
  start: (draft: Draft, run: () => Promise<void>) => void;
}

function useSending(keep: boolean, current: () => Draft, put: (draft: Draft) => void): Sending {
  const { busy, error: failed, run: act } = useAction();
  const start = (draft: Draft, run: () => Promise<void>): void => {
    if (!WEB) Keyboard.dismiss();
    act(() => sendDraft({ keep, draft, current, put, run }), 'The message was not sent.');
  };
  return { busy, failed, start };
}

function attachOf(props: ComposerProps, busy: boolean, pick: () => void): ReactNode {
  if (props.attach !== true) return null;
  return <AttachButton disabled={busy} onPick={props.pending === true ? WAIT : pick} />;
}

const dictateDisabled = (busy: boolean, props: ComposerProps): boolean => busy || props.pending === true;

const fieldPlaceholder = (phase: ComposerDictationState['phase'], fallback: string): string => (phase === 'listening' ? 'Listening...' : fallback);

export function Composer(props: ComposerProps): ReactNode {
  const { docked = false, attach = false, onSend } = props;
  const narrow = useIsNarrow();
  const value = useWireText(props.draft);
  const { wire, setWire, text, setText } = value;
  const picked = useComposerFiles(attach && props.pending !== true, props.fileMax ?? CHAT_FILE_MAX);
  const files = attach ? picked.files : [];
  const latest = useRef<Draft>({ text: wire, files });
  latest.current = { text: wire, files };
  const sending = useSending(props.keepUntilSent === true, () => latest.current, (draft) => {
    setWire(draft.text);
    picked.put(draft.files);
  });
  const block = blockWords(props);
  const filled = filledDraft(text, files);
  const ready = sendable(filled, sending.busy, props);
  const input = useRef<TextInput | null>(null);
  useFocusHandover(input);
  const dictateOff = dictateDisabled(sending.busy, props);
  const dictation = useComposerDictation({ text, setText, disabled: dictateOff, input });
  const send = (): void => {
    const nextText = value.wireOf(dictation.commitForSend());
    if (!sendable(filledDraft(nextText, files), sending.busy, props)) return;
    sending.start({ text: nextText, files }, () => onSend(nextText.trim(), files));
  };
  const buttons = attachOf(props, sending.busy, picked.pick);
  const { skills, mentions, chats, field: rawMenu } = useComposerMenus(props, value, input);
  const menu = joinDictationMenu(dictation, rawMenu);
  const editText = (next: string): void => {
    dictation.onUserEdit();
    setText(next);
  };
  return (
    <Frame docked={docked} above={props.above}>
      <SkillMenuAnchor menu={skills}>
        <MentionMenuView menu={mentions} />
        <ChatMenuView menu={chats} />
        <Box
          hint={block.hint}
          notes={<Notes blocked={block.note} refused={picked.refused} failed={sending.failed ?? dictation.error} />}
          under={<Under buttons={buttons} footer={props.footer} dictation={dictation} disabled={dictateOff} />}
          floating={docked}
          field={<Field rows={props.rows ?? 1} value={value} setText={editText} placeholder={fieldPlaceholder(dictation.phase, props.placeholder)} autoFocus={props.autoFocus === true && !narrow} history={props.history ?? NO_HISTORY} onEnter={send} input={input} menu={menu} />}
          action={<Action filled={filled} ready={ready} busy={sending.busy} onSend={send} onStop={props.onStop} stopping={props.stopping === true} sendFirst={props.sendWhileAnswering === true} />}
          chips={<PickedChips files={files} onRemove={picked.remove} />}
          onFocus={() => { input.current?.focus(); }}
        />
      </SkillMenuAnchor>
    </Frame>
  );
}

import { Fragment, type ReactNode, type RefObject, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type NativeSyntheticEvent, type TextInput, type TextInputKeyPressEventData } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { CHAT_TEXT_MAX } from '@metro-labs/core/chat';
import { Icon } from '../Icon.js';
import { GradientFade } from '../ui/GradientFade.js';
import { CHAT_LINE, CHAT_WIDTH, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { AttachButtons, AttachPlaceholder, PickedChips } from './ComposerFiles.js';
import { SkillMenuAnchor, useSkillMenu, type SkillMenu } from './ComposerSkills.js';
import { addPicked, type PickedFile } from '../../lib/chat-files.js';
import { composerAction } from '../../lib/chat-order.js';
import { sendDraft, type Draft } from '../../lib/chat-outbox.js';
import { NO_RECALL, recallStep, type Recall, type RecallKey } from '../../lib/chat-recall.js';
import { pickChatFiles, releasePicked, usePastedFiles, type PickSource } from '../../lib/chat-pick.js';
import { queryError } from '../../lib/queries.js';
import { CENTER_SELF, webOnly, WEB } from '../../lib/style.js';

const DOCKED = webOnly({ position: 'sticky', bottom: 0, zIndex: 3 });
const FADE = 12;
const TEXT_CURSOR = webOnly({ cursor: 'text' });
const LINE = CHAT_LINE;
const FIELD_X = 8;
const FIELD_TOP = 4;
const FIELD_BOTTOM = 8;
const FIELD = { autoCapitalize: 'sentences', autoCorrect: true } as const;
const STOP = 14;
const BAR = 40;
const UNDER_ROW = 38;
const INLINE_PAD = (BAR - LINE) / 2;

const styles = StyleSheet.create({
  stop: { width: STOP, height: STOP, borderRadius: 3 },
  fade: { position: 'absolute', left: 0, right: 0, top: -FADE, pointerEvents: 'none' },
  slot: { width: BAR, height: BAR, alignItems: 'center', justifyContent: 'center' },
});

interface ComposerProps {
  placeholder: string;
  waiting: boolean;
  locked?: boolean;
  blocked: string | null;
  docked?: boolean;
  pending?: boolean;
  footer?: ReactNode;
  autoFocus?: boolean;
  rows?: number;
  attach?: boolean;
  keepUntilSent?: boolean;
  onSend: (text: string, files: PickedFile[]) => Promise<void>;
  onStop?: () => void;
  stopping?: boolean;
  sendWhileAnswering?: boolean;
  history?: readonly string[];
  draft?: { read: () => string; keep: (text: string) => void };
  skillsOf?: string | null;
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
  if (shown === 'none') return null;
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
  centered: boolean;
  text: string;
  setText: (text: string) => void;
  placeholder: string;
  disabled: boolean;
  autoFocus: boolean;
  history: readonly string[];
  onEnter: () => void;
  input: RefObject<TextInput | null>;
  menu: SkillMenu;
}

function Field({ rows, centered, text, setText, placeholder, disabled, autoFocus, history, onEnter, input, menu }: FieldProps): ReactNode {
  const top = centered ? INLINE_PAD : FIELD_TOP;
  const bottom = centered ? INLINE_PAD : FIELD_BOTTOM;
  const tall = LINE * rows + top + bottom;
  const palette = useKitPalette();
  const [placed, setPlaced] = useState(false);
  const [recall, setRecall] = useState<Recall>(NO_RECALL);
  const browse = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): boolean => {
    const native: ArrowEvent = event.nativeEvent;
    const key = arrowOf(native);
    const moved = key === null ? null : recallStep(history, recall, text, key, onFirstLine(native, text));
    if (moved === null) return false;
    event.preventDefault();
    setRecall(moved.state);
    setText(moved.text);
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
          rows={1}
          fontSize={FONT_SIZE.md}
          fontFamily={fontName.sans}
          color={palette.link}
          placeholderColor={palette.sub}
          paddingX={FIELD_X}
          paddingTop={top}
          paddingBottom={bottom}
          lineHeight={LINE}
          minHeight={tall}
          maxHeight={210}
          maxLength={CHAT_TEXT_MAX}
          disabled={disabled}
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
  field: ReactNode;
  action: ReactNode;
  attach: ReactNode;
  chips: ReactNode;
  inline: boolean;
  onFocus: () => void;
}

function Stacked({ field, action, attach }: Pick<BoxProps, 'field' | 'action' | 'attach'>): ReactNode {
  return (
    <Fragment>
      <Row>{field}</Row>
      <Row align="center" gap={4} height={BAR}>
        {attach}
        <Column weight={1} />
        {action}
      </Row>
    </Fragment>
  );
}

function Box({ field, action, attach, chips, inline, onFocus }: BoxProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Pressable accessible={false} onPress={onFocus} style={TEXT_CURSOR}>
      <Column radius="sm" padding={{ x: 11, top: 10, bottom: 10 }} background={palette.border}>
        {chips}
        {inline ? (
          <Row align="end" gap={8}>
            {field}
            <View style={styles.slot}>{action}</View>
          </Row>
        ) : (
          <Stacked field={field} action={action} attach={attach} />
        )}
      </Column>
    </Pressable>
  );
}

function Under({ buttons, footer }: { buttons: ReactNode; footer: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={4} minHeight={UNDER_ROW}>
      {buttons}
      <Column weight={1} />
      {footer}
    </Row>
  );
}

function Notes({ refused, failed }: { refused: string | null; failed: string | null }): ReactNode {
  if (refused === null && failed === null) return null;
  return (
    <Column gap={6}>
      {refused === null ? null : <Text size="sm" color="danger">{refused}</Text>}
      {failed === null ? null : <Text size="sm" color="danger">{failed}</Text>}
    </Column>
  );
}

const NO_HISTORY: readonly string[] = [];

const filledDraft = (text: string, files: readonly PickedFile[]): boolean => text.trim() !== '' || files.length > 0;

const sendable = (filled: boolean, busy: boolean, props: ComposerProps): boolean => filled && !busy && !props.waiting && props.locked !== true && props.blocked === null;

const fieldOf = (props: ComposerProps): { placeholder: string; disabled: boolean } => ({ placeholder: props.blocked ?? props.placeholder, disabled: props.locked === true || props.blocked !== null });

interface ComposerFiles {
  files: PickedFile[];
  refused: string | null;
  pick: (source: PickSource) => void;
  remove: (key: string) => void;
  put: (files: PickedFile[]) => void;
}

function useComposerFiles(attach: boolean): ComposerFiles {
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  const add = (picked: PickedFile[]): void => {
    if (picked.length === 0) return;
    const added = addPicked(files, picked);
    for (const file of picked) if (!added.files.includes(file)) releasePicked(file);
    setFiles(added.files);
    setRefused(added.refused);
  };
  usePastedFiles(attach, add);
  const pick = (source: PickSource): void => {
    pickChatFiles(source)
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

interface FrameProps {
  docked: boolean;
  inset: number;
  notes: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}

function Frame({ docked, inset, notes, footer, children }: FrameProps): ReactNode {
  const palette = useKitPalette();
  if (!docked)
    return (
      <Column gap={6}>
        {children}
        {notes}
      </Column>
    );
  return (
    <Column background={palette.bg} style={DOCKED}>
      <View style={styles.fade}>
        <GradientFade color={palette.bg} height={FADE} solid="bottom" />
      </View>
      <Column gap={6} width="100%" maxWidth={CHAT_WIDTH + 2 * PANE_GUTTER} padding={{ x: PANE_GUTTER, bottom: PANE_GUTTER + inset }} style={CENTER_SELF}>
        {notes}
        {children}
        {footer}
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
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const start = (draft: Draft, run: () => Promise<void>): void => {
    setBusy(true);
    setFailed(null);
    sendDraft({ keep, draft, current, put, run })
      .catch((err: unknown) => { setFailed(queryError(err, 'The message was not sent.')); })
      .finally(() => { setBusy(false); });
  };
  return { busy, failed, start };
}

export function Composer(props: ComposerProps): ReactNode {
  const { docked = false, attach = false, onSend } = props;
  const insets = useSafeAreaInsets();
  const [text, setShown] = useState(() => props.draft?.read() ?? '');
  const setText = (next: string): void => {
    setShown(next);
    props.draft?.keep(next);
  };
  const picked = useComposerFiles(attach);
  const files = attach ? picked.files : [];
  const latest = useRef<Draft>({ text, files });
  latest.current = { text, files };
  const sending = useSending(props.keepUntilSent === true, () => latest.current, (draft) => {
    setText(draft.text);
    picked.put(draft.files);
  });
  const filled = filledDraft(text, files);
  const ready = sendable(filled, sending.busy, props);
  const field = fieldOf(props);
  const send = (): void => {
    if (!ready) return;
    sending.start({ text, files }, () => onSend(text.trim(), files));
  };
  const buttons = props.pending === true ? <AttachPlaceholder /> : attach ? <AttachButtons disabled={sending.busy} onPick={picked.pick} /> : null;
  const input = useRef<TextInput | null>(null);
  const menu = useSkillMenu(props.skillsOf ?? null, text, setText, input);
  return (
    <Frame docked={docked} inset={insets.bottom} notes={<Notes refused={picked.refused} failed={sending.failed} />} footer={<Under buttons={buttons} footer={props.footer} />}>
      <SkillMenuAnchor menu={menu}>
        <Box
          field={<Field rows={props.rows ?? 1} centered={docked} text={text} setText={setText} placeholder={field.placeholder} disabled={field.disabled} autoFocus={props.autoFocus === true} history={props.history ?? NO_HISTORY} onEnter={send} input={input} menu={menu} />}
          action={<Action filled={filled} ready={ready} busy={sending.busy} onSend={send} onStop={props.onStop} stopping={props.stopping === true} sendFirst={props.sendWhileAnswering === true} />}
          attach={docked ? null : buttons}
          chips={<PickedChips files={files} onRemove={picked.remove} />}
          inline={docked}
          onFocus={() => { input.current?.focus(); }}
        />
      </SkillMenuAnchor>
    </Frame>
  );
}

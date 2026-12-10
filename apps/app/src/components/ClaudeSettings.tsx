import { type ReactNode, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { FormField, FormFieldSkeleton } from './FormField.js';
import { Text } from '@stage-labs/kit/react-native/text';
import { FieldLabel } from './FieldLabel.js';
import { ErrorState } from './ui/ErrorState.js';
import { Skeleton, SkeletonBlock, SkeletonText, type SkeletonWidth } from './ui/Skeleton.js';
import { ClaudeSetup } from './ClaudeSetup.js';
import { ClaudeSession } from './ClaudeSession.js';
import { Group, Groups } from './ui/Group.js';
import { Block, NoteRow } from './settings/rows.js';
import { GROW } from '../lib/style.js';
import { saveClaudeSettings, type ClaudeSettingsFile } from '@metro-labs/client/api/claude';
import { queryError, refresh, useClaudeSettingsQuery } from '../lib/queries.js';
import { whenLabel } from '@metro-labs/client/api/when';
import { useDocumentTitle } from '../lib/title.js';
import { useTechnicalDetails } from '../lib/technical.js';

const WHAT = 'Claude Code’s own settings files, for advanced changes. They apply at the next start.';
const NO_FILE = 'Claude Code has left no settings file on this machine.';
const EDITOR = { minHeight: 420, lineHeight: 22 } as const;
const EMPTY = '{\n  \n}\n';
const INDENT = 2;
const SPACE = 4;
const FILE_GAP = 16;
const JSON_LABEL = 'Settings JSON';
const SCOPE_PENDING = 84;
const PATH_PENDING = 247;
const CHANGED_PENDING = 156;
const SAVE = { width: 74, height: 48 } as const;
const FORMAT = { width: 82, height: 40 } as const;
const REVERT = { width: 78, height: 40 } as const;
const JSON_PENDING: readonly { depth: number; width: SkeletonWidth }[] = [
  { depth: 0, width: 6 },
  { depth: 1, width: 51 },
  { depth: 2, width: 201 },
  { depth: 2, width: 255 },
  { depth: 2, width: 416 },
  { depth: 2, width: 464 },
  { depth: 1, width: 10 },
  { depth: 1, width: 68 },
  { depth: 2, width: 107 },
  { depth: 3, width: 6 },
  { depth: 4, width: 67 },
  { depth: 5, width: 6 },
  { depth: 6, width: 135 },
  { depth: 6, width: 125 },
  { depth: 0, width: 634 },
  { depth: 6, width: 396 },
  { depth: 5, width: 6 },
  { depth: 4, width: 6 },
  { depth: 3, width: 10 },
];

const styles = StyleSheet.create({
  area: { minHeight: EDITOR.minHeight },
  line: { height: EDITOR.lineHeight, justifyContent: 'center' },
  button: { alignSelf: 'flex-start' },
});

const scopeLabel = (file: ClaudeSettingsFile): string =>
  file.scope === 'user' ? 'This machine' : file.scope === 'local' ? 'Project, not shared' : 'Project';

function parseError(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return 'Settings must be a JSON object, in braces.';
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'That is not valid JSON.';
  }
}

function FilePicker({ files, chosen, onPick }: { files: ClaudeSettingsFile[]; chosen: string; onPick: (id: string) => void }): ReactNode {
  if (files.length < 2) return null;
  return (
    <Row gap={8} wrap>
      {files.map((file) => (
        <Button
          key={file.id}
          size="md"
          color={file.id === chosen ? 'primary' : 'secondary'}
          label={file.scope === 'user' ? 'This machine' : `${file.label.split('/').pop() ?? file.label}${file.scope === 'local' ? ' (local)' : ''}`}
          onPress={() => {
            onPick(file.id);
          }}
        />
      ))}
    </Row>
  );
}

function NoteLines({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={2}>{children}</Column>;
}

function EditorFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={12}>{children}</Column>;
}

function ActionsFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row gap={12} align="center" wrap>
      {children}
    </Row>
  );
}

function FileNote({ file }: { file: ClaudeSettingsFile }): ReactNode {
  const technical = useTechnicalDetails();
  return (
    <NoteLines>
      <FieldLabel>{scopeLabel(file)}</FieldLabel>
      {technical ? (
        <Text size="md" color="secondary">
          {file.path}
        </Text>
      ) : null}
      <Text size="md" color="secondary">
        {file.modifiedAt === null ? 'No file yet. Saving writes one.' : `Last changed ${whenLabel(file.modifiedAt)}.`}
      </Text>
    </NoteLines>
  );
}

interface EditorProps {
  file: ClaudeSettingsFile;
  draft: string | null;
  onEdit: (text: string) => void;
  onSaved: () => void;
}

interface ActionsProps {
  busy: boolean;
  ready: boolean;
  changed: boolean;
  note: string | null;
  error: string | null;
  onSave: () => void;
  onFormat: () => void;
  onRevert: () => void;
}

function Actions({ busy, ready, changed, note, error, onSave, onFormat, onRevert }: ActionsProps): ReactNode {
  return (
    <ActionsFrame>
      <Button variant="primary" size="lg" label={busy ? 'Saving…' : 'Save'} loading={busy} disabled={busy || !ready || !changed} onPress={onSave} />
      <Button size="md" color="secondary" label="Format" disabled={busy || !ready} onPress={onFormat} />
      <Button size="md" color="secondary" label="Revert" disabled={busy || !changed} onPress={onRevert} />
      {note === null ? null : (
        <Text size="md" color="secondary">
          {note}
        </Text>
      )}
      {error === null ? null : (
        <Text size="md" color="danger">
          {error}
        </Text>
      )}
    </ActionsFrame>
  );
}

function Editor({ file, draft, onEdit, onSaved }: EditorProps): ReactNode {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? (file.exists ? file.text : EMPTY);
  const broken = useMemo(() => parseError(shown), [shown]);
  const save = (): void => {
    setBusy(true);
    setError(null);
    setNote(null);
    saveClaudeSettings(file.id, shown, file.modifiedAt)
      .then(async () => {
        onSaved();
        await refresh(client, 'claude-settings');
        setNote('Saved. The next Claude Code session on this machine reads it.');
      })
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not save the settings.'));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <EditorFrame>
      <FormField label={JSON_LABEL}
        name="claude-settings"
        value={shown}
        disabled={busy || !file.editable}
        onChangeText={onEdit}
        style={[GROW, EDITOR]}
        inputProps={{ multiline: true, autoCapitalize: 'none', autoCorrect: false, spellCheck: false }}
      />
      {broken === null ? null : (
        <Text size="md" color="danger">
          {broken}
        </Text>
      )}
      <Actions
        busy={busy}
        ready={broken === null && file.editable}
        changed={shown !== file.text}
        note={note}
        error={error}
        onSave={save}
        onFormat={() => {
          onEdit(`${JSON.stringify(JSON.parse(shown), null, INDENT)}\n`);
        }}
        onRevert={() => {
          onSaved();
          setNote(null);
        }}
      />
    </EditorFrame>
  );
}

function FileEditor({ files }: { files: ClaudeSettingsFile[] }): ReactNode {
  const [chosen, setChosen] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const file = files.find((f) => f.id === chosen) ?? files[0];
  if (file === undefined) return <NoteRow text={NO_FILE} />;
  return (
    <Block gap={FILE_GAP}>
      <FilePicker
        files={files}
        chosen={file.id}
        onPick={(id) => {
          setChosen(id);
          setDraft(null);
        }}
      />
      <FileNote file={file} />
      {file.editable ? null : (
        <Text size="xs" color="secondary">
          This file is too large to edit here.
        </Text>
      )}
      <Editor
        file={file}
        draft={draft?.id === file.id ? draft.text : null}
        onEdit={(text) => {
          setDraft({ id: file.id, text });
        }}
        onSaved={() => {
          setDraft(null);
        }}
      />
    </Block>
  );
}

function JsonLine({ depth, width }: { depth: number; width: SkeletonWidth }): ReactNode {
  return (
    <View style={StyleSheet.flatten([styles.line, { paddingLeft: depth * INDENT * SPACE }])}>
      <SkeletonText size="md" width={width} />
    </View>
  );
}

function ButtonSkeleton({ size }: { size: { width: number; height: number } }): ReactNode {
  return (
    <View style={styles.button}>
      <SkeletonBlock width={size.width} height={size.height} radius={size.height / 2} />
    </View>
  );
}

function FileEditorSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Block gap={FILE_GAP}>
        <NoteLines>
          <SkeletonText size="xs" width={SCOPE_PENDING} />
          <SkeletonText size="md" width={PATH_PENDING} />
          <SkeletonText size="md" width={CHANGED_PENDING} />
        </NoteLines>
        <EditorFrame>
          <FormFieldSkeleton label={JSON_LABEL}>
            <View style={styles.area}>
              {JSON_PENDING.map((line, index) => <JsonLine key={`${String(index)}:${String(line.width)}`} depth={line.depth} width={line.width} />)}
            </View>
          </FormFieldSkeleton>
          <ActionsFrame>
            <ButtonSkeleton size={SAVE} />
            <ButtonSkeleton size={FORMAT} />
            <ButtonSkeleton size={REVERT} />
          </ActionsFrame>
        </EditorFrame>
      </Block>
    </Skeleton>
  );
}

export function ClaudeSettings({ project }: { project: string }): ReactNode {
  const settings = useClaudeSettingsQuery();
  useDocumentTitle('Agent SDK setup');
  return (
    <Groups>
      <ClaudeSession project={project} />
      <ClaudeSetup project={project} />
      <Group label="Claude Code settings" note={WHAT}>
        {settings.data === undefined ? (
          settings.error === null ? <FileEditorSkeleton /> : <ErrorState title="Could not read the settings files" text={queryError(settings.error, 'The agent did not answer.')} onRetry={settings.refetch} />
        ) : (
          <FileEditor files={settings.data} />
        )}
      </Group>
    </Groups>
  );
}

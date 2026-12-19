import { type ReactNode, useState } from 'react';
import { downloadSkillFile, type SkillDetail, type SkillFile } from '@metro-labs/client/api/org-skills';
import type { IconName } from '../Icon.js';
import { KebabMenu } from '../KebabMenu.js';
import { type MenuItem } from '../Dropdown.js';
import { TextEditor } from '../TextEditor.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { FileMark } from './SkillMark.js';
import { SkillPreview, ViewFrame, ViewTabs } from './SkillPreview.js';
import type { SkillEdit } from './skill-edit.js';
import { pickFiles, releasePicked } from '../../lib/chat-pick.js';
import { saveChatFile } from '../../lib/chat-file-view.js';
import { logError } from '../../lib/log.js';
import { queryError } from '../../lib/queries.js';
import { addFiles, changeWords, draftRows, editText, removeFile, SKILL_MD, textOf, type DraftRow, type NewFile } from '../../lib/skill-draft.js';
import { isMarkdown, type SkillView } from '../../lib/skill-preview.js';
import { storageWords } from '../../lib/skill-words.js';

const STATE_WORDS: Record<DraftRow['state'], string | null> = { same: null, edited: 'Changed, not saved', new: 'New, not saved', replaced: 'Replaced, not saved' };
const ADD_NOTE = 'Add any kind of file, up to 5 MB each: scripts, templates, references, images.';

const baseName = (path: string): string => path.split('/').pop() ?? path;

function iconOf(row: DraftRow): IconName {
  const type = row.file?.type ?? '';
  if (type.startsWith('image/')) return 'image';
  return row.file?.text === null || row.file === null ? 'file' : 'documentText';
}

const opensAsText = (row: DraftRow): boolean => row.file !== null && row.file.text !== null && row.state !== 'replaced';

function fileLine(row: DraftRow, open: string): string {
  const parts = [storageWords(row.size), row.file?.executable === true ? 'Script' : null, STATE_WORDS[row.state], row.path === open ? 'Shown below' : null];
  return parts.filter((part) => part !== null).join(' · ');
}

interface Download {
  error: string | null;
  run: (file: SkillFile) => void;
}

export function useDownload(skill: string, revision?: number): Download {
  const [error, setError] = useState<string | null>(null);
  const run = (file: SkillFile): void => {
    setError(null);
    downloadSkillFile(skill, file.path, revision)
      .then((blob) => saveChatFile(blob, { id: file.sha256.slice(0, 16), name: baseName(file.path), type: file.type === '' ? blob.type : file.type, size: file.size }))
      .catch((err: unknown) => {
        setError(queryError(err, `Could not download ${file.path}.`));
      });
  };
  return { error, run };
}

export function openFile(files: readonly SkillFile[], open: string, rows: readonly DraftRow[]): SkillFile | null {
  const shown = rows.find((row) => row.path === open && opensAsText(row))?.file ?? null;
  return shown ?? files.find((file) => file.path === SKILL_MD && file.text !== null) ?? null;
}

interface FilesProps {
  detail: SkillDetail;
  edit: SkillEdit;
  editable: boolean;
}

export function SkillEditor({ detail, edit, editable }: FilesProps): ReactNode {
  const [view, setView] = useState<SkillView>('preview');
  const file = openFile(detail.files, edit.open, draftRows(detail.files, edit.draft));
  if (file === null) return null;
  const text = textOf(edit.draft, file) ?? '';
  const markdown = isMarkdown(file.path);
  return (
    <ViewFrame label={file.path} tabs={markdown ? <ViewTabs view={view} editable={editable} onChange={setView} /> : null}>
      {markdown && view === 'preview' ? (
        <SkillPreview path={file.path} text={text} />
      ) : (
        <TextEditor label={file.path} labelHidden name="skill-file" value={text} disabled={!editable || edit.busy} onChangeText={(next) => { edit.change(editText(edit.draft, file, next)); }} />
      )}
    </ViewFrame>
  );
}

function rowItems(row: DraftRow, props: FilesProps, download: Download): MenuItem[] {
  const { edit, editable, detail } = props;
  const stored = row.file;
  return [
    ...(opensAsText(row) ? [{ label: 'Show below', onSelect: () => { edit.setOpen(row.path); } }] : []),
    ...(stored === null ? [] : [{ label: 'Download', onSelect: () => { download.run(stored); } }]),
    ...(editable && row.path !== SKILL_MD ? [{ label: 'Remove', icon: 'trash' as const, danger: true, separated: true, onSelect: () => { edit.change(removeFile(edit.draft, row.path, detail.files)); } }] : []),
  ];
}

function FileRow({ row, props, download }: { row: DraftRow; props: FilesProps; download: Download }): ReactNode {
  const items = rowItems(row, props, download);
  return (
    <Item title={row.path} subtitle={fileLine(row, props.edit.open)} leading={<FileMark icon={iconOf(row)} />} chevron={false}
      trailing={items.length === 0 ? undefined : <KebabMenu label={`Actions for ${row.path}`} items={items} ghost />} />
  );
}

const newFile = (picked: { name: string; size: number; body: () => Promise<Blob | ArrayBuffer> }): NewFile => ({ path: picked.name, size: picked.size, body: picked.body });

function useAdd(props: FilesProps): { refused: string | null; add: () => void } {
  const [refused, setRefused] = useState<string | null>(null);
  const add = (): void => {
    pickFiles()
      .then((picked) => {
        if (picked.length === 0) return;
        const added = addFiles(props.edit.draft, props.detail.files, picked.map(newFile));
        for (const file of picked) releasePicked(file);
        props.edit.change(added.draft);
        setRefused(added.refused);
      })
      .catch((err: unknown) => {
        logError('skill-files')(err);
        setRefused(queryError(err, 'Could not read those files.'));
      });
  };
  return { refused, add };
}

export function SkillFiles(props: FilesProps): ReactNode {
  const { detail, edit, editable } = props;
  const download = useDownload(detail.skill.id);
  const adding = useAdd(props);
  const note = changeWords(detail.files, edit.draft) ?? (editable ? ADD_NOTE : undefined);
  return (
    <Group label="Files" note={note} error={adding.refused ?? download.error}>
      {draftRows(detail.files, edit.draft).map((row) => <FileRow key={row.path} row={row} props={props} download={download} />)}
      {editable ? <Item title="Add files" leading={<FileMark icon="plus" />} chevron={false} onPress={adding.add} /> : null}
    </Group>
  );
}

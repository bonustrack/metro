import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { activeAccount } from '@metro-labs/client/auth/account';
import { createOrgTag, deleteOrgTag, renameOrgTag } from '@metro-labs/client/api/chat-tags';
import type { ChatFieldKind, ChatTagUsage } from '@metro-labs/core/chat-tags';
import type { ColumnEdits } from './BoardColumn.js';
import { deleteColumnLines, editableKind, type TagEdit } from '../../lib/board-edits.js';
import type { BoardColumn } from '../../lib/chat-board.js';
import { groupKeyOf } from '../../lib/chat-groups.js';
import { editTag } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';
import { followPreset } from '../../lib/new-chat-preset.js';
import { queryError } from '../../lib/queries.js';

interface ColumnEditing {
  edits: ColumnEdits | null;
  added: string | undefined;
  asked: { title: string; lines: string[]; onClose: () => void; onConfirm: () => void } | null;
}

export function useColumnEdits(by: ChatFieldKind, columns: readonly BoardColumn[], onFailed: (reason: string | null) => void): ColumnEditing {
  const client = useQueryClient();
  const [added, setAdded] = useState<string>();
  const [deleting, setDeleting] = useState<string | null>(null);
  const kind = activeAccount()?.role === 'admin' ? editableKind(by) : null;
  const run = (edit: TagEdit, save: () => Promise<ChatTagUsage>, what: string): void => {
    onFailed(null);
    editTag(client, edit, save).catch((err: unknown) => {
      logError('chat board column')(err);
      onFailed(`${what} ${queryError(err, 'metro.box did not answer.')}`);
    });
  };
  const edits = kind === null ? null : {
    columns,
    rename: (from: string, to: string) => {
      followPreset(kind, from, to);
      run({ kind, from, to }, () => renameOrgTag(kind, from, to), 'Could not rename the column.');
    },
    remove: setDeleting,
    add: (name: string) => {
      setAdded(groupKeyOf(kind, name));
      run({ kind, from: null, to: name }, () => createOrgTag(kind, name), 'Could not add the column.');
    },
  };
  if (kind === null || deleting === null) return { edits, added, asked: null };
  const onClose = (): void => { setDeleting(null); };
  const onConfirm = (): void => {
    onClose();
    followPreset(kind, deleting, null);
    run({ kind, from: deleting, to: null }, () => deleteOrgTag(kind, deleting), 'Could not delete the column.');
  };
  return { edits, added, asked: { title: `Delete “${deleting}”?`, lines: deleteColumnLines(kind, deleting), onClose, onConfirm } };
}

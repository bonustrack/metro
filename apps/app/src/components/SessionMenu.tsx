import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DeleteMenu } from './DeleteMenu.js';
import { removeClaudeSession } from '../lib/queries.js';
import { removeMetroSession } from '../lib/session-source.js';
import { copyText } from '../lib/clipboard.js';

interface SessionMenuProps {
  claudeProject: string;
  metroAgent: string | null;
  id: string;
  title: string;
  onDeleted: () => void;
}

export function SessionMenu({ claudeProject, metroAgent, id, title, onDeleted }: SessionMenuProps): ReactNode {
  const client = useQueryClient();
  return (
    <DeleteMenu
      label={`Actions for ${title}`}
      items={[
        {
          label: 'Copy id',
          onSelect: () => {
            copyText(id).catch(() => undefined);
          },
        },
      ]}
      action="Delete session"
      title="Delete this session?"
      lines={[
        metroAgent === null
          ? `“${title}” and everything Claude did in it are removed from this machine. If the session is still running, Claude keeps going, but nothing more is saved.`
          : `“${title}” and everything Claude did in it are deleted from Metro, and the agent's server stops saving it.`,
      ]}
      failure="Could not delete the session."
      run={() => (metroAgent === null ? removeClaudeSession(client, claudeProject, id) : removeMetroSession(client, metroAgent, id))}
      onDone={onDeleted}
    />
  );
}

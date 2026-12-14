import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DeleteMenu } from './DeleteMenu.js';
import { removeMetroSession } from '../lib/session-source.js';
import { copyText } from '../lib/clipboard.js';

interface SessionMenuProps {
  agent: string;
  id: string;
  title: string;
  onDeleted: () => void;
}

export function SessionMenu({ agent, id, title, onDeleted }: SessionMenuProps): ReactNode {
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
      lines={[`“${title}” and everything Claude did in it are deleted from Metro, and the agent's server stops saving it.`]}
      failure="Could not delete the session."
      run={() => removeMetroSession(client, agent, id)}
      onDone={onDeleted}
    />
  );
}

import { type ReactElement, type ReactNode, useContext, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { editInComposer } from '../../lib/chat-edit.js';
import { sendNow, type NowAsk } from '../../lib/chat-now.js';
import { isOwn } from '../../lib/chat-recall.js';
import { AgentRoomContext, type AgentRoom, type Replying } from '../../lib/chat-room.js';
import { canWithdraw, withdrawMessage, type Holder } from '../../lib/chat-withdraw.js';
import { useHeldSteps } from '../../lib/held-steps.js';
import { useAction } from '../../lib/use-action.js';
import { AVATAR_SIZE } from '../ui/sizes.js';

const UNDER_TEXT = { left: AVATAR_SIZE.row + 10 };

interface WaitingProps {
  chat: string;
  message: ChatMessage;
  own: boolean;
  now: NowAsk | null;
  holders: readonly Holder[];
  replying?: Replying | null;
}

type Step = 'now' | 'edit' | 'delete';

const FAILED: Record<Step, string> = {
  now: 'The message could not be sent now.',
  edit: 'The message could not be edited.',
  delete: 'The message could not be deleted.',
};

function stepsOf({ files, text }: ChatMessage, holders: readonly Holder[]): { edit: boolean; remove: boolean } {
  const remove = holders.length > 0;
  return { edit: remove && files.length === 0 && (text ?? '') !== '', remove };
}

function writeAgain(chat: string, { text }: ChatMessage, room: AgentRoom | null, to: Replying | null = null): void {
  editInComposer(activeAccount()?.user.id ?? null, chat, text ?? '');
  if (to !== null) room?.reply(to);
}

function WaitingRow({ chat, message, own, now, holders, replying }: WaitingProps): ReactNode {
  const client = useQueryClient();
  const room = useContext(AgentRoomContext);
  const { busy, error, run } = useAction();
  const [step, setStep] = useState<Step | null>(null);
  const [sent, setSent] = useState(false);
  const act = (next: Step, job: () => Promise<void>): void => {
    if (busy) return;
    setStep(next);
    run(job, FAILED[next]);
  };
  const withdraw = (): Promise<void> => withdrawMessage(client, { chat, message: message.id, holders });
  const hurry = async (ask: NowAsk): Promise<void> => {
    await sendNow(ask);
    setSent(true);
  };
  const edit = async (): Promise<void> => {
    await withdraw();
    writeAgain(chat, message, room, replying);
  };
  const shown = stepsOf(message, holders);
  const jobs = { edit, delete: withdraw };
  useHeldSteps(message.id, shown.edit, shown.remove, (name) => { act(name, jobs[name]); });
  const button = (name: Step, label: string, job: () => Promise<void>): ReactNode => <Button color="secondary" size="sm" label={label} loading={busy && step === name} disabled={busy} onPress={() => { act(name, job); }} />;
  if (sent && !shown.remove) return null;
  return (
    <Column gap={6} align={own ? 'end' : 'start'} padding={own ? 0 : UNDER_TEXT}>
      <Row gap={6}>
        {shown.edit ? button('edit', 'Edit', edit) : null}
        {shown.remove ? button('delete', 'Delete', withdraw) : null}
        {now === null || sent ? null : button('now', 'Send now', () => hurry(now))}
      </Row>
      {error === null ? null : <Text size="sm" color="danger">{error}</Text>}
    </Column>
  );
}

export function waitingRowOf({ me, holders, ...row }: Omit<WaitingProps, 'own'> & { me: string | null }): ReactElement | null {
  const held = canWithdraw(row.message, me, holders) ? holders : [];
  return row.now === null && held.length === 0 ? null : <WaitingRow key={`waiting:${row.message.id}`} {...row} own={isOwn(row.message, me)} holders={held} />;
}

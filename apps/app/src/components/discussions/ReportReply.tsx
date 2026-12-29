import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { REPORT_REASONS, type ReportReason } from '@metro-labs/core/chat-report';
import { reportReply } from '@metro-labs/client/api/chat-report';
import { Modal, ModalText } from '../Modal.js';
import { ReportContext } from './MessageMenu.js';
import { Actions } from '../ui/Actions.js';
import { Radio } from '../ui/Radio.js';
import { REASON_WORDS } from '../../lib/report-words.js';
import { SHRINK } from '../../lib/style.js';
import { useAction } from '../../lib/use-action.js';
import { useStable } from '../../lib/use-stable.js';

const styles = StyleSheet.create({ reason: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 } });

function Reasons({ picked, disabled, onPick }: { picked: ReportReason | null; disabled: boolean; onPick: (reason: ReportReason) => void }): ReactNode {
  return (
    <Column accessibilityRole="radiogroup" accessibilityLabel="Reason">
      {REPORT_REASONS.map((reason) => (
        <Pressable key={reason} accessibilityRole="radio" accessibilityLabel={REASON_WORDS[reason]} accessibilityState={{ checked: picked === reason, disabled }} disabled={disabled} onPress={() => { onPick(reason); }} style={styles.reason}>
          <Radio on={picked === reason} />
          <Text size="md" style={SHRINK}>{REASON_WORDS[reason]}</Text>
        </Pressable>
      ))}
    </Column>
  );
}

function ReportModal({ chat, message, onClose }: { chat: string; message: string; onClose: () => void }): ReactNode {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  const close = (): void => {
    if (!busy) onClose();
  };
  const send = (): void => {
    if (reason === null || busy) return;
    run(() => reportReply(chat, message, reason).then(() => { setSent(true); }), 'The report was not sent.');
  };
  return (
    <Modal title={sent ? 'Report sent' : 'Report this reply'} open onClose={close}>
      <Column gap={20}>
        <ModalText>{sent ? 'Thank you. The Metro team will look at this reply.' : 'The Metro team will read this reply and your reason, not the rest of the chat.'}</ModalText>
        {sent ? null : <Reasons picked={reason} disabled={busy} onPick={setReason} />}
        {sent ? <Actions main={{ label: 'Close', onPress: close }} /> : <Actions error={error} cancel={{ onPress: close, disabled: busy }} main={{ label: 'Report', busy, disabled: reason === null, onPress: send }} />}
      </Column>
    </Modal>
  );
}

export function ReportReplies({ chat, children }: { chat: string; children: ReactNode }): ReactNode {
  const [message, setMessage] = useState<string | null>(null);
  const report = useStable((id: string) => { setMessage(id); });
  return (
    <ReportContext.Provider value={report}>
      {children}
      {message === null ? null : <ReportModal chat={chat} message={message} onClose={() => { setMessage(null); }} />}
    </ReportContext.Provider>
  );
}

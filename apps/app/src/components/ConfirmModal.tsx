import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Modal, ModalText } from './Modal.js';
import { Actions } from './ui/Actions.js';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  lines: string[];
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  blocked?: boolean;
  error?: string | null;
  children?: ReactNode;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmModal({ open, title, lines, confirmLabel, danger = true, busy = false, blocked = false, error = null, children, onClose, onConfirm }: ConfirmModalProps): ReactNode {
  const confirm = (): void => {
    if (!blocked && !busy) onConfirm();
  };
  return (
    <Modal title={title} open={open} onClose={onClose}>
      <Column gap={20}>
        {lines.map((line) => (
          <ModalText key={line}>{line}</ModalText>
        ))}
        {children}
        <Actions error={error} cancel={{ onPress: onClose, disabled: busy }} main={{ label: confirmLabel, danger, busy, disabled: blocked, onPress: confirm }} />
      </Column>
    </Modal>
  );
}

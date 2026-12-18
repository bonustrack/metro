import { type ReactNode, useState } from 'react';
import { ConfirmModal } from './ConfirmModal.js';
import { KebabMenu } from './KebabMenu.js';
import { type MenuItem } from './Dropdown.js';
import { useAction } from '../lib/use-action.js';

interface Confirming {
  open: boolean;
  busy: boolean;
  error: string | null;
  show: () => void;
  close: () => void;
  confirm: () => void;
}

export function useConfirm(run: () => Promise<void>, failure: string, onDone?: () => void): Confirming {
  const [open, setOpen] = useState(false);
  const { busy, error, setError, run: act } = useAction();
  const confirm = (): void => {
    if (busy) return;
    act(() => run().then(() => {
      setOpen(false);
      onDone?.();
    }), failure);
  };
  return {
    open,
    busy,
    error,
    show: () => {
      setError(null);
      setOpen(true);
    },
    close: () => {
      if (!busy) setOpen(false);
    },
    confirm,
  };
}

interface ConfirmDialogProps {
  confirming: Confirming;
  title: string;
  lines: string[];
  action: string;
}

export function ConfirmDialog({ confirming, title, lines, action }: ConfirmDialogProps): ReactNode {
  return (
    <ConfirmModal
      open={confirming.open}
      title={title}
      lines={lines}
      confirmLabel={action}
      busy={confirming.busy}
      error={confirming.error}
      onClose={confirming.close}
      onConfirm={confirming.confirm}
    />
  );
}

interface DeleteMenuProps extends Omit<ConfirmDialogProps, 'confirming'> {
  label: string;
  item?: string;
  items?: MenuItem[];
  failure: string;
  run: () => Promise<void>;
  onDone?: () => void;
  ghost?: boolean;
}

export function DeleteMenu({ label, item, items = [], failure, run, onDone, ghost = false, ...dialog }: DeleteMenuProps): ReactNode {
  const confirming = useConfirm(run, failure, onDone);
  return (
    <>
      <KebabMenu label={label} ghost={ghost} items={[...items, { label: item ?? dialog.action, icon: 'trash', danger: true, onSelect: confirming.show }]} />
      <ConfirmDialog confirming={confirming} {...dialog} />
    </>
  );
}

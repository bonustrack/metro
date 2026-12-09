import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { clearForward, setForward } from '@metro-labs/client/api/forward';
import { activeAccount } from '@metro-labs/client/auth/account';
import { CopyBlock } from '../CopyBlock.js';
import { FormField } from '../FormField.js';
import { Modal, ModalText } from '../Modal.js';
import { AskDialog } from '../settings/AskDialog.js';
import { Actions } from '../ui/Actions.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { logError } from '../../lib/log.js';
import { queryError } from '../../lib/queries.js';
import { GROW } from '../../lib/style.js';

interface ForwardUpdatesProps {
  agentId: string;
  station: string;
  accountId: string;
  host: string | null;
  onSaved: () => Promise<unknown>;
}

type Step = 'idle' | 'url' | 'remove';

const URL_INPUT = { autoCapitalize: 'none', autoCorrect: false, spellCheck: false, autoComplete: 'off', keyboardType: 'url' } as const;
const NOTE = 'Every update goes out, even with Receive messages off or from people who cannot write.';

function UrlModal({ host, busy, error, onClose, onSubmit }: { host: string | null; busy: boolean; error: string | null; onClose: () => void; onSubmit: (url: string) => void }): ReactNode {
  const [url, setUrl] = useState('');
  const ready = url.trim().startsWith('https://');
  const submit = (): void => {
    if (ready && !busy) onSubmit(url.trim());
  };
  return (
    <Modal title="Forward updates" open onClose={onClose}>
      <Column gap={20}>
        <ModalText>{host === null ? 'Metro sends each update this bot gets to this URL, as a Telegram webhook would.' : `Metro stops sending to ${host} and makes a new secret token.`}</ModalText>
        <FormField label="Webhook URL" name="forward-url" value={url} placeholder="https://" disabled={busy} onChangeText={setUrl} onSubmit={submit} style={GROW} inputProps={URL_INPUT} />
        <Actions error={error} cancel={{ onPress: onClose, disabled: busy }} main={{ label: 'Forward', busy, disabled: !ready, onPress: submit }} />
      </Column>
    </Modal>
  );
}

function SecretModal({ secret, onClose }: { secret: string; onClose: () => void }): ReactNode {
  return (
    <Modal title="Secret token" open onClose={onClose}>
      <Column gap={20}>
        <ModalText>Copy it now. Metro shows it only once. Each update carries it in the X-Telegram-Bot-Api-Secret-Token header.</ModalText>
        <CopyBlock label="Secret token" value={secret} />
        <Actions main={{ label: 'Done', onPress: onClose }} />
      </Column>
    </Modal>
  );
}

export function ForwardUpdates({ agentId, station, accountId, host, onSaved }: ForwardUpdatesProps): ReactNode {
  const [step, setStep] = useState<Step>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const admin = activeAccount()?.role === 'admin';
  const open = (next: Step): void => {
    setError(null);
    setStep(next);
  };
  const close = (): void => {
    if (!busy) setStep('idle');
  };
  const run = (job: () => Promise<string | null>, failure: string): void => {
    setBusy(true);
    setError(null);
    job()
      .then(async (shown) => {
        await onSaved().catch(logError('refresh after a forwarding change'));
        setSecret(shown);
        setStep('idle');
      })
      .catch((err: unknown) => {
        setError(queryError(err, failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const submit = (url: string): void => {
    run(async () => (await setForward(agentId, station, accountId, url)).secret, 'Could not set up forwarding.');
  };
  const remove = (): void => {
    run(async () => {
      await clearForward(agentId, station, accountId);
      return null;
    }, 'Could not stop forwarding.');
  };
  return (
    <>
      <Group label="Forward updates" note={NOTE}>
        {host === null ? (
          <Item title="Off" subtitle="Send every update this bot gets to your own webhook." trailing={admin ? <Button size="sm" color="secondary" label="Set up" onPress={() => { open('url'); }} /> : undefined} />
        ) : (
          <Item
            title={`Forwarding to ${host}`}
            subtitle="Updates wait in memory while the webhook is down, a day at most."
            trailing={
              admin ? (
              <Row gap={8} align="center">
                <Button size="sm" color="secondary" label="Change" onPress={() => { open('url'); }} />
                <Button size="sm" color="secondary" label="Remove" onPress={() => { open('remove'); }} />
              </Row>
              ) : undefined
            }
          />
        )}
      </Group>
      {step === 'url' ? <UrlModal host={host} busy={busy} error={error} onClose={close} onSubmit={submit} /> : null}
      <AskDialog
        open={step === 'remove'}
        title="Stop forwarding"
        lines={[`Updates stop going to ${host ?? 'the webhook'}. Any still waiting are dropped.`]}
        action="Stop forwarding"
        busy={busy}
        error={error}
        onClose={close}
        onConfirm={remove}
      />
      {secret === null ? null : <SecretModal secret={secret} onClose={() => { setSecret(null); }} />}
    </>
  );
}

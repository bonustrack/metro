import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { claudeCommand, gatewaySnippet, MCP_URL, reachesMcp, type AgentKey, type KeyScope } from '@metro-labs/client/api/agent-keys';
import { CopyBlock } from '../CopyBlock.js';
import type { MenuItem } from '../Dropdown.js';
import { FormField } from '../FormField.js';
import { Icon } from '../Icon.js';
import { KebabMenu } from '../KebabMenu.js';
import { Modal, ModalText } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { SkeletonBlock, type SkeletonWidth } from '../ui/Skeleton.js';
import { ICON_SIZE, ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { claudeLabel, flipScope, keyLine, keyReady, type KeyWords } from '../../lib/key-words.js';
import { queryError } from '../../lib/queries.js';
import { GROW } from '../../lib/style.js';

interface ScopePickerProps {
  offered: readonly KeyScope[];
  value: KeyScope[];
  onChange: (next: KeyScope[]) => void;
  disabled: boolean;
  words: KeyWords;
}

export function ScopePicker({ offered, value, onChange, disabled, words }: ScopePickerProps): ReactNode {
  return (
    <Column>
      {offered.map((scope) => (
        <Item key={scope} title={words.scopes[scope].title} subtitle={words.scopes[scope].note} chevron={false}
          trailing={<CheckBox displayStyle="switch" name={words.scopes[scope].title} value={value.includes(scope)} disabled={disabled} onChange={() => { onChange(flipScope(offered, value, scope)); }} />} />
      ))}
    </Column>
  );
}

export function KeyItem({ item, now, actions }: { item: AgentKey; now: number; actions: MenuItem[] }): ReactNode {
  const palette = useKitPalette();
  const live = item.revokedAt === null;
  return (
    <Item
      title={item.label}
      subtitle={keyLine(item, now)}
      subtitleTone={live ? 'secondary' : 'danger'}
      leading={<Icon name="key" size={ICON_SIZE.lg} color={live ? palette.text : palette.sub} />}
      chevron={false}
      trailing={live && actions.length > 0 ? <KebabMenu ghost label={`Actions for ${item.label}`} items={actions} /> : undefined}
    />
  );
}

export function KeyItemSkeleton({ title, subtitle, actions }: { title: SkeletonWidth; subtitle: SkeletonWidth; actions: boolean }): ReactNode {
  return (
    <ItemSkeleton
      title={title}
      subtitle={subtitle}
      leading={<SkeletonBlock width={ICON_SIZE.lg} height={ICON_SIZE.lg} radius={ICON_SIZE.lg / 4} />}
      trailing={actions ? <SkeletonBlock width={ROUND_BUTTON_SIZE} height={ROUND_BUTTON_SIZE} radius={ROUND_BUTTON_SIZE / 2} /> : undefined}
    />
  );
}

export interface ShownSecret {
  key: AgentKey;
  secret: string;
}

export function ShownKey({ made, words, onClose }: { made: ShownSecret | null; words: KeyWords; onClose: () => void }): ReactNode {
  if (made === null) return null;
  return (
    <Modal title={`${made.key.label} key`} open onClose={onClose}>
      <Column gap={20}>
        <ModalText>Copy it now. Metro shows it only once.</ModalText>
        <CopyBlock label="Key" value={made.secret} />
        {reachesMcp(made.key.scopes) ? (
          <>
            <CopyBlock label={claudeLabel(made.key.scopes, words)} value={claudeCommand(made.secret)} />
            <Text size="xs" color="secondary">{`Any MCP client: URL ${MCP_URL}, header Authorization: Bearer <key>`}</Text>
          </>
        ) : null}
        {made.key.scopes.includes('gateway') ? (
          <>
            <CopyBlock label={words.gateway} value={gatewaySnippet(made.secret)} />
            <Text size="xs" color="secondary">{words.models}</Text>
          </>
        ) : null}
        <Actions main={{ label: 'Done', onPress: onClose }} />
      </Column>
    </Modal>
  );
}

interface CreateKeyProps {
  title?: string;
  open: boolean;
  offered: readonly KeyScope[];
  words: KeyWords;
  create: (label: string, scopes: KeyScope[]) => Promise<ShownSecret>;
  onClose: () => void;
  onCreated: (made: ShownSecret) => void;
}

export function CreateKeyModal({ title = 'Create an access key', open, offered, words, create, onClose, onCreated }: CreateKeyProps): ReactNode {
  const [label, setLabel] = useState('Claude Code');
  const [scopes, setScopes] = useState<KeyScope[]>(['connectors']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = keyReady(label, scopes);
  const close = (): void => {
    if (busy) return;
    setError(null);
    onClose();
  };
  const submit = (): void => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    create(label, scopes)
      .then(onCreated)
      .catch((err: unknown) => { setError(queryError(err, 'Could not create the key.')); })
      .finally(() => { setBusy(false); });
  };
  return (
    <Modal title={title} open={open} onClose={close}>
      <Column gap={20}>
        <ModalText>Name it after where you use it, like your laptop or a tool.</ModalText>
        <FormField label="Name" name="key-label" value={label} placeholder="Claude Code" disabled={busy} onChangeText={setLabel} onSubmit={submit} style={GROW} />
        <ScopePicker offered={offered} value={scopes} onChange={setScopes} disabled={busy} words={words} />
        <Actions error={error} cancel={{ onPress: close, disabled: busy }} main={{ label: 'Create key', busy, disabled: !ready, onPress: submit }} />
      </Column>
    </Modal>
  );
}

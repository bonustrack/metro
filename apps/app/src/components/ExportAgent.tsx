import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Text } from '@stage-labs/kit/react-native/text';
import { checkPassphrase } from '@metro-labs/client/export/passphrase';
import { countOf, digest, fileName, packFile, SECTION_LABELS, SECTIONS, type Section } from '@metro-labs/client/export/pack';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { serverLabel } from '@metro-labs/client/api/servers';
import { gatherPayload, type SkillHome } from '@metro-labs/client/export/transfer';
import { FormField, FormFieldSkeleton } from './FormField.js';
import { Actions } from './ui/Actions.js';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { Readable } from './ui/Layout.js';
import { SwitchSkeleton } from './ui/Skeleton.js';
import { useServersQuery } from '../lib/queries.js';
import { saveText } from '../lib/files.js';

const HOW = 'Locked in your browser with a passphrase you choose. Only it opens the file.';
const SECRET = { autoCapitalize: 'none', autoCorrect: false, spellCheck: false, autoComplete: 'new-password' } as const;
const NOTE = 'The agent id and key stay here: an import adds to the agent there.';
const ORG_SKILLS = "The organization's skills this agent has, with all their files";
const PASSPHRASE = 'Passphrase';
const EXPORT = 'Export';

const ignore = (): void => undefined;

export interface Portable {
  id: string;
  name: string;
}

function useServerName(): string {
  const servers = useServersQuery();
  const here = currentServer();
  const server = servers.data?.find((s) => s.id === here?.id);
  return server === undefined ? (here?.host ?? 'metro') : serverLabel(server);
}

function useExport(agent: Portable, home: SkillHome, picked: Set<Section>, passphrase: string): { busy: boolean; error: string | null; done: string | null; run: () => void } {
  const serverName = useServerName();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const run = (): void => {
    if (busy || picked.size === 0) return;
    const weak = checkPassphrase(passphrase);
    if (weak !== null) {
      setError(weak);
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    const wanted = new Set(picked);
    gatherPayload(agent, wanted, new Date().toISOString(), home)
      .then(async ({ payload, leftOut }) => {
        const text = JSON.stringify(await packFile(payload, passphrase));
        await saveText(text, fileName(serverName, new Date(), await digest(text)));
        const counts = SECTIONS.filter((s) => wanted.has(s)).map((s) => `${SECTION_LABELS[s]} ${String(countOf(payload, s))}`);
        setDone([...counts, ...(leftOut.length === 0 ? [] : [`${String(leftOut.length)} session${leftOut.length === 1 ? '' : 's'} left out, larger than 512 MB: ${leftOut.join(', ')}`])].join(' · '));
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Could not export the agent.');
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, done, run };
}

interface ExportFrameProps {
  switchOf: (section: Section) => ReactNode;
  field: ReactNode;
  children: ReactNode;
}

function ExportFrame({ switchOf, field, children }: ExportFrameProps): ReactNode {
  return (
    <Readable gap={16}>
      <Group label="Export a backup" note={HOW}>
        {SECTIONS.map((section) => (
          <Item key={section} title={SECTION_LABELS[section]} subtitle={section === 'skills' ? ORG_SKILLS : undefined} trailing={switchOf(section)} />
        ))}
      </Group>
      <Column gap={8}>
        {field}
        <Text size="xs" color="secondary">{NOTE}</Text>
      </Column>
      {children}
    </Readable>
  );
}

export function ExportSection({ agent, home }: { agent: Portable; home: SkillHome }): ReactNode {
  const [picked, setPicked] = useState<Set<Section>>(new Set(SECTIONS));
  const [passphrase, setPassphrase] = useState('');
  const job = useExport(agent, home, picked, passphrase);
  const toggle = (section: Section, on: boolean): void => {
    const next = new Set(picked);
    if (on) next.add(section);
    else next.delete(section);
    setPicked(next);
  };
  return (
    <ExportFrame
      switchOf={(section) => <CheckBox displayStyle="switch" name={`Export ${SECTION_LABELS[section]}`} value={picked.has(section)} disabled={job.busy} onChange={(on) => { toggle(section, on); }} />}
      field={<FormField label={PASSPHRASE} name="passphrase" variant="obscured" value={passphrase} placeholder="Passphrase for this file" disabled={job.busy} onChangeText={setPassphrase} inputProps={SECRET} />}
    >
      {job.done === null ? null : <Text size="md" color="success">{`Saved: ${job.done}`}</Text>}
      <Actions error={job.error} main={{ label: job.busy ? 'Sealing…' : EXPORT, busy: job.busy, disabled: picked.size === 0, onPress: job.run }} />
    </ExportFrame>
  );
}

export function ExportSectionSkeleton(): ReactNode {
  return (
    <ExportFrame switchOf={() => <SwitchSkeleton />} field={<FormFieldSkeleton label={PASSPHRASE} />}>
      <Actions main={{ label: EXPORT, disabled: true, onPress: ignore }} />
    </ExportFrame>
  );
}

import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { countOf, openMetroFile, parseMetroFile, SECTION_LABELS, sectionsIn, type Payload, type Section } from '@metro-labs/client/export/pack';
import { refusedWords } from '@metro-labs/client/export/org-skills';
import { refusedNotesWords } from '@metro-labs/client/export/agent-memory';
import { applyPayload, type Applied, type Mode, type SkillHome } from '@metro-labs/client/export/transfer';
import { Choice } from './Choice.js';
import { FormField } from './FormField.js';
import { type Portable } from './ExportAgent.js';
import { Actions } from './ui/Actions.js';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { Readable } from './ui/Layout.js';
import { pickText } from '../lib/files.js';

const HOW = 'Opens in your browser with its passphrase. Nothing is sent until you choose.';
const SECRET = { autoCapitalize: 'none', autoCorrect: false, spellCheck: false, autoComplete: 'off' } as const;
const APPEND = 'Adds what is missing. Nothing already here is replaced.';
const OVERWRITE = 'Replaces what matches. The rest stays.';
const ORG_SKILLS = "Added to the organization's skills and given to this agent. A skill the organization already has with the same files is given as it is.";
const ADMIN_ONLY: Partial<Record<Section, string>> = { skills: 'Only an admin of the organization can import skills.', sessions: 'Only an admin of the organization can import sessions.' };

const ignore = (): void => undefined;

const closed = (section: Section, home: SkillHome): boolean => !home.admin && ADMIN_ONLY[section] !== undefined;

function sectionNote(section: Section, home: SkillHome): string | undefined {
  if (closed(section, home)) return ADMIN_ONLY[section];
  return section === 'skills' ? ORG_SKILLS : undefined;
}

const openable = (payload: Payload, home: SkillHome): Section[] => sectionsIn(payload).filter((section) => !closed(section, home));

function landed(result: Applied): string {
  const parts = [
    `${String(result.channels)} channels`,
    `${String(result.skills)} skills`,
    `${String(result.memory)} memory files`,
    `${String(result.sessions)} sessions`,
  ];
  return result.skipped === 0 ? parts.join(', ') : `${parts.join(', ')}; ${String(result.skipped)} left alone`;
}

interface OptionsProps {
  payload: Payload;
  home: SkillHome;
  picked: Set<Section>;
  mode: Mode;
  busy: boolean;
  onToggle: (section: Section) => void;
  onMode: (mode: Mode) => void;
}

function Options({ payload, home, picked, mode, busy, onToggle, onMode }: OptionsProps): ReactNode {
  const from = payload.agent.name === '' ? 'an agent' : payload.agent.name;
  return (
    <Column gap={16}>
      <Group label={`From ${from}`}>
        {sectionsIn(payload).map((section) => (
          <Item key={section} title={SECTION_LABELS[section]} subtitle={sectionNote(section, home)} value={String(countOf(payload, section))} trailing={<CheckBox displayStyle="switch" name={`Import ${SECTION_LABELS[section]}`} value={picked.has(section)} disabled={busy || closed(section, home)} onChange={() => { onToggle(section); }} />} />
        ))}
      </Group>
      <Column gap={8}>
        <Choice<Mode> label="How to import" value={mode} disabled={busy} options={[{ value: 'append', label: 'Append' }, { value: 'overwrite', label: 'Overwrite' }]} onChange={onMode} />
        <Text size="xs" color={mode === 'overwrite' ? 'danger' : 'secondary'}>
          {mode === 'overwrite' ? OVERWRITE : APPEND}
        </Text>
      </Column>
    </Column>
  );
}

interface ImportState {
  home: SkillHome;
  payload: Payload | null;
  pending: string | null;
  open: (passphrase: string) => void;
  picked: Set<Section>;
  mode: Mode;
  busy: boolean;
  error: string | null;
  done: Applied | null;
  setMode: (mode: Mode) => void;
  toggle: (section: Section) => void;
  chosen: (text: string | null) => void;
  failed: (err: unknown) => void;
  run: () => void;
  reset: () => void;
}

function useImport(agent: Portable, home: SkillHome): ImportState {
  const client = useQueryClient();
  const [payload, setPayload] = useState<Payload | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<Section>>(new Set());
  const [mode, setMode] = useState<Mode>('append');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Applied | null>(null);

  const fail = (fallback: string) => (err: unknown) => {
    setError(err instanceof Error ? err.message : fallback);
  };
  const settle = (): void => {
    setBusy(false);
  };

  const unseal = (text: string, passphrase: string): void => {
    setBusy(true);
    setError(null);
    openMetroFile(text, passphrase)
      .then((opened) => {
        setPayload(opened);
        setPending(null);
        setPicked(new Set(openable(opened, home)));
      })
      .catch(fail('Could not open that file.'))
      .finally(settle);
  };

  const chosen = (text: string | null): void => {
    if (text === null) return;
    setError(null);
    try {
      parseMetroFile(text);
      setPending(text);
    } catch (err) {
      fail('Could not open that file.')(err);
    }
  };

  const run = (): void => {
    if (busy || payload === null || picked.size === 0) return;
    setBusy(true);
    setError(null);
    applyPayload(payload, picked, mode, agent, home)
      .then(async (result) => {
        setDone(result);
        await client.invalidateQueries();
      })
      .catch(fail('Could not import that file.'))
      .finally(settle);
  };

  return {
    home,
    payload,
    pending,
    picked,
    mode,
    busy,
    error,
    done,
    setMode,
    open: (passphrase: string) => {
      if (pending !== null) unseal(pending, passphrase);
    },
    toggle: (section) => {
      const next = new Set(picked);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      setPicked(next);
    },
    chosen,
    failed: fail('Could not open that file.'),
    run,
    reset: () => {
      setPayload(null);
      setPending(null);
      setPicked(new Set());
      setMode('append');
      setError(null);
      setDone(null);
    },
  };
}

function Unlock({ busy, onOpen, onReset }: { busy: boolean; onOpen: (passphrase: string) => void; onReset: () => void }): ReactNode {
  const [passphrase, setPassphrase] = useState('');
  const open = (): void => {
    if (passphrase !== '') onOpen(passphrase);
  };
  return (
    <Column gap={16}>
      <FormField label="Passphrase" name="import-passphrase" variant="obscured" value={passphrase} placeholder="Passphrase of this file" disabled={busy} onChangeText={setPassphrase} onSubmit={open} inputProps={SECRET} />
      <Actions cancel={{ label: 'Choose another file', onPress: onReset, disabled: busy }} main={{ label: busy ? 'Opening…' : 'Open', busy, disabled: passphrase === '', onPress: open }} />
    </Column>
  );
}

interface ChooserProps {
  busy: boolean;
  disabled?: boolean;
  onPick: (text: string | null) => void;
  onError: (err: unknown) => void;
}

function Chooser({ busy, disabled = false, onPick, onError }: ChooserProps): ReactNode {
  return (
    <Column align="start">
      <Button size="md" color="secondary" disabled={busy || disabled} label={busy ? 'Opening…' : 'Choose a .metro file'} onPress={() => { pickText('.metro,application/octet-stream').then(onPick, onError); }} />
    </Column>
  );
}

function Steps({ state }: { state: ImportState }): ReactNode {
  const ready = state.payload !== null && state.done === null;
  if (state.payload === null && state.pending === null) return <Chooser busy={state.busy} onPick={state.chosen} onError={state.failed} />;
  if (state.payload === null) return <Unlock busy={state.busy} onOpen={state.open} onReset={state.reset} />;
  if (!ready) return null;
  const danger = state.mode === 'overwrite';
  return (
    <>
      <Options payload={state.payload} home={state.home} picked={state.picked} mode={state.mode} busy={state.busy} onToggle={state.toggle} onMode={state.setMode} />
      <Actions cancel={{ label: 'Start over', onPress: state.reset, disabled: state.busy }} main={{ label: state.busy ? 'Importing…' : danger ? 'Overwrite' : 'Append', danger, busy: state.busy, disabled: state.picked.size === 0, onPress: state.run }} />
    </>
  );
}

function Refused({ done }: { done: Applied | null }): ReactNode {
  const words = done === null ? [] : [refusedWords(done.refused), refusedNotesWords(done.refusedNotes)].filter((line): line is string => line !== null);
  return words.length === 0 ? null : <Text size="md" color="danger">{words.join(' ')}</Text>;
}

function ImportFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Readable gap={16}>
      <Group label="Import a backup" note={HOW}>
        {null}
      </Group>
      {children}
    </Readable>
  );
}

export function ImportSection({ agent, home }: { agent: Portable; home: SkillHome }): ReactNode {
  const state = useImport(agent, home);
  return (
    <ImportFrame>
      <Steps state={state} />
      {state.done === null ? null : <Text size="md" color="success">{`Imported ${landed(state.done)}.`}</Text>}
      <Refused done={state.done} />
      {state.error === null ? null : <Text size="xs" color="danger">{state.error}</Text>}
      {state.done === null ? null : <Actions cancel={{ label: 'Import another file', onPress: state.reset }} />}
    </ImportFrame>
  );
}

export function ImportSectionSkeleton(): ReactNode {
  return (
    <ImportFrame>
      <Chooser busy={false} disabled onPick={ignore} onError={ignore} />
    </ImportFrame>
  );
}

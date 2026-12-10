import { type ReactNode, useRef, useState } from 'react';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { copyOrgSkills, type SkillRow } from '@metro-labs/client/api/org-skills';
import { CopyDestination, useCopyDestination, type CopyDestinationState } from '../CopyDestination.js';
import { TextLink } from '../TextLink.js';
import { Actions } from '../ui/Actions.js';
import { ErrorState } from '../ui/ErrorState.js';
import { FocusFrame, FocusIntro } from '../ui/FocusFrame.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText, SwitchSkeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { CopySkillsResult, type CopyDone } from './CopySkillsResult.js';
import { isSkillAdmin } from './SkillList.js';
import { go } from '../../lib/nav.js';
import { useOrgSkillsQuery } from '../../lib/org-skill-queries.js';
import { queryError } from '../../lib/queries.js';
import { copyButtonWords, pickAll, pickedSkills, withPick } from '../../lib/skill-copy.js';
import { skillLine } from '../../lib/skill-words.js';

const TITLE = 'Copy skills';
const INTRO_TITLE = 'Copy skills to another organization';
const INTRO = 'Each skill is copied with all its files as a new skill there, under the same name. Agents and past revisions are not copied.';
const PICKS = 'Skills';
const SAME_NAME = 'A skill whose name is already used there is skipped, never replaced.';
const GITHUB = 'A skill from a GitHub source becomes a plain skill there.';
const NO_TARGET = 'You need to be an admin of another organization to copy skills to it.';
const COPYING = 'Copying every file. This can take a moment.';
const COPY_SKILLS = 'Copy skills';

const PICKS_PENDING = [
  { title: 92, line: ['96%', '44%'] },
  { title: 124, line: ['90%', '62%'] },
  { title: 80, line: ['94%', '30%'] },
  { title: 110, line: ['88%', '52%'] },
] as const;
const SELECT_PENDING = 74;

const close = (): void => { go({ kind: 'org-skills' }); };
const ignore = (): void => undefined;

interface PicksProps {
  skills: SkillRow[];
  unpicked: ReadonlySet<string>;
  busy: boolean;
  onChange: (unpicked: ReadonlySet<string>) => void;
}

function SkillPicks({ skills, unpicked, busy, onChange }: PicksProps): ReactNode {
  const all = pickedSkills(skills, unpicked).length === skills.length;
  const note = skills.some((skill) => skill.origin === 'github') ? `${SAME_NAME} ${GITHUB}` : SAME_NAME;
  const action = busy ? undefined : <TextLink size="xs" onPress={() => { onChange(pickAll(skills, !all)); }}>{all ? 'Select none' : 'Select all'}</TextLink>;
  return (
    <Group label={PICKS} note={note} action={action}>
      {skills.map((skill) => (
        <Item key={skill.id} title={skill.name} subtitle={skillLine(skill)} trailing={<CheckBox displayStyle="switch" name={`Copy ${skill.name}`} value={!unpicked.has(skill.id)} disabled={busy} onChange={(on) => { onChange(withPick(unpicked, skill.id, on)); }} />} />
      ))}
    </Group>
  );
}

function PicksSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Group label={PICKS} note={SAME_NAME} action={<SkeletonText size="xs" width={SELECT_PENDING} />}>
        {PICKS_PENDING.map((row) => (
          <ItemSkeleton key={row.title} title={row.title} subtitle={row.line} trailing={<SwitchSkeleton />} />
        ))}
      </Group>
    </Skeleton>
  );
}

interface FrameProps {
  destination: CopyDestinationState;
  busy: boolean;
  picks: ReactNode;
  actions: ReactNode;
}

function CopyFrame({ destination, busy, picks, actions }: FrameProps): ReactNode {
  return (
    <>
      <FocusIntro title={INTRO_TITLE} text={INTRO} />
      <Groups>
        <CopyDestination state={destination} busy={busy} empty={NO_TARGET} />
        {picks}
      </Groups>
      {actions}
    </>
  );
}

function ActionsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Actions cancel={{ onPress: close }} main={{ label: COPY_SKILLS, disabled: true, onPress: ignore }} />
    </Skeleton>
  );
}

function CopySkeleton({ destination }: { destination: CopyDestinationState }): ReactNode {
  return <CopyFrame destination={destination} busy={false} picks={<PicksSkeleton />} actions={<ActionsSkeleton />} />;
}

function CopyForm({ skills, destination }: { skills: SkillRow[]; destination: CopyDestinationState }): ReactNode {
  const [unpicked, setUnpicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CopyDone | null>(null);
  const pending = useRef(false);
  const picked = pickedSkills(skills, unpicked);
  const { organizations, target } = destination;
  const ready = organizations.error === null && target !== undefined && picked.length > 0;
  if (done !== null) return <CopySkillsResult done={done} onClose={close} />;
  const submit = (): void => {
    if (pending.current || !ready || target === undefined) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    copyOrgSkills(target.id, picked.map((skill) => skill.id))
      .then((answer) => { setDone({ answer, destination: target }); })
      .catch((err: unknown) => { setError(queryError(err, 'Could not copy the skills.')); })
      .finally(() => { pending.current = false; setBusy(false); });
  };
  return (
    <CopyFrame
      destination={destination}
      busy={busy}
      picks={<SkillPicks skills={skills} unpicked={unpicked} busy={busy} onChange={setUnpicked} />}
      actions={<Actions error={error} note={busy ? COPYING : undefined} cancel={{ onPress: close, disabled: busy }} main={{ label: copyButtonWords(picked.length), busy, disabled: !ready, onPress: submit }} />}
    />
  );
}

function Body(): ReactNode {
  const { data, error, refetch } = useOrgSkillsQuery();
  const destination = useCopyDestination();
  if (data === undefined && error !== null) return <ErrorState title="Could not load the skills" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined) return <CopySkeleton destination={destination} />;
  if (data.skills.length === 0) return <StateBlock icon="book" title="No skill to copy" text="This organization has no skill yet." action={{ label: 'Back to Skills', onPress: close }} />;
  return <CopyForm skills={data.skills} destination={destination} />;
}

export function CopySkillsPage(): ReactNode {
  return (
    <FocusFrame title={TITLE} onClose={close}>
      {isSkillAdmin() ? <Body /> : <StateBlock icon="book" title="Only an admin can copy skills" text="Ask an admin of the organization to copy them." action={{ label: 'Back to Skills', onPress: close }} />}
    </FocusFrame>
  );
}

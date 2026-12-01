import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isStaleSave, saveOrgSkill, uploadSkillBytes, type SkillDetail } from '@metro-labs/client/api/org-skills';
import { refreshSkills } from '../../lib/org-skill-queries.js';
import { queryError } from '../../lib/queries.js';
import { changed, EMPTY_DRAFT, filesPayload, saveProblem, SKILL_MD, type SkillDraft } from '../../lib/skill-draft.js';

export interface SkillEdit {
  draft: SkillDraft;
  change: (next: SkillDraft) => void;
  open: string;
  setOpen: (path: string) => void;
  busy: boolean;
  error: string | null;
  note: string | null;
  conflict: boolean;
  changed: boolean;
  save: () => void;
  revert: () => void;
  reload: () => void;
}

interface Outcome {
  busy: boolean;
  error: string | null;
  note: string | null;
  conflict: boolean;
}

const IDLE: Outcome = { busy: false, error: null, note: null, conflict: false };

const savedNote = (from: number, now: number): string =>
  now === from ? `Nothing changed: the files are the same as revision ${String(now)}.` : `Saved as revision ${String(now)}. Agents that have it load it at their next sync.`;

export function useSkillEdit(detail: SkillDetail): SkillEdit {
  const client = useQueryClient();
  const [draft, setDraft] = useState<SkillDraft>(EMPTY_DRAFT);
  const [open, setOpen] = useState(SKILL_MD);
  const [outcome, setOutcome] = useState<Outcome>(IDLE);
  const [base, setBase] = useState<number | null>(null);
  const { skill, files } = detail;
  const upload = async (body: Blob | ArrayBuffer): Promise<string> => (await uploadSkillBytes(skill.id, body)).sha256;
  const save = (): void => {
    if (outcome.busy) return;
    const problem = saveProblem(files, draft);
    if (problem !== null) {
      setOutcome({ ...IDLE, error: problem });
      return;
    }
    const from = base ?? skill.revision;
    setOutcome({ ...IDLE, busy: true });
    filesPayload(files, draft, upload)
      .then((list) => saveOrgSkill(skill.id, from, list))
      .then(async (row) => {
        await refreshSkills(client);
        setDraft(EMPTY_DRAFT);
        setBase(null);
        setOutcome({ ...IDLE, note: savedNote(from, row.revision) });
      })
      .catch((err: unknown) => {
        setOutcome(isStaleSave(err) ? { ...IDLE, conflict: true } : { ...IDLE, error: queryError(err, 'Could not save the skill.') });
      });
  };
  const reload = (): void => {
    setOutcome({ ...IDLE, busy: true });
    refreshSkills(client)
      .then(() => {
        setDraft(EMPTY_DRAFT);
        setBase(null);
        setOutcome(IDLE);
      })
      .catch((err: unknown) => {
        setOutcome({ ...IDLE, conflict: true, error: queryError(err, 'Could not reload the skill.') });
      });
  };
  return {
    draft,
    change: (next) => {
      setDraft(next);
      setBase((now) => now ?? skill.revision);
      setOutcome((now) => (now.note === null ? now : { ...now, note: null }));
    },
    open,
    setOpen,
    ...outcome,
    changed: changed(files, draft),
    save,
    revert: () => {
      setDraft(EMPTY_DRAFT);
      setBase(null);
      setOutcome(IDLE);
    },
    reload,
  };
}

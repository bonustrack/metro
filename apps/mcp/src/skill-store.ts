import { newId } from '@metro-labs/core/ids';
import { SKILL_MD, skillDocument } from '@metro-labs/core/skill-check';
import type { SkillThread, SkillUseBy } from '@metro-labs/core/skill-use';
import type { SkillSaveRequest } from '@metro-labs/http/mcp-server-protocol';
import type { Database } from '@metro-labs/connectors/db/database';
import { recordSkillUse } from '@metro-labs/connectors/db/skill-uses';
import type { MemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import { agentSkills, memberSkills, openSkillBlob, revisionFiles, type AgentSkill, type FileRow } from '@metro-labs/connectors/db/skills';
import { textOf } from '@metro-labs/connectors/skill-files';
import { SKILL_LIMITS, type SkillLimits } from '@metro-labs/connectors/skill-save';
import { saveOwnSkill, type SavedSkill, type SkillSaver } from './own-skills.js';
import { quietWrites } from './quiet-writes.js';

export interface SkillDoc {
  files: FileRow[];
  body: string;
  meta: Record<string, unknown>;
  listed: boolean;
}

export interface SkillUse {
  owner: string;
  agent: string | null;
  user: string | null;
  skill: AgentSkill;
  origin: 'box' | 'key';
  token: string | null;
  thread: SkillThread | null;
  by: SkillUseBy;
  at: number;
}

const HELD_MAX = 500;
const HELD_CHARS_MAX = 8 * 1024 * 1024;

export class SkillStore {
  private readonly held = new Map<string, SkillDoc>();
  private chars = 0;
  private readonly write = quietWrites({ table: 'skill_uses', plural: 'skill uses', one: 'a skill use' });

  constructor(
    private readonly db: () => Database,
    private readonly key: Buffer,
    private readonly limits: SkillLimits = SKILL_LIMITS,
  ) {}

  save(who: SkillSaver, request: SkillSaveRequest, now: number): Promise<SavedSkill> {
    return saveOwnSkill({ db: this.db(), key: this.key, limits: this.limits, who, now }, request);
  }

  assigned(owner: string, agent: string): Promise<AgentSkill[]> {
    return agentSkills(this.db(), owner, agent);
  }

  shared(identity: MemberIdentity): Promise<AgentSkill[]> {
    return memberSkills(this.db(), identity);
  }

  open(owner: string, sha256: string): Promise<Buffer> {
    return openSkillBlob(this.db(), this.key, owner, sha256);
  }

  async doc(owner: string, skill: AgentSkill): Promise<SkillDoc> {
    const key = `${skill.id}:${String(skill.revision)}`;
    const hit = this.held.get(key);
    if (hit !== undefined) {
      this.held.delete(key);
      this.held.set(key, hit);
      return hit;
    }
    const doc = await this.read(owner, skill);
    if (!this.held.has(key)) this.keep(key, doc);
    return doc;
  }

  record(use: SkillUse): void {
    this.write(async () => {
      await recordSkillUse(this.db(), {
        id: newId(),
        owner: use.owner,
        agent: use.agent,
        userId: use.user,
        skill: use.skill.id,
        skillName: use.skill.name,
        revision: use.skill.revision,
        origin: use.origin,
        token: use.token,
        thread: use.thread,
        by: use.by,
        at: use.at,
      });
    });
  }

  private async read(owner: string, skill: AgentSkill): Promise<SkillDoc> {
    const files = await revisionFiles(this.db(), skill.id, skill.revision);
    const root = files.find((file) => file.path === SKILL_MD);
    const text = root === undefined ? '' : (textOf(await this.open(owner, root.sha256)) ?? '');
    const { meta, body } = skillDocument(text);
    return { files, body, meta, listed: meta['disable-model-invocation'] !== true };
  }

  private keep(key: string, doc: SkillDoc): void {
    this.held.set(key, doc);
    this.chars += doc.body.length;
    for (const [oldest, gone] of this.held) {
      if (this.held.size <= HELD_MAX && this.chars <= HELD_CHARS_MAX) return;
      this.held.delete(oldest);
      this.chars -= gone.body.length;
    }
  }
}

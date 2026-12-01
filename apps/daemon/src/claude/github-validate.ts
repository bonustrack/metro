import { createHash, randomUUID } from 'node:crypto';
import { skillMetadata } from '@metro-labs/core/skill-check';
import { skillGeneration, type SkillGeneration, type SkillSource } from '@metro-labs/core/skill-source';
import type { GitHubSnapshot } from '@metro-labs/http/github-skills';

export const skillDigest = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export function validatedGeneration(source: SkillSource | null, snapshot: GitHubSnapshot | null): SkillGeneration {
  const files = snapshot?.files ?? new Map<string, Buffer>();
  const skills = [...files].filter(([path]) => path.endsWith('/SKILL.md')).map(([path, bytes]) => skillMetadata(path.split('/')[0] ?? '', bytes));
  const manifest = {
    source: source === null || snapshot === null ? null : { repository: source.repository, ref: source.ref, folder: source.folder, repositoryId: snapshot.repositoryId, commit: snapshot.commit },
    skills,
    files: [...files].map(([path, bytes]) => ({ path, size: bytes.byteLength, sha256: skillDigest(bytes), ...(snapshot?.executables?.includes(path) === true ? { executable: true } : {}) })),
  };
  return skillGeneration({ ...manifest, id: skillDigest(randomUUID()), createdAt: new Date().toISOString() });
}

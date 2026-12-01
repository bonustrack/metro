import { existsSync } from 'node:fs';
import { orgSkillsRoot, skillSourceRoot } from '@metro-labs/core/skill-source';
import { SkillsRefresh, type SkillHooks } from './skills.js';

export function skillDirectories(claudeDir: string): string[] {
  const github = skillSourceRoot(claudeDir);
  return existsSync(github) ? [orgSkillsRoot(claudeDir), github] : [orgSkillsRoot(claudeDir)];
}

export interface SkillsHandle {
  readonly busy: boolean;
  start(hooks: SkillHooks): void;
  check(): void;
  close(): void;
}

export class SkillRoots implements SkillsHandle {
  private readonly refreshes: SkillsRefresh[];

  constructor(claudeDir: string, timeout?: number) {
    this.refreshes = skillDirectories(claudeDir).map((root) => new SkillsRefresh(root, claudeDir, timeout));
  }

  get busy(): boolean {
    return this.refreshes.some((refresh) => refresh.busy);
  }

  start(hooks: SkillHooks): void {
    for (const refresh of this.refreshes) refresh.start({ ...hooks, safe: () => hooks.safe() && this.refreshes.every((other) => other === refresh || !other.busy) });
  }

  check(): void {
    for (const refresh of this.refreshes) refresh.check();
  }

  close(): void {
    for (const refresh of this.refreshes) refresh.close();
  }
}

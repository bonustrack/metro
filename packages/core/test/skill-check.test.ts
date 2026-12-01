import { describe, expect, test } from 'bun:test';
import { checkSkill, checkSkillName, ORG_SKILL_FILE_MAX, SKILL_MD_MAX, SkillCheckError, skillMetadata } from '../src/skill-check.ts';

const manifest = (name = 'report', extra = ''): Buffer => Buffer.from(`---\nname: ${name}\ndescription: Write the weekly report\n${extra}---\nDo it.\n`);
const files = (bytes: Buffer, more: { path: string; size: number }[] = []): { path: string; size: number }[] => [{ path: 'SKILL.md', size: bytes.byteLength }, ...more];

function refusal(run: () => unknown): SkillCheckError {
  try {
    run();
  } catch (err) {
    if (err instanceof SkillCheckError) return err;
    throw err;
  }
  throw new Error('the check passed');
}

describe('the one skill check every save runs', () => {
  test('a skill with SKILL.md and passive front matter passes and gives its description', () => {
    const bytes = manifest('report', 'argument-hint: week\ndisable-model-invocation: false\nuser-invocable: true\n');
    expect(checkSkill('report', files(bytes, [{ path: 'scripts/run.sh', size: 10 }, { path: 'assets/Due Diligence (fillable).pdf', size: 100 }]), bytes)).toEqual({ name: 'report', description: 'Write the weekly report' });
  });

  test('a bad or reserved name is refused in plain words', () => {
    for (const name of ['Report', '-report', 'a'.repeat(65), 'with space', '']) expect(refusal(() => checkSkillName(name)).message).toContain('lowercase letters');
    for (const name of ['metro', 'stage', 'memory']) expect(refusal(() => checkSkillName(name)).message).toContain("Metro's own skills");
  });

  test('SKILL.md is required at the root, and only there', () => {
    const bytes = manifest();
    expect(refusal(() => checkSkill('report', [{ path: 'README.md', size: 1 }], bytes)).message).toBe('A skill needs a SKILL.md file at its root.');
    expect(refusal(() => checkSkill('report', files(bytes, [{ path: 'docs/SKILL.md', size: 1 }]), bytes)).message).toContain('not a usable file path');
  });

  test.each(['../escape', '/etc/passwd', 'a/../b', '.hidden', 'a\\b', ' lead', 'trail ', 'x/y/z/w/v/u/t/s/r'])('the path %s is refused', (path) => {
    const bytes = manifest();
    expect(refusal(() => checkSkill('report', files(bytes, [{ path, size: 1 }]), bytes)).message).toContain('not a usable file path');
  });

  test('two paths that differ only by case are refused', () => {
    const bytes = manifest();
    expect(refusal(() => checkSkill('report', files(bytes, [{ path: 'a.txt', size: 1 }, { path: 'A.txt', size: 1 }]), bytes)).message).toBe('Two files share the path A.txt.');
  });

  test('sizes are limits answered as too large: 5 MiB a file, 256 KiB for SKILL.md, 512 files, 32 MiB a skill', () => {
    const bytes = manifest();
    const big = refusal(() => checkSkill('report', files(bytes, [{ path: 'big.bin', size: ORG_SKILL_FILE_MAX + 1 }]), bytes));
    expect([big.status, big.message]).toEqual([413, 'big.bin is larger than 5 MiB.']);
    const root = refusal(() => checkSkill('report', [{ path: 'SKILL.md', size: SKILL_MD_MAX + 1 }], bytes));
    expect([root.status, root.message]).toEqual([413, 'SKILL.md is larger than 256 KiB.']);
    const many = Array.from({ length: 512 }, (_, i) => ({ path: `f${String(i)}.txt`, size: 1 }));
    expect(refusal(() => checkSkill('report', files(bytes, many), bytes)).status).toBe(413);
    const heavy = Array.from({ length: 7 }, (_, i) => ({ path: `f${String(i)}.bin`, size: ORG_SKILL_FILE_MAX }));
    expect(refusal(() => checkSkill('report', files(bytes, heavy), bytes)).message).toBe('A skill holds 32 MiB at most.');
    expect(checkSkill('report', files(bytes, [{ path: 'max.bin', size: ORG_SKILL_FILE_MAX }]), bytes).name).toBe('report');
  });

  test('front matter: only the passive keys, the matching name, a description', () => {
    expect(refusal(() => skillMetadata('report', manifest('report', 'hooks: {}\n'))).message).toBe('A skill cannot carry hooks or shell settings.');
    expect(refusal(() => skillMetadata('report', manifest('report', 'shell: bash\n'))).message).toBe('A skill cannot carry hooks or shell settings.');
    expect(refusal(() => skillMetadata('report', manifest('report', 'allowed-tools: Bash\n'))).message).toContain('not allowed-tools');
    expect(refusal(() => skillMetadata('report', manifest('other'))).message).toBe('The name in SKILL.md must be report, the name of the skill.');
    expect(refusal(() => skillMetadata('report', Buffer.from('---\nname: report\n---\nx'))).message).toContain('description of 1 to 1024');
    expect(refusal(() => skillMetadata('report', manifest('report', 'user-invocable: yes please\n'))).message).toContain('true or false');
    expect(refusal(() => skillMetadata('report', Buffer.from('no front matter'))).message).toContain('front matter block');
    expect(refusal(() => skillMetadata('report', Buffer.from('---\nname: [report\n---\n'))).message).toContain('not valid YAML');
  });

  test('a !` shell line, a NUL or bytes that are not UTF-8 are refused', () => {
    expect(refusal(() => skillMetadata('report', Buffer.concat([manifest(), Buffer.from('Run !`touch /tmp/x`\n')]))).message).toContain('shell line');
    expect(refusal(() => skillMetadata('report', Buffer.concat([manifest(), Buffer.from([0])]))).message).toContain('NUL');
    expect(refusal(() => skillMetadata('report', Buffer.concat([manifest(), Buffer.from([0xff, 0xfe])]))).message).toBe('SKILL.md must be UTF-8 text.');
  });
});

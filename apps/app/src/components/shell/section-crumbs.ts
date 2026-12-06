import { routeHash } from '@metro-labs/client/route';
import type { Crumb } from '../ui/PageHeader.js';
import { useIsNarrow } from '../../lib/media.js';
import { SHELL_SECTIONS, type ShellSectionId } from '../../lib/shell-sections.js';

export function sectionCrumb(id: ShellSectionId): Crumb {
  const section = SHELL_SECTIONS.find((one) => one.id === id);
  return { label: section?.label ?? 'Back', href: routeHash(section?.target ?? { kind: 'none' }) };
}

export function useSectionCrumbs(id: ShellSectionId, label: string): Crumb[] | undefined {
  return useIsNarrow() ? undefined : [sectionCrumb(id), { label }];
}

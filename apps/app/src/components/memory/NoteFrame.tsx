import { type ReactNode } from 'react';
import { routeHash } from '@metro-labs/client/route';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { sectionCrumb } from '../shell/section-crumbs.js';
import { Groups } from '../ui/Group.js';
import { PageHeader, type Crumb } from '../ui/PageHeader.js';
import { memoryCrumbs } from './MemoryFolders.js';
import { placeTarget, storeTarget, type MemoryPlace } from '../../lib/memory-place.js';

export function noteTrail(place: MemoryPlace, path: string): Crumb[] {
  return memoryCrumbs(path, (at) => routeHash(placeTarget(place, at))).slice(1).map((crumb, at, all) => (at === all.length - 1 ? { label: crumb.label } : crumb));
}

const NAME_PENDING = 96;

const nameCrumb = (name: string): Crumb => (name === '' ? { label: 'Collection', pending: NAME_PENDING } : { label: name });

export function storeCrumbs(store: string, name: string, trail: Crumb[] = []): Crumb[] {
  const root = trail.length === 0 ? nameCrumb(name) : { ...nameCrumb(name), href: routeHash(storeTarget(store, '')) };
  return [sectionCrumb('memory'), root, ...trail];
}

interface NoteFrameProps {
  place: MemoryPlace;
  trail: Crumb[];
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}

export function NoteFrame({ place, trail, title, subtitle, action, children }: NoteFrameProps): ReactNode {
  if (place.kind === 'agent')
    return (
      <AgentDeepPage project={place.project} tab="memory" trail={trail} title={title} subtitle={subtitle} action={action}>
        {children}
      </AgentDeepPage>
    );
  return (
    <Groups>
      <PageHeader crumbs={storeCrumbs(place.store, place.name, trail)} title={title} subtitle={subtitle} action={action} />
      {children}
    </Groups>
  );
}

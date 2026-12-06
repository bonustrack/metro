import { routeHash } from '@metro-labs/client/route';
import type { Crumb } from '../ui/PageHeader.js';

const ADMIN: Crumb = { label: 'Admin', href: routeHash({ kind: 'admin' }) };

export const USERS_CRUMB: Crumb = { label: 'Users', href: routeHash({ kind: 'admin-users' }) };

export const ORGANIZATIONS_CRUMB: Crumb = { label: 'Organizations', href: routeHash({ kind: 'admin-organizations' }) };

export const LIST_CRUMBS: Crumb[] = [ADMIN];

export const detailCrumbs = (list: Crumb, name: string): Crumb[] => [ADMIN, list, { label: name }];

export const overviewCrumbs = (): Crumb[] => [{ label: 'Settings', href: routeHash({ kind: 'menu' }) }, { label: 'Admin' }];

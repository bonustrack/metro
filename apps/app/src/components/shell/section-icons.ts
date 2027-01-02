import type { IconName } from '../Icon.js';
import type { ShellSectionId } from '../../lib/shell-sections.js';

export const SECTION_ICONS: Record<ShellSectionId, IconName> = {
  agents: 'aiBot',
  machines: 'cloud',
  chats: 'chat',
  connectors: 'plug',
  skills: 'book',
  memory: 'documentText',
  models: 'brain',
  projects: 'folder',
  organization: 'officeBuilding',
  'whats-new': 'sparkles',
  about: 'infoCircle',
};

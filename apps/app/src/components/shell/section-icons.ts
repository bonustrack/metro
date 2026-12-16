import type { IconName } from '../Icon.js';
import type { ShellSectionId } from '../../lib/shell-sections.js';

export const SECTION_ICONS: Record<ShellSectionId, IconName> = {
  agents: 'aiBot',
  machines: 'server',
  chats: 'chat',
  connectors: 'plug',
  skills: 'book',
  memory: 'documentText',
  models: 'brain',
  organization: 'officeBuilding',
};

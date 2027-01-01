import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { DropdownMenuItem, DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import type { IconName } from '../Icon.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { MenuHeading, MenuIcon } from './ViewMenuParts.js';
import { EditPen } from './PickerParts.js';
import { toggleSideEmpty, toggleSideSection, useSideView, type SideSectionId } from '../../lib/chat-side-view.js';

export const SIDE_BODY_TOP = 24;

const MENU_WIDTH = 220;

const SECTIONS: Record<SideSectionId, { label: string; icon: IconName }> = {
  members: { label: 'Members', icon: 'users' },
  projects: { label: 'Project', icon: 'folder' },
  statuses: { label: 'Status', icon: 'circleDashed' },
  priority: { label: 'Priority', icon: 'flag' },
  labels: { label: 'Labels', icon: 'tag' },
  notes: { label: 'Notes', icon: 'file' },
  workers: { label: 'Workers', icon: 'agents' },
  usage: { label: 'Usage', icon: 'gauge' },
  machine: { label: 'Machine', icon: 'server' },
};

const styles = StyleSheet.create({
  corner: { position: 'absolute', top: SIDE_BODY_TOP, right: PANE_GUTTER, zIndex: 1 },
  menu: { minWidth: MENU_WIDTH },
});

interface SideMenuProps {
  sections: readonly SideSectionId[];
  isPrivate: boolean;
}

function SideMenu({ sections, isPrivate }: SideMenuProps): ReactNode {
  const view = useSideView();
  return (
    <View accessibilityRole="menu" accessibilityLabel="Sections" style={styles.menu}>
      <MenuHeading text="Sections" />
      {sections.map((id) => (
        <DropdownMenuItem key={id} label={SECTIONS[id].label} icon={<MenuIcon name={SECTIONS[id].icon} />} selected={!view.hidden.has(id)} onPress={() => { toggleSideSection(id); }} />
      ))}
      {isPrivate ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem label="Show empty sections" icon={<MenuIcon name="eye" />} selected={view.empty} onPress={toggleSideEmpty} />
        </>
      )}
    </View>
  );
}

export function SideFilter({ over, sections, isPrivate, onClose }: SideMenuProps & { over: boolean; onClose: () => void }): ReactNode {
  return (
    <View style={styles.corner}>
      <EditPen label="Sections" icon="filter" over={over} menu={() => <SideMenu sections={sections} isPrivate={isPrivate} />} onClose={onClose} />
    </View>
  );
}

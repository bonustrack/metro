import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { DropdownMenuItem, DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Dropdown } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { SIDE_SECTION_HEAD } from './ChatSideSection.js';
import { MenuHeading, MenuIcon } from './ChatViewMenu.js';
import { SIDE_SECTIONS, toggleSideEmpty, toggleSideSection, useSideView, type SideSectionId } from '../../lib/chat-side-view.js';
import { useIsTouch } from '../../lib/media.js';

export const SIDE_BODY_TOP = 24;

const MENU_WIDTH = 220;

const SECTIONS: Record<SideSectionId, { label: string; icon: IconName }> = {
  members: { label: 'Members', icon: 'users' },
  projects: { label: 'Project', icon: 'folder' },
  statuses: { label: 'Status', icon: 'circleDashed' },
  priority: { label: 'Priority', icon: 'flag' },
  labels: { label: 'Labels', icon: 'tag' },
  workers: { label: 'Workers', icon: 'agents' },
  usage: { label: 'Usage', icon: 'gauge' },
};

const styles = StyleSheet.create({
  corner: { position: 'absolute', top: SIDE_BODY_TOP, right: PANE_GUTTER, zIndex: 1 },
  button: { height: SIDE_SECTION_HEAD, justifyContent: 'center', paddingLeft: 8 },
  hidden: { opacity: 0 },
  menu: { minWidth: MENU_WIDTH },
});

function SideMenu(): ReactNode {
  const view = useSideView();
  return (
    <View accessibilityRole="menu" accessibilityLabel="Sections" style={styles.menu}>
      <MenuHeading text="Sections" />
      {SIDE_SECTIONS.map((id) => (
        <DropdownMenuItem key={id} label={SECTIONS[id].label} icon={<MenuIcon name={SECTIONS[id].icon} />} selected={!view.hidden.has(id)} onPress={() => { toggleSideSection(id); }} />
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem label="Show empty sections" icon={<MenuIcon name="eye" />} selected={view.empty} onPress={toggleSideEmpty} />
    </View>
  );
}

export function SideFilter({ over, onClose }: { over: boolean; onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  return (
    <View style={styles.corner}>
      <Dropdown label="Sections" align="end" style={styles.button} onClose={onClose} menu={() => <SideMenu />}>
        {(lit: boolean) => (
          <View style={touch || over || lit ? undefined : styles.hidden}>
            <Icon name="filter" size={ICON_SIZE.sm} color={lit ? palette.link : palette.sub} />
          </View>
        )}
      </Dropdown>
    </View>
  );
}

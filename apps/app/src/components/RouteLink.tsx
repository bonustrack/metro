import { type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { Link } from 'expo-router';
import { contextMenuProps, type ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { lightHaptic } from '../lib/haptic.js';
import { pathOfHash } from '../lib/location.js';
import { useHover } from './ui/hover.js';

interface RouteLinkProps {
  to: string;
  label?: string;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
  hoverStyle?: StyleProp<ViewStyle>;
  onPress?: (event: { preventDefault: () => void }) => void;
  onHoverIn?: (event: { currentTarget: unknown }) => void;
  onHoverOut?: () => void;
  onContextMenu?: (point: ContextMenuPoint) => void;
  children: ReactNode;
}

type LinkPressProps = PressableProps & { onClick?: PressableProps['onPress'] };

function holdProps(open: ((point: ContextMenuPoint) => void) | undefined): Pick<PressableProps, 'onLongPress'> {
  if (Platform.OS === 'web' || open === undefined) return {};
  return {
    onLongPress: (event) => {
      lightHaptic();
      open({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
    },
  };
}

function LinkPress({ onClick, onPress, ...props }: LinkPressProps): ReactNode {
  return <Pressable {...props} onPress={onClick ?? onPress} />;
}

export function PressLink({ label, style, onPress, onContextMenu, children }: Pick<RouteLinkProps, 'label' | 'style' | 'onContextMenu' | 'children'> & { onPress: () => void }): ReactNode {
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label} style={style} onPress={onPress} {...contextMenuProps(onContextMenu)} {...holdProps(onContextMenu)}>
      {children}
    </Pressable>
  );
}

export function RouteLink({ to, label, selected, style, hoverStyle, onPress, onHoverIn, onHoverOut, onContextMenu, children }: RouteLinkProps): ReactNode {
  const [hovered, hover] = useHover();
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    onHoverIn?.(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    onHoverOut?.();
  };
  const frame = StyleSheet.flatten([style, hovered ? hoverStyle : null]);
  return (
    <Link href={pathOfHash(to)} asChild push replace={false} onPress={onPress}>
      <LinkPress accessibilityLabel={label} accessibilityState={selected === undefined ? undefined : { selected }} onHoverIn={enter} onHoverOut={leave} style={frame} {...contextMenuProps(onContextMenu)} {...holdProps(onContextMenu)}>
        {children}
      </LinkPress>
    </Link>
  );
}

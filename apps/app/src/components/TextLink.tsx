import { type ReactNode } from 'react';
import { Link } from 'expo-router';
import { Text } from '@stage-labs/kit/react-native/text';
import { type TextSizeToken } from '@stage-labs/kit/react-native/text';
import { type TextStyle } from 'react-native';
import { pathOfHash } from '../lib/location.js';
import { outLinkProps } from '../lib/link-props.js';

const UNDERLINE: TextStyle = { textDecorationLine: 'underline' };

interface TextLinkProps {
  children: ReactNode;
  size?: TextSizeToken;
  to?: string;
  url?: string;
  onPress?: () => void;
}

export function TextLink({ children, size = 'md', to, url, onPress }: TextLinkProps): ReactNode {
  if (to !== undefined)
    return (
      <Link href={pathOfHash(to)} push>
        <Text size={size} color="link" style={UNDERLINE}>
          {children}
        </Text>
      </Link>
    );
  if (url !== undefined)
    return (
      <Text size={size} color="link" style={UNDERLINE} accessibilityRole="link" {...outLinkProps(url)}>
        {children}
      </Text>
    );
  return (
    <Text size={size} color="link" style={UNDERLINE} accessibilityRole="link" onPress={onPress}>
      {children}
    </Text>
  );
}

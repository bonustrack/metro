import { type ReactNode, useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { Text } from '@stage-labs/kit/react-native/text';
import { brandSrc } from '@metro-labs/core/brands';
import { siteIconUrl } from '@metro-labs/client/api/icons';
import { location } from '@metro-labs/client/platform';
import { brandSvg } from '../lib/brand-svg.js';
import { SkeletonBlock } from './ui/Skeleton.js';

interface ConnectorFaviconProps {
  name: string;
  url: string;
  size: number;
  radius?: number;
}

const faviconRadius = (size: number): number => Math.round(size / 4);

const absolute = (src: string): string => (src.startsWith('/') ? `${location().origin()}${src}` : src);

const RETRY_MS = [2_000, 10_000, 30_000];

function Picture({ src, size, onError }: { src: string; size: number; onError: () => void }): ReactNode {
  const box = { width: size, height: size };
  const svg = brandSvg(src);
  if (svg !== null) return <SvgXml xml={svg} width={size} height={size} onError={onError} />;
  return <Image source={{ uri: absolute(src) }} style={box} resizeMode="contain" onError={onError} />;
}

export function ConnectorFavicon({ url, ...props }: ConnectorFaviconProps): ReactNode {
  const dark = useKitScheme() === 'dark';
  const src = brandSrc(url, dark) ?? siteIconUrl(url);
  return <Favicon key={src} src={src} {...props} />;
}

function Favicon({ name, src, size, radius = faviconRadius(size) }: Omit<ConnectorFaviconProps, 'url'> & { src: string }): ReactNode {
  const palette = useKitPalette();
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const blank = failed || src === '';
  useEffect(() => {
    const wait = RETRY_MS[tries];
    if (!failed || wait === undefined) return undefined;
    const timer = setTimeout(() => {
      setTries(tries + 1);
      setFailed(false);
    }, wait);
    return () => {
      clearTimeout(timer);
    };
  }, [failed, tries]);
  const tile = {
    width: size,
    height: size,
    minWidth: size,
    borderRadius: radius,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: blank ? palette.inputBg : 'transparent',
  } as const;
  return (
    <View style={tile}>
      {blank ? (
        <Text size="md" fontWeight="semibold" color="secondary">
          {(name.trim()[0] ?? '?').toUpperCase()}
        </Text>
      ) : (
        <Picture
          src={src}
          size={size}
          onError={() => {
            setFailed(true);
          }}
        />
      )}
    </View>
  );
}

export function ConnectorFaviconSkeleton({ size, radius = faviconRadius(size) }: { size: number; radius?: number }): ReactNode {
  return <SkeletonBlock width={size} height={size} radius={radius} />;
}

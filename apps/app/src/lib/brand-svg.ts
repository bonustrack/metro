import svgs from './brand-svgs.json';

const BY_SRC: Partial<Record<string, string>> = svgs;

export const brandSvg = (src: string): string | null => BY_SRC[src] ?? null;

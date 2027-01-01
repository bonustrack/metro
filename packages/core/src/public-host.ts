const V4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const V6: readonly (readonly [string, number])[] = [
  ['2001::', 32], ['2001:10::', 28], ['2001:20::', 28], ['2001:db8::', 32], ['2002::', 16],
];

function bytesV4(host: string): number[] | null {
  const parts = host.split('.');
  return parts.length === 4 && parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255) ? parts.map(Number) : null;
}

const groups = (text: string): string[] => (text === '' ? [] : text.split(':'));

function bytesV6(host: string): number[] | null {
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const [head, tail] = [groups(halves[0] ?? ''), groups(halves[1] ?? '')];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...Array.from({ length: missing }, () => '0'), ...tail];
  if (!all.every((one) => /^[0-9a-f]{1,4}$/i.test(one))) return null;
  return all.flatMap((one) => [parseInt(one, 16) >> 8, parseInt(one, 16) & 255]);
}

function within(bytes: number[], base: number[] | null, prefix: number): boolean {
  return base !== null && bytes.every((byte, i) => {
    const mask = (255 << (8 - Math.min(8, Math.max(0, prefix - i * 8)))) & 255;
    return (byte & mask) === ((base[i] ?? 0) & mask);
  });
}

export function publicLiteral(address: string, family: number): boolean {
  if (family === 4) {
    const bytes = bytesV4(address);
    return bytes !== null && !V4.some(([base, prefix]) => within(bytes, bytesV4(base), prefix));
  }
  const bytes = bytesV6(address);
  return bytes !== null && within(bytes, bytesV6('2000::'), 3) && !V6.some(([base, prefix]) => within(bytes, bytesV6(base), prefix));
}

export function publicHost(host: string): boolean {
  if (host.includes(':')) return publicLiteral(host, 6);
  const labels = host.split('.');
  if (/^(?:\d+|0x[0-9a-f]*)$/.test(labels.at(-1) ?? '')) return publicLiteral(host, 4);
  if (/(^|\.)(localhost|local|internal|lan|home|invalid|test|onion)$/.test(host)) return false;
  return labels.length > 1 && labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export const webHost = (host: string): boolean => publicHost(host) && host !== '168.63.129.16';

export function webPage(raw: unknown): URL | null {
  if (typeof raw !== 'string' || /[\s\\]/.test(raw) || raw.length > 4096 || !/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.port !== '') return null;
    return !url.username && !url.password && webHost(url.hostname.replace(/^\[|\]$/g, '')) ? url : null;
  } catch {
    return null;
  }
}

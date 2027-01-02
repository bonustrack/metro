import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandSvg } from '../src/lib/brand-svg.ts';
import { brandSvg as webBrandSvg } from '../src/lib/brand-svg.web.ts';
import svgs from '../src/lib/brand-svgs.json';

const BRANDS = join(import.meta.dir, '..', 'public', 'brands');

describe('the brand logos inside the phone app', () => {
  test('hold every svg of public/brands as it is (after a change: bun apps/app/scripts/brand-svgs.ts)', () => {
    const files = readdirSync(BRANDS).filter((file) => file.endsWith('.svg'));
    expect(Object.keys(svgs).sort()).toEqual(files.map((file) => `/brands/${file}`).sort());
    for (const file of files) expect(brandSvg(`/brands/${file}`)).toBe(readFileSync(join(BRANDS, file), 'utf8'));
  });

  test('leave the web page and every other icon to their address', () => {
    expect(webBrandSvg('/brands/claude.svg')).toBeNull();
    expect(brandSvg('/brands/routeway.png')).toBeNull();
    expect(brandSvg('https://api.metro.box/api/icons?host=example.com')).toBeNull();
  });
});

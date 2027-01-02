import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const brands = join(import.meta.dir, '..', 'public', 'brands');
const target = join(import.meta.dir, '..', 'src', 'lib', 'brand-svgs.json');

const files = readdirSync(brands).filter((file) => file.endsWith('.svg')).sort();
const svgs = Object.fromEntries(files.map((file) => [`/brands/${file}`, readFileSync(join(brands, file), 'utf8')]));
writeFileSync(target, `${JSON.stringify(svgs, null, 2)}\n`);

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('../src/phone/page/', import.meta.url));

export async function pageSource(): Promise<string> {
  const hash = createHash('sha256');
  for (const name of (await readdir(folder)).sort()) hash.update(name).update(await readFile(`${folder}${name}`));
  return hash.digest('hex').slice(0, 16);
}

async function pageScript(): Promise<string> {
  const built = await Bun.build({ entrypoints: [`${folder}index.ts`], target: 'browser', format: 'iife', minify: true });
  const code = `(function(phoneRequest){${(await built.outputs[0].text()).trim()}})`;
  return code.replaceAll('\\', '\\\\').replaceAll('\'', '\\\'').replaceAll('\n', '\\n');
}

if (import.meta.main) await Bun.write(`${folder}../page-script.ts`, `export const PAGE_SOURCE = '${await pageSource()}';\nexport const PAGE_SCRIPT = '${await pageScript()}';\n`);

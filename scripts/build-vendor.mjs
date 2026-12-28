import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const vendor = new URL('../public/vendor/', import.meta.url);
const fontDirectory = dirname(require.resolve('@fontsource-variable/dm-sans/package.json'));
const chartDirectory = dirname(require.resolve('lightweight-charts/package.json'));
const virtualDirectory = dirname(require.resolve('@tanstack/virtual-core/package.json'));

await mkdir(vendor, { recursive: true });
await Promise.all([
  copyFile(fontDirectory + '/files/dm-sans-latin-wght-normal.woff2', new URL('dm-sans.woff2', vendor)),
  copyFile(fontDirectory + '/LICENSE', new URL('dm-sans.LICENSE.txt', vendor)),
  copyFile(chartDirectory + '/dist/lightweight-charts.standalone.production.mjs', new URL('lightweight-charts.js', vendor)),
  copyFile(chartDirectory + '/LICENSE', new URL('lightweight-charts.LICENSE.txt', vendor)),
  copyFile(virtualDirectory + '/LICENSE', new URL('virtual-core.LICENSE.txt', vendor)),
  build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    stdin: {
      contents: "export { Virtualizer, observeElementRect, observeElementOffset, elementScroll } from '@tanstack/virtual-core';",
      resolveDir: fileURLToPath(new URL('..', import.meta.url))
    },
    outfile: fileURLToPath(new URL('virtual-core.js', vendor)),
    bundle: true,
    format: 'esm',
    target: 'es2020',
    minify: true,
    legalComments: 'inline',
    banner: { js: '/*! TanStack Virtual Core (MIT). See virtual-core.LICENSE.txt. */' }
  })
]);

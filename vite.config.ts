import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import * as mdi from '@mdi/js';

/** Icons per file. Small enough that a wall showing twenty different icons
 *  reads about 300 KB, large enough that a battery's levels share a file. */
const ICONS_PER_FILE = 60;

const icons = Object.entries(mdi)
  .filter(([name, path]) => name.startsWith('mdi') && typeof path === 'string')
  .sort(([a], [b]) => (a < b ? -1 : 1));

const iconFiles = Array.from(
  { length: Math.ceil(icons.length / ICONS_PER_FILE) },
  (_, i) => icons.slice(i * ICONS_PER_FILE, (i + 1) * ICONS_PER_FILE),
);

/** Home Assistant's icon catalog, written next to the bundle rather than into
 *  it: dist/mdi/<n>.json maps @mdi/js export names to path data in name order,
 *  and the bundle carries only the name each file starts with
 *  (src/mdi-catalog.ts). The icon set's license ships beside them. */
function mdiCatalog(): Plugin {
  const id = 'virtual:mdi-index';
  const sources = iconFiles.map((file) => JSON.stringify(Object.fromEntries(file)));
  const version = createHash('sha256').update(sources.join('\n')).digest('hex').slice(0, 10);
  return {
    name: 'mdi-catalog',
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load: (resolved) => (resolved === `\0${id}`
      ? `export const ICON_FILE_STARTS = ${JSON.stringify(iconFiles.map((file) => file[0][0]))};
export const ICON_FILES_VERSION = ${JSON.stringify(version)};`
      : undefined),
    generateBundle() {
      sources.forEach((source, i) => {
        this.emitFile({ type: 'asset', fileName: `mdi/${i}.json`, source });
      });
      this.emitFile({
        type: 'asset',
        fileName: 'mdi-icons-LICENSE.txt',
        source: readFileSync(fileURLToPath(new URL('./node_modules/@mdi/js/LICENSE', import.meta.url))),
      });
    },
  };
}

export default defineConfig({
  plugins: [mdiCatalog()],
  esbuild: {
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
  },
  build: {
    lib: {
      entry: 'src/index.tsx',
      formats: ['iife'],
      name: '__HS_PLUGIN__',
      fileName: () => 'bundle.js',
    },
    sourcemap: true,
    outDir: 'dist',
    rollupOptions: {
      external: ['react', 'react-dom'],
      output: {
        // 'named' ensures the IIFE always produces an object ({ default: ... })
        // rather than assigning a bare value when there is only a default export.
        // The plugin loader reads window.__HS_PLUGIN__['default'].
        exports: 'named',
        globals: {
          react: 'React',
          'react-dom': 'ReactDOM',
        },
      },
    },
  },
});

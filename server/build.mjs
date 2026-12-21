// Bundles the API and all its dependencies into ONE file: dist/index.js.
// Shared hosting then needs no `npm install` — FTP uploads a single file.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false, // keep FTP uploads small
  minify: true,
  keepNames: true,
  legalComments: 'none',
  external: ['pg-native'], // optional native driver; pure-JS pg is used
  loader: { '.sql': 'text' }, // migrations ship inside the bundle
  logLevel: 'info',
});

// Photo optimizing runs in a worker thread from its own file (lib/image-pool.ts), next to index.js.
await build({
  entryPoints: ['src/lib/image-worker.ts'],
  outfile: 'dist/image-worker.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  minify: true,
  legalComments: 'none',
  logLevel: 'info',
});

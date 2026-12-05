// Bundles the MCP (core + extensions + Nick's mpc-server client) into dist/ for npm.
// Runtime libraries stay real dependencies; mpc-server is a local workspace package, so it is bundled.
import { rm } from 'node:fs/promises';

import { build } from 'esbuild';

await rm('dist', { recursive: true, force: true });
const result = await build({
  entryPoints: ['src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@modelcontextprotocol/sdk', '@silencelaboratories/dkls-wasm-ll-node', 'fast-xml-parser', 'viem', 'zod'],
  metafile: true,
  logLevel: 'warning',
});
const bundled = new Set(Object.keys(result.metafile.inputs).filter((p) => p.includes('node_modules')).map((p) => p.split('node_modules/').pop()!.split('/').slice(0, 2).join('/')));
console.log('built dist/; bundled third-party:', bundled.size ? [...bundled].join(', ') : 'none');
console.log('external imports:', [...new Set(Object.values(result.metafile.outputs).flatMap((o) => o.imports.filter((i) => i.external).map((i) => i.path.split('/').slice(0, i.path.startsWith('@') ? 2 : 1).join('/'))))].join(', '));

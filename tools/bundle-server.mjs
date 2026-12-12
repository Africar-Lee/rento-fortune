/**
 * Bundles the server and everything it imports (fastify, socket.io, @rento/shared) into
 * one ESM file, so a deploy ships ~350 KB gzipped instead of a 5 MB node_modules.
 *
 *   npm run bundle:server   →  server/bundle/index.mjs   (run it with: node server/bundle/index.mjs)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

await build({
  entryPoints: [path.join(root, 'server/src/index.ts')],
  outfile: path.join(root, 'server/bundle/index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  minify: true,
  legalComments: 'none',
  // Read shared from source so the bundle never picks up a stale shared/dist.
  alias: { '@rento/shared': path.join(root, 'shared/index.ts') },
  // Optional native speed-ups that `ws` loads inside try/catch.
  external: ['bufferutil', 'utf-8-validate'],
  // CommonJS dependencies call require() and read __dirname; give them both in ESM.
  banner: {
    js: [
      "import { createRequire as __rentoRequire } from 'node:module';",
      "import { fileURLToPath as __rentoPath } from 'node:url';",
      "import __rentoNodePath from 'node:path';",
      'const require = __rentoRequire(import.meta.url);',
      'const __filename = __rentoPath(import.meta.url);',
      'const __dirname = __rentoNodePath.dirname(__filename);',
    ].join('\n'),
  },
  logLevel: 'info',
});

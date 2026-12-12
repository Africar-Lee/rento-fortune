// Runs after `vite build` and rewrites dist/ for two things:
//
// 1. Two sources. The page's script and style tags become an inline loader (asset-loader.js) that
//    takes them from the game server or from jsDelivr, whichever is faster where the page is
//    opened. CI publishes dist/assets to the repo's `cdn` branch and replaces CDN_PLACEHOLDER
//    in index.html with that commit's jsDelivr URL. When that does not happen, everything is
//    served by the game server as before.
// 2. Compression. Text files get .br and .gz copies, which the server sends to browsers that
//    accept them (@fastify/static preCompressed). index.html is left alone because CI edits it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '../dist');
const assetsDir = path.join(dist, 'assets');
const indexFile = path.join(dist, 'index.html');

// A valid URL that is never fetched (.invalid), so the import map accepts it before CI fills it in.
export const CDN_PLACEHOLDER = 'https://cdn-placeholder.rento.invalid/';
const PROBE_FILE = 'rento-probe.bin';
const PROBE_BYTES = 32 * 1024;
const COMPRESSIBLE = /\.(js|css|svg|json|txt)$/;

const sri = (file) => 'sha384-' + crypto.createHash('sha384').update(fs.readFileSync(file)).digest('base64');

let html = fs.readFileSync(indexFile, 'utf8');
if (html.includes('const M = ')) {
  console.log('[postbuild] index.html already processed');
  process.exit(0);
}

// The tags Vite wrote, e.g. <script type="module" crossorigin src="./assets/index-abc.js"></script>.
const assetPath = (url) => url.replace(/^\.?\//, '');
let entry = null;
const preload = [];
const css = [];
html = html.replace(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"[^>]*><\/script>\s*/g, (_, src) => {
  entry = assetPath(src);
  return '';
});
html = html.replace(/<link\b[^>]*\brel="(modulepreload|stylesheet)"[^>]*\bhref="([^"]+)"[^>]*>\s*/g, (_, rel, href) => {
  (rel === 'modulepreload' ? preload : css).push(assetPath(href));
  return '';
});
if (!entry || !entry.startsWith('assets/') || css.length === 0) {
  throw new Error(`[postbuild] could not find the entry script and stylesheet in ${indexFile}`);
}

// Integrity hashes for every script and stylesheet, under the paths the loader uses.
const integrity = {};
const importMapIntegrity = {};
for (const name of fs.readdirSync(assetsDir)) {
  if (!/\.(js|css)$/.test(name)) continue;
  const rel = `assets/${name}`;
  integrity[rel] = sri(path.join(assetsDir, name));
  // Lazily imported chunks (editor, admin) are checked through the import map, where supported.
  if (name.endsWith('.js')) {
    importMapIntegrity[`/${rel}`] = integrity[rel];
    importMapIntegrity[`${CDN_PLACEHOLDER}${rel}`] = integrity[rel];
  }
}

// A file of random bytes, so compression cannot shrink it: the loader times it from both sources.
fs.writeFileSync(path.join(dist, PROBE_FILE), crypto.randomBytes(PROBE_BYTES));

const manifest = {
  build: entry,
  cdn: CDN_PLACEHOLDER,
  entry,
  preload,
  css,
  probe: PROBE_FILE,
  integrity: Object.fromEntries([entry, ...preload, ...css].map((p) => [p, integrity[p]])),
};
const loader = fs.readFileSync(path.join(here, 'asset-loader.js'), 'utf8').replace(/^\/\/.*\n/gm, '');
const head =
  `<script type="importmap">${JSON.stringify({ integrity: importMapIntegrity })}</script>\n` +
  `<script>const M = ${JSON.stringify(manifest)};\n${loader}</script>\n`;
html = html.replace('</head>', `${head}</head>`);
// Something to look at while the files arrive on a slow line; React replaces it.
html = html.replace(
  '<div id="root"></div>',
  '<div id="root"><p style="margin:0;padding:64px 16px;text-align:center;font:600 16px/1.6 system-ui,-apple-system,\'PingFang SC\',\'Microsoft YaHei\',sans-serif;color:#111">正在加载 Rento Fortune…</p></div>'
);
fs.writeFileSync(indexFile, html);

// Pre-compressed copies for the game server.
let saved = 0;
let count = 0;
for (const dir of [dist, assetsDir]) {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (!COMPRESSIBLE.test(name) || !fs.statSync(file).isFile()) continue;
    const raw = fs.readFileSync(file);
    if (raw.length < 1024) continue;
    const br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
    fs.writeFileSync(`${file}.br`, br);
    fs.writeFileSync(`${file}.gz`, zlib.gzipSync(raw, { level: 9 }));
    saved += raw.length - br.length;
    count++;
  }
}
console.log(
  `[postbuild] loader: entry ${entry}, ${preload.length} preloads, ${css.length} stylesheet(s); ` +
    `compressed ${count} files (brotli saves ${Math.round(saved / 1024)} KB)`
);

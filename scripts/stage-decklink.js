'use strict';
// Copies the compiled DeckLink addon from native/decklink into node_modules/showcue-decklink so that
// electron-builder packages it. Only the runtime files are copied (no SDK headers or build intermediates).
// Fails if the addon is missing or doesn't load, so a release can't silently ship without DeckLink.
// Usage: node scripts/stage-decklink.js [expected-arch]   e.g. arm64 | x64
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const src = path.join(root, 'native', 'decklink');
const dst = path.join(root, 'node_modules', 'showcue-decklink');
const node = path.join(src, 'build', 'Release', 'showcue_decklink.node');
if (!fs.existsSync(node)) { console.error('DeckLink addon not compiled: ' + node); process.exit(1); }

fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(path.join(dst, 'build', 'Release'), { recursive: true });
const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
delete pkg.scripts; delete pkg.dependencies; delete pkg.gypfile;   // runtime copy: nothing to build or install
fs.writeFileSync(path.join(dst, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
fs.copyFileSync(path.join(src, 'index.js'), path.join(dst, 'index.js'));
fs.copyFileSync(node, path.join(dst, 'build', 'Release', 'showcue_decklink.node'));

const want = process.argv[2];
if (want && process.platform === 'darwin') {
  const archs = execFileSync('lipo', ['-archs', node], { encoding: 'utf8' }).trim();
  const ok = archs.split(/\s+/).includes(want === 'x64' ? 'x86_64' : want);
  console.log(`DeckLink addon architecture: ${archs}`);
  if (!ok) { console.error(`expected ${want}`); process.exit(1); }
}
if (!want || want === process.arch) {
  console.log('DeckLink addon OK', require(dst).info());
}

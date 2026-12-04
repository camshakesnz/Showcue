#!/usr/bin/env node
/*
  Refresh ShowCue's bundled fixture libraries.

  Usage:
    git clone --depth 1 https://github.com/mcallegari/qlcplus /tmp/qlcplus
    git clone --depth 1 https://github.com/OpenLightingProject/open-fixture-library /tmp/ofl
    node tools/update-fixture-library.js /tmp/qlcplus /tmp/ofl

  Copies the QLC+ (.qxf, Apache-2.0) and Open Fixture Library (.json, MIT) definitions into
  src/fixtures/ and writes src/fixtures/index.json for searching. Profiles are converted to
  ShowCue's own format when they are patched (src/renderer/fixtures.js).
*/
'use strict';
const fs = require('fs');
const path = require('path');

const [qlcRoot, oflRoot] = process.argv.slice(2);
if (!qlcRoot || !oflRoot) { console.error('usage: update-fixture-library.js <qlcplus checkout> <ofl checkout>'); process.exit(1); }
const OUT = path.join(__dirname, '..', 'src', 'fixtures');

function rmrf(p) { if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true }); }
function copyFile(src, dst) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");

const index = [];

// ---------- QLC+ ----------
const qlcSrc = path.join(qlcRoot, 'resources', 'fixtures');
rmrf(path.join(OUT, 'qlcplus'));
for (const man of fs.readdirSync(qlcSrc)) {
  const dir = path.join(qlcSrc, man);
  if (!fs.statSync(dir).isDirectory()) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.qxf')) continue;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const get = (tag) => { const m = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(text); return m ? decode(m[1].trim()) : ''; };
    const modes = [];
    const re = /<Mode Name="([^"]*)">([\s\S]*?)<\/Mode>/g;
    let m;
    while ((m = re.exec(text))) modes.push([decode(m[1]), (m[2].match(/<Channel Number=/g) || []).length]);
    if (!modes.length) continue;
    const rel = `qlcplus/${man}/${f}`;
    copyFile(path.join(dir, f), path.join(OUT, rel));
    index.push({ s: 'Q', p: rel, m: get('Manufacturer') || man, n: get('Model') || f.replace(/\.qxf$/, ''), t: get('Type'), o: modes });
  }
}
copyFile(path.join(qlcRoot, 'COPYING'), path.join(OUT, 'qlcplus', 'LICENSE-Apache-2.0.txt'));

// ---------- Open Fixture Library ----------
const oflSrc = path.join(oflRoot, 'fixtures');
rmrf(path.join(OUT, 'ofl'));
const manufacturers = JSON.parse(fs.readFileSync(path.join(oflSrc, 'manufacturers.json'), 'utf8'));
copyFile(path.join(oflSrc, 'manufacturers.json'), path.join(OUT, 'ofl', 'manufacturers.json'));
function oflFootprint(fx, mode) {
  let n = 0;
  for (const ch of mode.channels) {
    if (ch && typeof ch === 'object' && ch.insert === 'matrixChannels') {
      n += pixelKeys(fx, ch.repeatFor).length * ch.templateChannels.length;
    } else n += 1;
  }
  return n;
}
function pixelKeys(fx, repeatFor) {
  if (Array.isArray(repeatFor)) return repeatFor;
  const mx = fx.matrix || {};
  if (repeatFor === 'eachPixelGroup') return Object.keys(mx.pixelGroups || {});
  if (mx.pixelKeys) return mx.pixelKeys.flat(2).filter((k) => k !== null);
  const [x = 1, y = 1, z = 1] = mx.pixelCount || [1, 1, 1];
  const keys = [];
  for (let i = 0; i < x * y * z; i++) keys.push(String(i + 1));
  return keys;
}
for (const man of fs.readdirSync(oflSrc)) {
  const dir = path.join(oflSrc, man);
  if (!fs.statSync(dir).isDirectory()) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    let fx;
    try { fx = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
    if (!fx.modes || fx.redirectTo) continue;
    const rel = `ofl/${man}/${f}`;
    copyFile(path.join(dir, f), path.join(OUT, rel));
    index.push({ s: 'O', p: rel, m: (manufacturers[man] && manufacturers[man].name) || man, n: fx.name, t: (fx.categories || [])[0] || '', o: fx.modes.map((md) => [md.name, oflFootprint(fx, md)]) });
  }
}
copyFile(path.join(oflRoot, 'LICENSE'), path.join(OUT, 'ofl', 'LICENSE-MIT.txt'));

index.sort((a, b) => a.m.localeCompare(b.m) || a.n.localeCompare(b.n) || a.s.localeCompare(b.s));
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ updated: new Date().toISOString().slice(0, 10), fixtures: index }));
fs.writeFileSync(path.join(OUT, 'README.md'), `# Bundled fixture libraries

- \`qlcplus/\` – fixture definitions from [QLC+](https://github.com/mcallegari/qlcplus), Apache License 2.0 (see LICENSE-Apache-2.0.txt).
- \`ofl/\` – fixture definitions from the [Open Fixture Library](https://github.com/OpenLightingProject/open-fixture-library), MIT License (see LICENSE-MIT.txt).

Refresh with \`node tools/update-fixture-library.js <qlcplus checkout> <ofl checkout>\`.
`);
console.log(`Indexed ${index.filter((x) => x.s === 'Q').length} QLC+ and ${index.filter((x) => x.s === 'O').length} OFL fixtures`);

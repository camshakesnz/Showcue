'use strict';
// Runs every test/NN-*.test.js in order (or the ones named on the command line).
//   npm test                 everything
//   npm test -- timing link  only files whose names contain those words
const fs = require('fs');
const path = require('path');
const h = require('./lib/harness');
(async () => {
  const want = process.argv.slice(2);
  const files = fs.readdirSync(__dirname).filter((f) => /^\d\d-.*\.test\.js$/.test(f)).sort().filter((f) => !want.length || want.some((w) => f.includes(w)));
  const t0 = Date.now();
  for (const f of files) {
    console.log(`\n▶ ${f.replace(/\.test\.js$/, '')}`);
    try { await require(path.join(__dirname, f))(h); }
    catch (e) { h.check(false, `${f} crashed: ${e.stack || e}`); }
  }
  const { failures, results } = h.summary();
  console.log(`\n${results.length - failures}/${results.length} checks passed in ${((Date.now() - t0) / 1000).toFixed(0)} s${failures ? ` – ${failures} FAILED` : ''}`);
  process.exit(failures ? 1 : 0);
})();

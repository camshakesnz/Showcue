'use strict';
// Windows only: turns the SDK's DeckLinkAPI.idl into DeckLinkAPI_h.h + DeckLinkAPI_i.c with MIDL
// (needs the Visual Studio developer tools on PATH), then prints the output folder for binding.gyp.
// Run by gyp while it configures, so MIDL's arguments reach it exactly as written here.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const inc = path.join(root, 'sdk', 'Win', 'include');
const out = path.join(root, 'build', 'midl');
fs.mkdirSync(out, { recursive: true });
if (!fs.existsSync(path.join(out, 'DeckLinkAPI_i.c'))) {
  try {
    execFileSync('midl', ['/nologo', '/env', 'win64', '/I', inc, '/h', 'DeckLinkAPI_h.h', '/iid', 'DeckLinkAPI_i.c', '/tlb', 'DeckLinkAPI.tlb', '/out', out, path.join(inc, 'DeckLinkAPI.idl')],
      { stdio: ['ignore', process.stderr, process.stderr], windowsHide: true });
  } catch (e) {
    process.stderr.write(`MIDL failed (${e.message}). Run this from a Visual Studio developer prompt so midl and cl are on PATH.\n`);
    process.exit(1);
  }
}
process.stdout.write(out.replace(/\\/g, '/'));

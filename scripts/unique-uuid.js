// electron-builder afterPack hook (runs before signing): give ShowCue's main executable its own
// Mach-O UUID (LC_UUID).
//
// Why: the Mac app's main executable is Electron's prebuilt binary, so every app built on the same
// Electron version has the SAME LC_UUID. macOS Local Network privacy (NECP) identifies a program by
// that UUID, and two programs sharing one confuse it (Apple's Local Network Privacy FAQ-17,
// developer.apple.com/forums/thread/737416). The symptom is Art-Net/sACN being blocked when ShowCue
// is opened from Finder, while it works launched from Terminal (which lends its own permission).
//
// The UUID is derived from the app ID and the CPU type, so it is the same in every ShowCue build
// (macOS keeps treating upgrades as the same program) and different from every other Electron app.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LC_UUID = 0x1b;
const MH_MAGIC_64 = 0xfeedfacf, MH_CIGAM_64 = 0xcffaedfe, FAT_MAGIC = 0xcafebabe, FAT_MAGIC_64 = 0xcafebabf;

function stableUuid(seed) {
  const h = crypto.createHash('sha256').update(seed).digest().subarray(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; // version 5-style (name-based)
  h[8] = (h[8] & 0x3f) | 0x80; // RFC 4122 variant
  return h;
}

// Patch one thin 64-bit Mach-O at `off` inside buf. Returns [old, new] UUID hex, or null.
function patchThin(buf, off, seed) {
  const magic = buf.readUInt32LE(off);
  if (magic !== MH_MAGIC_64 && magic !== MH_CIGAM_64) return null;
  const le = magic === MH_MAGIC_64;
  const r32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const cputype = r32(off + 4), ncmds = r32(off + 16);
  let p = off + 32; // sizeof(mach_header_64)
  for (let i = 0; i < ncmds; i++) {
    const cmd = r32(p), size = r32(p + 4);
    if (cmd === LC_UUID) {
      const old = Buffer.from(buf.subarray(p + 8, p + 24));
      const neu = stableUuid(`${seed}:${cputype}`);
      neu.copy(buf, p + 8);
      return [old.toString('hex'), neu.toString('hex')];
    }
    if (!size) break;
    p += size;
  }
  return null;
}

function patchFile(file, seed) {
  const buf = fs.readFileSync(file);
  const magic = buf.readUInt32BE(0);
  const done = [];
  if (magic === FAT_MAGIC || magic === FAT_MAGIC_64) {
    const n = buf.readUInt32BE(4), wide = magic === FAT_MAGIC_64;
    for (let i = 0; i < n; i++) {
      const e = 8 + i * (wide ? 32 : 20);
      const off = wide ? Number(buf.readBigUInt64BE(e + 8)) : buf.readUInt32BE(e + 8);
      const r = patchThin(buf, off, seed); if (r) done.push(r);
    }
  } else {
    const r = patchThin(buf, 0, seed); if (r) done.push(r);
  }
  if (done.length) fs.writeFileSync(file, buf);
  return done;
}

exports.patchFile = patchFile;
exports.stableUuid = stableUuid;
exports.default = async function uniqueUuid(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const info = context.packager.appInfo;
  const exe = path.join(context.appOutDir, `${info.productFilename}.app`, 'Contents', 'MacOS', info.productFilename);
  const done = patchFile(exe, info.id || 'nz.co.shakes.showcue');
  console.log(done.length ? `  • gave ${path.basename(exe)} its own Mach-O UUID (${done.map((d) => d[1]).join(', ')})` : `  • no LC_UUID found in ${exe}`);
};

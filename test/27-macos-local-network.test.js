'use strict';
// macOS Local Network privacy: ShowCue's main executable gets its own Mach-O UUID at build time,
// and DMX output notices sends that macOS refuses, keeps retrying, and clears when they get through.
const path = require('path');
const fs = require('fs');
module.exports = async function (h) {
  const uu = require(path.join(h.ROOT, 'scripts', 'unique-uuid.js'));
  const { DmxOutput } = require(path.join(h.ROOT, 'src', 'dmx.js'));

  // a minimal thin arm64 Mach-O: header + LC_SEGMENT-ish filler + LC_UUID
  const thin = (uuidByte) => {
    const b = Buffer.alloc(32 + 16 + 24);
    b.writeUInt32LE(0xfeedfacf, 0); b.writeUInt32LE(0x0100000c, 4); // arm64
    b.writeUInt32LE(2, 16); b.writeUInt32LE(40, 20);                // ncmds, sizeofcmds
    b.writeUInt32LE(0x2, 32); b.writeUInt32LE(16, 36);               // filler command
    b.writeUInt32LE(0x1b, 48); b.writeUInt32LE(24, 52);              // LC_UUID
    b.fill(uuidByte, 56, 72);
    return b;
  };
  const d = h.tmp('uuid');
  const f1 = path.join(d, 'ShowCue'); fs.writeFileSync(f1, thin(0xaa));
  const r1 = uu.patchFile(f1, 'nz.co.shakes.showcue');
  const got = fs.readFileSync(f1).subarray(56, 72).toString('hex');
  h.check(r1.length === 1 && r1[0][0] === 'aa'.repeat(16) && got === r1[0][1] && got !== 'aa'.repeat(16), 'main executable gets a new Mach-O UUID');
  const f2 = path.join(d, 'ShowCue2'); fs.writeFileSync(f2, thin(0xaa)); uu.patchFile(f2, 'nz.co.shakes.showcue');
  h.check(fs.readFileSync(f2).subarray(56, 72).toString('hex') === got, 'the UUID is the same in every build (upgrades stay the same program to macOS)');
  const f3 = path.join(d, 'Other'); fs.writeFileSync(f3, thin(0xaa)); uu.patchFile(f3, 'com.example.other');
  h.check(fs.readFileSync(f3).subarray(56, 72).toString('hex') !== got, 'a different app ID gets a different UUID');
  // universal (fat) binary with two slices
  const a = thin(0x11), x = thin(0x22); x.writeUInt32LE(0x01000007, 4);
  const fat = Buffer.alloc(4096 * 3); fat.writeUInt32BE(0xcafebabe, 0); fat.writeUInt32BE(2, 4);
  fat.writeUInt32BE(4096, 8 + 8); fat.writeUInt32BE(a.length, 8 + 12); a.copy(fat, 4096);
  fat.writeUInt32BE(8192, 28 + 8); fat.writeUInt32BE(x.length, 28 + 12); x.copy(fat, 8192);
  const f4 = path.join(d, 'Fat'); fs.writeFileSync(f4, fat);
  const r4 = uu.patchFile(f4, 'nz.co.shakes.showcue');
  h.check(r4.length === 2 && r4[0][1] !== r4[1][1], 'both slices of a universal binary are patched, each with its own UUID');

  // DMX: privacy errors are flagged on macOS, cleared by the next good send
  const dmx = new DmxOutput(); dmx.platform = 'darwin'; dmx.openSocket = () => { dmx.reopened = (dmx.reopened || 0) + 1; };
  dmx.sent(Object.assign(new Error('x'), { code: 'EHOSTUNREACH' }));
  h.check(dmx.status().netBlocked === true && dmx.reopened === 1, 'a refused send on macOS shows as “blocked by macOS” and reopens the socket');
  dmx.sent(Object.assign(new Error('x'), { code: 'EHOSTUNREACH' }));
  h.check(dmx.reopened === 1, 'it doesn’t reopen the socket on every packet');
  dmx.sent(null);
  h.check(dmx.status().netBlocked === false && dmx.status().errors === 0, 'the warning clears as soon as a send gets through');
  const lin = new DmxOutput(); lin.platform = 'linux'; lin.openSocket = () => {};
  lin.sent(Object.assign(new Error('x'), { code: 'EHOSTUNREACH' }));
  h.check(!lin.status().netBlocked, 'other platforms just count it as a send error');

  const pkg = JSON.parse(fs.readFileSync(path.join(h.ROOT, 'package.json'), 'utf8'));
  h.check(!!(pkg.build.mac.extendInfo || {}).NSLocalNetworkUsageDescription && pkg.build.afterPack === 'scripts/unique-uuid.js', 'Mac build declares Local Network use and runs the UUID step');
};

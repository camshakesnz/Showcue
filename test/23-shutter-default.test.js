'use strict';
// Shutter / strobe channels must rest open, never strobing: many LED pars have "no function" at 0 on
// their strobe channel, and resting at 255 would strobe them at full speed. No app launch needed.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
module.exports = async function (h) {
  const ctx = { window: {}, console };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(h.ROOT, 'src', 'renderer', 'fixtures.js'), 'utf8'), ctx);
  const F = ctx.window.Fixtures;
  const lib = path.join(h.ROOT, 'src', 'fixtures');

  // Event Lighting Par12x12, 8-channel mode: R G B W A UV Dim Strobe (0-9 no function, 10+ sound/strobe)
  const par = F.parseOfl(JSON.parse(fs.readFileSync(path.join(lib, 'ofl', 'event-lighting', 'par12x12.json'), 'utf8')), 'ofl:par', 'Event Lighting');
  const m8 = par.modes.find((m) => m.name === '8-channel');
  const strobe = m8.channels.find((c) => c.attr === 'shutter');
  h.check(strobe && strobe.def <= 9, `OFL strobe channel with "no function" at 0 rests in that range (default ${strobe && strobe.def})`);

  const inf = F.compile({ id: 'p', profile: 'ofl:par', mode: '8-channel', universe: 1, address: 1 }, par);
  h.check(inf.def.shutter * 255 <= 9, 'compiled fixture default leaves the strobe off');

  // A profile saved in an older show file still carries the strobing default: compile must not use it.
  const old = JSON.parse(JSON.stringify(par));
  old.modes.find((m) => m.name === '8-channel').channels.find((c) => c.attr === 'shutter').def = 255;
  const infOld = F.compile({ id: 'q', profile: 'ofl:par', mode: '8-channel', universe: 1, address: 1 }, old);
  h.check(infOld.def.shutter * 255 <= 9, 'profile saved with a strobing default (255) is corrected when patched');

  // Classic shutter with Closed / Open / Strobe ranges rests in Open; a shutter with no ranges rests at 255.
  const classic = F.parseOfl({ name: 'T', availableChannels: { Shutter: { capabilities: [
    { dmxRange: [0, 7], type: 'ShutterStrobe', shutterEffect: 'Closed' },
    { dmxRange: [8, 15], type: 'ShutterStrobe', shutterEffect: 'Open' },
    { dmxRange: [16, 255], type: 'ShutterStrobe', shutterEffect: 'Strobe', speedStart: 'slow', speedEnd: 'fast' }] } },
  modes: [{ name: '1ch', channels: ['Shutter'] }] }, 'ofl:t', 'Test');
  const sc = classic.modes[0].channels[0];
  h.check(sc.def >= 8 && sc.def <= 15, `Closed/Open/Strobe shutter rests open (default ${sc.def})`);
};

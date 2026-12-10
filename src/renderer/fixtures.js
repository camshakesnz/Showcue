'use strict';
/* Fixture profiles: ShowCue's own format plus importers for QLC+ (.qxf), Open Fixture Library (.json)
   and GDTF (description.xml). Also the attribute model, colour maths and per-fixture compilation. */
(function () {
  // ---------- attribute model ----------
  const FEATURES = {
    intensity: ['dimmer'],
    colour: ['red', 'green', 'blue', 'white', 'ww', 'amber', 'uv', 'lime', 'cyan', 'magenta', 'yellow', 'indigo', 'hue', 'sat', 'cto', 'ctb', 'colorwheel', 'colorwheel2', 'colormacro'],
    position: ['pan', 'tilt'],
    beam: ['shutter', 'gobo', 'gobo2', 'goborot', 'gobo2rot', 'prism', 'prismrot', 'focus', 'zoom', 'iris', 'frost'],
    control: ['ptspeed', 'speed', 'effect', 'control', 'fog', 'fan', 'other']
  };
  const ATTR_FEATURE = {};
  for (const [f, list] of Object.entries(FEATURES)) for (const a of list) ATTR_FEATURE[a] = f;
  const ATTR_LABEL = {
    dimmer: 'Intensity', red: 'Red', green: 'Green', blue: 'Blue', white: 'White', ww: 'Warm white', amber: 'Amber', uv: 'UV', lime: 'Lime',
    cyan: 'Cyan', magenta: 'Magenta', yellow: 'Yellow', indigo: 'Indigo', hue: 'Hue', sat: 'Saturation', cto: 'CTO', ctb: 'CTB',
    colorwheel: 'Colour wheel', colorwheel2: 'Colour wheel 2', colormacro: 'Colour macro', pan: 'Pan', tilt: 'Tilt', shutter: 'Shutter / strobe',
    gobo: 'Gobo', gobo2: 'Gobo 2', goborot: 'Gobo rotation', gobo2rot: 'Gobo 2 rotation', prism: 'Prism', prismrot: 'Prism rotation',
    focus: 'Focus', zoom: 'Zoom', iris: 'Iris', frost: 'Frost', ptspeed: 'Pan/tilt speed', speed: 'Speed', effect: 'Effect', control: 'Control',
    fog: 'Fog / haze', fan: 'Fan', other: 'Other'
  };
  // Attributes that jump to their new value instead of fading (wheels, macros, modes).
  const SNAP = new Set(['colorwheel', 'colorwheel2', 'colormacro', 'gobo', 'gobo2', 'prism', 'shutter', 'effect', 'control', 'other', 'fan']);
  const ALL_ATTRS = Object.keys(ATTR_FEATURE);

  // ---------- small helpers ----------
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const hexToRgb = (h) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  };
  const rgbToHex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('');
  function rgbToHsv({ r, g, b }) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h /= 6; if (h < 0) h += 1; }
    return { h, s: mx ? d / mx : 0, v: mx };
  }
  function hsvToRgb(h, s, v) {
    const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6].reduce((o, x, k) => ((o['rgb'[k]] = x), o), {});
  }
  // perceptual-ish colour distance ("redmean")
  function colourDist(a, b) {
    const rm = (a.r + b.r) / 2, dr = a.r - b.r, dg = a.g - b.g, db = a.b - b.b;
    return Math.sqrt((2 + rm) * dr * dr + 4 * dg * dg + (3 - rm) * db * db);
  }
  // CIE xyY (GDTF colours) to sRGB
  function xyYToRgb(x, y, Y) {
    if (!y) return { r: 1, g: 1, b: 1 };
    Y = (Y > 1 ? Y / 100 : Y) || 1;
    const X = (x * Y) / y, Z = ((1 - x - y) * Y) / y;
    let r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z, g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z, b = 0.0557 * X - 0.204 * Y + 1.057 * Z;
    const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055);
    r = gam(r); g = gam(g); b = gam(b);
    const m = Math.max(r, g, b, 1e-6);
    return { r: clamp01(r / m), g: clamp01(g / m), b: clamp01(b / m) };
  }
  const COLOUR_NAMES = { red: '#ff0000', green: '#00ff00', blue: '#0000ff', white: '#ffffff', amber: '#ffbf00', uv: '#7f00ff', lime: '#bfff00', cyan: '#00ffff', magenta: '#ff00ff', yellow: '#ffff00', indigo: '#4b0082', ww: '#ffd9a0' };

  function capKind(label, preset) {
    const l = String(label || '').toLowerCase();
    if (/^shutteropen$/i.test(preset || '') || /\bopen\b/.test(l) && !/close|strobe|pulse|random/.test(l)) return 'open';
    if (/close/i.test(preset || '') || /\bclosed?\b|blackout/.test(l) && !/strobe/.test(l)) return 'closed';
    if (/strobe|pulse/i.test((preset || '') + ' ' + l)) return 'strobe';
    return '';
  }
  function finishChannel(ch) {
    ch.caps = (ch.caps || []).filter((c) => Number.isFinite(c.min) && Number.isFinite(c.max)).sort((a, b) => a.min - b.min);
    if (ch.def === undefined || ch.def === null || !Number.isFinite(ch.def)) {
      ch.def = 0;
      if (ch.attr === 'pan' || ch.attr === 'tilt') ch.def = 128;
      if (ch.attr === 'shutter') ch.def = shutterRest(ch.caps);
      if (ch.attr === 'iris') { const open = ch.caps.find((c) => c.kind === 'open'); ch.def = open ? Math.round((open.min + open.max) / 2) : 0; }
    } else if (ch.attr === 'shutter' && inStrobe(ch.caps, ch.def)) ch.def = shutterRest(ch.caps);
    return ch;
  }
  // Where a shutter / strobe channel rests when nothing drives it: open, never strobing.
  // Many LED fixtures have a "no function" range at 0 on their strobe channel (= light on, no strobe);
  // a channel with no ranges at all is taken as a classic shutter (255 = open).
  const NO_STROBE = /no ?function|^none$|^off$|no strobe|^open|shutter open|^on$|^light on/i;
  function inStrobe(caps, v) { return (caps || []).some((c) => c.kind === 'strobe' && v >= c.min && v <= c.max); }
  function shutterRest(caps) {
    caps = caps || [];
    if (!caps.length) return 255;
    const mid = (c) => Math.round((c.min + c.max) / 2);
    const open = caps.find((c) => c.kind === 'open') || caps.find((c) => c.kind !== 'strobe' && c.kind !== 'closed' && NO_STROBE.test(String(c.label || '').trim()));
    if (open) return mid(open);
    // no named open range: the first value not inside a strobe or closed range, else 0
    for (let v = 0; v <= 255; v++) if (!caps.some((c) => (c.kind === 'strobe' || c.kind === 'closed') && v >= c.min && v <= c.max)) return v;
    return 0;
  }
  // Link fine channels to their coarse partner inside a mode.
  function linkFine(channels) {
    channels.forEach((ch, i) => {
      if (!ch.fine) return;
      const coarse = channels.findIndex((c, j) => j !== i && !c.fine && c.attr === ch.attr && !channels.some((o) => o.fine && o.coarse === j));
      ch.coarse = coarse >= 0 ? coarse : -1;
    });
    // number repeated wheels (second gobo wheel = gobo2) before pixel cells are treated as repeats
    const counts = {};
    channels.forEach((ch) => {
      if (ch.fine || !['gobo', 'goborot', 'colorwheel'].includes(ch.attr)) return;
      counts[ch.attr] = (counts[ch.attr] || 0) + 1;
      if (counts[ch.attr] === 2) ch.attr = ch.attr === 'gobo' ? 'gobo2' : ch.attr === 'goborot' ? 'gobo2rot' : 'colorwheel2';
    });
    return channels;
  }

  // ---------- QLC+ ----------
  const QLC_PRESET = {
    IntensityMasterDimmer: 'dimmer', IntensityDimmer: 'dimmer', IntensityValue: 'dimmer', IntensityLightness: 'dimmer',
    IntensityRed: 'red', IntensityGreen: 'green', IntensityBlue: 'blue', IntensityWhite: 'white', IntensityAmber: 'amber', IntensityUV: 'uv',
    IntensityLime: 'lime', IntensityCyan: 'cyan', IntensityMagenta: 'magenta', IntensityYellow: 'yellow', IntensityIndigo: 'indigo',
    IntensityHue: 'hue', IntensitySaturation: 'sat', PositionPan: 'pan', PositionTilt: 'tilt', PositionXAxis: 'pan', PositionYAxis: 'tilt',
    SpeedPanTiltSlowFast: 'ptspeed', SpeedPanTiltFastSlow: 'ptspeed', SpeedPanSlowFast: 'ptspeed', SpeedPanFastSlow: 'ptspeed', SpeedTiltSlowFast: 'ptspeed', SpeedTiltFastSlow: 'ptspeed',
    ColorWheel: 'colorwheel', ColorRGBMixer: 'colormacro', ColorCTOMixer: 'cto', ColorCTCMixer: 'cto', ColorCTBMixer: 'ctb',
    GoboWheel: 'gobo', GoboIndex: 'goborot', ShutterStrobeSlowFast: 'shutter', ShutterStrobeFastSlow: 'shutter',
    ShutterIrisMinToMax: 'iris', ShutterIrisMaxToMin: 'iris', BeamFocusNearFar: 'focus', BeamFocusFarNear: 'focus', BeamZoomSmallBig: 'zoom', BeamZoomBigSmall: 'zoom',
    PrismRotationSlowFast: 'prismrot', PrismRotationFastSlow: 'prismrot', NoFunction: 'other'
  };
  function qlcAttr(name, preset, group, colour) {
    const n = String(name || '').toLowerCase();
    if (preset) {
      const fine = /Fine$/.test(preset);
      const base = preset.replace(/Fine$/, '');
      if (QLC_PRESET[base]) return { attr: QLC_PRESET[base], fine };
      if (/^Speed/.test(base)) return { attr: 'speed', fine };
    }
    const g = String(group || '');
    if (g === 'Intensity') {
      const c = String(colour || '').toLowerCase();
      if (c && c !== 'generic' && ATTR_FEATURE[c]) return { attr: c };
      for (const k of ['red', 'green', 'blue', 'white', 'amber', 'uv', 'lime', 'cyan', 'magenta', 'yellow']) if (new RegExp(`\\b${k}\\b`).test(n)) return { attr: k };
      return { attr: 'dimmer' };
    }
    if (g === 'Pan') return { attr: 'pan' };
    if (g === 'Tilt') return { attr: 'tilt' };
    if (g === 'Colour') return { attr: /macro|mix/.test(n) ? 'colormacro' : /cto|temp/.test(n) ? 'cto' : 'colorwheel' };
    if (g === 'Gobo') return { attr: /rot|index|spin/.test(n) ? 'goborot' : 'gobo' };
    if (g === 'Shutter') return { attr: /iris/.test(n) ? 'iris' : 'shutter' };
    if (g === 'Prism') return { attr: /rot/.test(n) ? 'prismrot' : 'prism' };
    if (g === 'Beam') return { attr: /zoom/.test(n) ? 'zoom' : /focus/.test(n) ? 'focus' : /iris/.test(n) ? 'iris' : /frost/.test(n) ? 'frost' : 'other' };
    if (g === 'Speed') return { attr: /pan|tilt|move/.test(n) ? 'ptspeed' : 'speed' };
    if (g === 'Effect') return { attr: /gobo.*rot/.test(n) ? 'goborot' : /prism/.test(n) ? 'prismrot' : /frost/.test(n) ? 'frost' : 'effect' };
    if (g === 'Maintenance') return { attr: 'control' };
    if (/haze|fog|smoke/.test(n)) return { attr: 'fog' };
    if (/fan/.test(n)) return { attr: 'fan' };
    return { attr: 'other' };
  }
  function parseQxf(text, key) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Not a valid QLC+ fixture file');
    const kids = (el, tag) => [...el.children].filter((c) => c.localName === tag);
    const root = doc.documentElement;
    const txt = (tag) => { const e = kids(root, tag)[0]; return e ? e.textContent.trim() : ''; };
    const chDefs = {};
    for (const c of kids(root, 'Channel')) {
      const groupEl = kids(c, 'Group')[0];
      const colourEl = kids(c, 'Colour')[0];
      const name = c.getAttribute('Name');
      const preset = c.getAttribute('Preset') || '';
      const { attr, fine } = qlcAttr(name, preset, groupEl && groupEl.textContent.trim(), colourEl && colourEl.textContent.trim());
      const byteFine = groupEl && groupEl.getAttribute('Byte') === '1';
      const caps = kids(c, 'Capability').map((cap) => {
        const res = cap.getAttribute('Res1') || cap.getAttribute('Res') || cap.getAttribute('Color') || '';
        const cpreset = cap.getAttribute('Preset') || '';
        const label = cap.textContent.trim();
        const o = { min: +cap.getAttribute('Min'), max: +cap.getAttribute('Max'), label, kind: capKind(label, cpreset) };
        if (/^#[0-9a-f]{6}$/i.test(res)) o.color = res.toLowerCase();
        if (/Gobo/.test(cpreset) || /\.(svg|png)$/i.test(res)) o.kind = o.kind || 'slot';
        return o;
      });
      const def = c.getAttribute('Default');
      // zoom / focus / iris channels that run "big to small" are flagged so beam palettes work the right way round
      let inv = /BigSmall|FarNear|MaxToMin/.test(preset);
      if (!preset && ['zoom', 'iris', 'focus'].includes(attr) && caps.length) inv = /wide|big|large|open|max/i.test(caps[0].label) && !/narrow|small|close|min/i.test(caps[0].label);
      chDefs[name] = { name, attr, fine: !!(fine || byteFine), def: def !== null ? +def : undefined, caps, inv };
    }
    const phys = kids(root, 'Physical')[0];
    const focusOf = (p) => { const f = p && kids(p, 'Focus')[0]; return f ? { pan: +f.getAttribute('PanMax') || 0, tilt: +f.getAttribute('TiltMax') || 0 } : null; };
    const rootFocus = focusOf(phys);
    const modes = kids(root, 'Mode').map((m) => {
      const chans = kids(m, 'Channel').sort((a, b) => +a.getAttribute('Number') - +b.getAttribute('Number'))
        .map((c) => finishChannel(JSON.parse(JSON.stringify(chDefs[c.textContent.trim()] || { name: c.textContent.trim(), attr: 'other', caps: [] }))));
      const mf = focusOf(kids(m, 'Physical')[0]);
      return { name: m.getAttribute('Name'), channels: linkFine(chans), panRange: (mf && mf.pan) || undefined, tiltRange: (mf && mf.tilt) || undefined };
    });
    return finishProfile({ key, source: 'QLC+', manufacturer: txt('Manufacturer'), model: txt('Model'), type: txt('Type'),
      panRange: (rootFocus && rootFocus.pan) || 540, tiltRange: (rootFocus && rootFocus.tilt) || 270, modes });
  }

  // ---------- Open Fixture Library ----------
  const OFL_COLOUR = { Red: 'red', Green: 'green', Blue: 'blue', White: 'white', 'Cold White': 'white', 'Warm White': 'ww', Amber: 'amber', UV: 'uv', Lime: 'lime', Cyan: 'cyan', Magenta: 'magenta', Yellow: 'yellow', Indigo: 'indigo' };
  const OFL_PRIORITY = ['Intensity', 'ColorIntensity', 'Pan', 'Tilt', 'WheelSlot', 'ColorPreset', 'ShutterStrobe', 'Prism', 'PrismRotation', 'Zoom', 'Focus', 'Iris', 'Frost', 'ColorTemperature', 'PanTiltSpeed', 'WheelRotation', 'WheelSlotRotation', 'WheelShake'];
  const pctOrNum = (v) => (typeof v === 'number' ? v : /%$/.test(String(v)) ? (parseFloat(v) / 100) * 255 : parseFloat(v));
  function parseOfl(fx, key, manufacturerName) {
    const wheels = fx.wheels || {};
    const wheelKind = (wName) => {
      const w = wheels[wName]; if (!w) return /gobo/i.test(wName) ? 'gobo' : /prism/i.test(wName) ? 'prism' : 'colorwheel';
      const types = (w.slots || []).map((s) => s.type);
      return types.includes('Gobo') ? 'gobo' : types.includes('Prism') ? 'prism' : 'colorwheel';
    };
    function defFor(name, def) {
      const caps = def.capabilities || (def.capability ? [def.capability] : []);
      const types = caps.map((c) => c.type);
      const main = OFL_PRIORITY.find((t) => types.includes(t)) || types.find((t) => t !== 'NoFunction') || 'NoFunction';
      const mainCap = caps.find((c) => c.type === main) || {};
      let attr = 'other';
      const n = name.toLowerCase();
      switch (main) {
        case 'Intensity': attr = 'dimmer'; break;
        case 'ColorIntensity': attr = OFL_COLOUR[mainCap.color] || 'other'; break;
        case 'Pan': attr = 'pan'; break;
        case 'Tilt': attr = 'tilt'; break;
        case 'PanTiltSpeed': attr = 'ptspeed'; break;
        case 'WheelSlot': case 'WheelShake': { const k = wheelKind(mainCap.wheel || name); attr = k; break; }
        case 'WheelRotation': case 'WheelSlotRotation': attr = wheelKind(mainCap.wheel || name) === 'gobo' ? 'goborot' : 'other'; break;
        case 'ColorPreset': attr = 'colormacro'; break;
        case 'ShutterStrobe': case 'StrobeSpeed': case 'StrobeDuration': attr = 'shutter'; break;
        case 'Prism': attr = 'prism'; break;
        case 'PrismRotation': attr = 'prismrot'; break;
        case 'Zoom': case 'BeamAngle': attr = 'zoom'; break;
        case 'Focus': attr = 'focus'; break;
        case 'Iris': case 'IrisEffect': attr = 'iris'; break;
        case 'Frost': case 'FrostEffect': attr = 'frost'; break;
        case 'ColorTemperature': attr = 'cto'; break;
        case 'Effect': case 'EffectSpeed': case 'EffectParameter': case 'EffectDuration': attr = 'effect'; break;
        case 'Speed': case 'Time': case 'SoundSensitivity': attr = 'speed'; break;
        case 'Maintenance': attr = 'control'; break;
        case 'Fog': case 'FogOutput': case 'FogType': attr = 'fog'; break;
        default: attr = /fan/.test(n) ? 'fan' : 'other';
      }
      const out = [];
      for (const c of caps) {
        const r = c.dmxRange || [0, 255];
        const label = c.comment || c.effectName || (c.type === 'WheelSlot' ? slotName(c) : c.shutterEffect) || c.type;
        const o = { min: r[0], max: r[1], label: String(label), kind: c.shutterEffect === 'Open' ? 'open' : c.shutterEffect === 'Closed' ? 'closed' : c.type === 'ShutterStrobe' ? 'strobe' : c.type === 'WheelSlot' ? 'slot' : '' };
        const col = c.colors || c.colorsStart || (c.type === 'WheelSlot' ? slotColours(c) : null);
        if (col && col[0]) o.color = String(col[0]).toLowerCase();
        out.push(o);
      }
      function slotObj(c) { const w = wheels[c.wheel || name]; return w && w.slots ? w.slots[Math.floor(c.slotNumber) - 1] : null; }
      function slotName(c) { const s = slotObj(c); return s ? s.name || s.type : `Slot ${c.slotNumber}`; }
      function slotColours(c) { const s = slotObj(c); return s ? (s.colors || (s.type === 'Open' ? ['#ffffff'] : null)) : null; }
      let pan;
      if ((main === 'Pan' || main === 'Tilt') && mainCap.angleEnd) pan = Math.abs(parseFloat(mainCap.angleEnd) - parseFloat(mainCap.angleStart || 0));
      let inv = false;
      if (main === 'Zoom' || main === 'BeamAngle') {
        const a = String(mainCap.angleStart || mainCap.beamAngleStart || ''), b = String(mainCap.angleEnd || mainCap.beamAngleEnd || '');
        inv = /wide/.test(a) || (/narrow/.test(b)) || (parseFloat(a) > parseFloat(b));
      }
      if (main === 'Iris' || main === 'IrisEffect') inv = /open/.test(String(mainCap.openPercentStart || '')) || parseFloat(mainCap.openPercentStart) > parseFloat(mainCap.openPercentEnd);
      return { name, attr, def: def.defaultValue !== undefined ? Math.round(pctOrNum(def.defaultValue)) : undefined, caps: out, range: pan, inv };
    }
    const avail = fx.availableChannels || {};
    const lookup = {};
    for (const [name, def] of Object.entries(avail)) {
      lookup[name] = defFor(name, def);
      (def.fineChannelAliases || []).forEach((alias, i) => { lookup[alias] = { ...lookup[name], name: alias, fine: true, caps: [], fineByte: i + 1 }; });
      for (const [alias, sw] of Object.entries(def.switchChannels || {})) {
        const first = Object.values(sw)[0];
        if (first && !lookup[alias]) lookup[alias] = { __switch: first };
      }
    }
    const tpls = fx.templateChannels || {};
    const pixelKeys = (repeatFor) => {
      if (Array.isArray(repeatFor)) return repeatFor;
      const mx = fx.matrix || {};
      if (repeatFor === 'eachPixelGroup') return Object.keys(mx.pixelGroups || {});
      if (mx.pixelKeys) return mx.pixelKeys.flat(2).filter((k) => k !== null);
      const [x = 1, y = 1, z = 1] = mx.pixelCount || [1, 1, 1];
      return Array.from({ length: x * y * z }, (_, i) => String(i + 1));
    };
    const resolve = (name) => {
      let d = lookup[name];
      if (d && d.__switch) d = lookup[d.__switch];
      return d ? JSON.parse(JSON.stringify(d)) : { name: String(name), attr: 'other', caps: [] };
    };
    let panRange = 540, tiltRange = 270;
    for (const d of Object.values(lookup)) { if (d.attr === 'pan' && d.range) panRange = d.range; if (d.attr === 'tilt' && d.range) tiltRange = d.range; }
    const modes = (fx.modes || []).map((md) => {
      const chans = [];
      for (const entry of md.channels) {
        if (entry === null) { chans.push({ name: '(unused)', attr: 'other', caps: [] }); continue; }
        if (typeof entry === 'object' && entry.insert === 'matrixChannels') {
          const keys = pixelKeys(entry.repeatFor);
          const order = entry.channelOrder === 'perChannel' ? 'perChannel' : 'perPixel';
          const one = (tplName, k) => {
            if (tplName === null || tplName === undefined) return { name: '(unused)', attr: 'other', caps: [] };
            const def = tpls[tplName];
            const d = def ? defFor(tplName.replace(/\$pixelKey/g, k), def) : { name: tplName.replace(/\$pixelKey/g, k), attr: 'other', caps: [] };
            const fineAlias = def && def.fineChannelAliases && def.fineChannelAliases.length;
            return { ...d, fine: false, _hasFine: fineAlias };
          };
          if (order === 'perPixel') { for (const k of keys) for (const t of entry.templateChannels) chans.push(one(t, k)); }
          else { for (const t of entry.templateChannels) for (const k of keys) chans.push(one(t, k)); }
          continue;
        }
        const d = resolve(entry);
        if (d.fineByte && d.fineByte > 1) { d.attr = 'other'; d.fine = false; }
        chans.push(d);
      }
      return { name: md.name, channels: linkFine(chans.map((c) => finishChannel({ name: c.name, attr: c.attr, fine: !!c.fine, def: c.def, caps: c.caps || [], ...(c.inv ? { inv: true } : {}) }))) };
    });
    return finishProfile({ key, source: 'OFL', manufacturer: manufacturerName || '', model: fx.name, type: (fx.categories || [])[0] || '', panRange, tiltRange, modes });
  }

  // ---------- GDTF ----------
  const GDTF_ATTR = {
    Dimmer: 'dimmer', Pan: 'pan', Tilt: 'tilt', ColorAdd_R: 'red', ColorAdd_G: 'green', ColorAdd_B: 'blue', ColorAdd_W: 'white', ColorAdd_WW: 'ww', ColorAdd_CW: 'white',
    ColorAdd_A: 'amber', ColorAdd_UV: 'uv', ColorAdd_L: 'lime', ColorAdd_C: 'cyan', ColorAdd_M: 'magenta', ColorAdd_Y: 'yellow', ColorAdd_I: 'indigo',
    ColorSub_C: 'cyan', ColorSub_M: 'magenta', ColorSub_Y: 'yellow', ColorRGB_Red: 'red', ColorRGB_Green: 'green', ColorRGB_Blue: 'blue',
    Color1: 'colorwheel', Color2: 'colorwheel2', ColorMacro1: 'colormacro', CTO: 'cto', CTC: 'cto', CTB: 'ctb', HSB_Hue: 'hue', HSB_Saturation: 'sat',
    Gobo1: 'gobo', Gobo2: 'gobo2', Gobo1Pos: 'goborot', Gobo1PosRotate: 'goborot', Gobo2Pos: 'gobo2rot', Gobo2PosRotate: 'gobo2rot',
    Prism1: 'prism', Prism1PosRotate: 'prismrot', Prism1Pos: 'prismrot', Focus1: 'focus', Zoom: 'zoom', Iris: 'iris', Frost1: 'frost',
    Shutter1: 'shutter', Shutter1Strobe: 'shutter', StrobeFrequency: 'shutter', PanTiltSpeed: 'ptspeed', PanTiltTime: 'ptspeed', Control1: 'control',
    Fog: 'fog', Haze: 'fog', FogOutput: 'fog', Fan: 'fan'
  };
  function parseGdtf(xmlText, key) {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Not a valid GDTF description');
    const ft = doc.getElementsByTagName('FixtureType')[0];
    if (!ft) throw new Error('No FixtureType in GDTF file');
    const wheels = {};
    for (const w of doc.getElementsByTagName('Wheel')) {
      wheels[w.getAttribute('Name')] = [...w.getElementsByTagName('Slot')].map((s) => {
        const c = (s.getAttribute('Color') || '').split(',').map(Number);
        return { name: s.getAttribute('Name') || '', color: c.length === 3 && c.every(Number.isFinite) ? rgbToHex(xyYToRgb(c[0], c[1], c[2])) : null };
      });
    }
    const dmxVal = (s, bytes) => {
      const [v, b] = String(s || '0/1').split('/').map(Number);
      return Math.round(v / Math.pow(256, (b || 1) - 1));
    };
    const modes = [...doc.getElementsByTagName('DMXMode')].map((m) => {
      const chans = [];
      for (const dc of m.getElementsByTagName('DMXChannel')) {
        const off = (dc.getAttribute('Offset') || '').split(',').map(Number).filter(Number.isFinite);
        if (!off.length) continue;
        const lc = dc.getElementsByTagName('LogicalChannel')[0];
        const gAttr = lc ? lc.getAttribute('Attribute') : '';
        let attr = GDTF_ATTR[gAttr] || (/^Gobo\dWheelSpin|Gobo\dPosRotate/.test(gAttr) ? 'goborot' : /^Effects/.test(gAttr) ? 'effect' : /^Shutter/.test(gAttr) ? 'shutter' : /^Color\d$/.test(gAttr) ? 'colorwheel' : 'other');
        const caps = [];
        const fns = lc ? [...lc.getElementsByTagName('ChannelFunction')] : [];
        let def;
        fns.forEach((fn, i) => {
          if (i === 0 && fn.getAttribute('Default')) def = dmxVal(fn.getAttribute('Default'));
          const from = dmxVal(fn.getAttribute('DMXFrom'));
          const next = fns[i + 1] ? dmxVal(fns[i + 1].getAttribute('DMXFrom')) - 1 : 255;
          const sets = [...fn.getElementsByTagName('ChannelSet')];
          const wheel = wheels[fn.getAttribute('Wheel')] || null;
          if (sets.length) {
            sets.forEach((cs, k) => {
              const a = dmxVal(cs.getAttribute('DMXFrom'));
              const b = sets[k + 1] ? dmxVal(sets[k + 1].getAttribute('DMXFrom')) - 1 : next;
              const name = cs.getAttribute('Name') || fn.getAttribute('Name') || '';
              const o = { min: a, max: Math.max(a, b), label: name, kind: capKind(name, fn.getAttribute('Attribute')) };
              const si = +cs.getAttribute('WheelSlotIndex');
              if (wheel && si && wheel[si - 1]) { o.kind = o.kind || 'slot'; if (wheel[si - 1].color) o.color = wheel[si - 1].color; if (!name) o.label = wheel[si - 1].name; }
              caps.push(o);
            });
          } else caps.push({ min: from, max: Math.max(from, next), label: fn.getAttribute('Name') || fn.getAttribute('Attribute') || '', kind: capKind(fn.getAttribute('Name'), fn.getAttribute('Attribute')) });
        });
        const dflt = dc.getAttribute('Default');
        if (dflt) def = dmxVal(dflt);
        const name = gAttr || dc.getAttribute('Geometry') || 'Channel';
        off.forEach((o, i) => { chans[o - 1] = { name: i ? name + ' fine' : name, attr, fine: i === 1, def: i ? 0 : def, caps: i ? [] : caps }; });
      }
      for (let i = 0; i < chans.length; i++) if (!chans[i]) chans[i] = { name: '(unused)', attr: 'other', caps: [] };
      return { name: m.getAttribute('Name'), channels: linkFine(chans.map(finishChannel)) };
    });
    return finishProfile({ key, source: 'GDTF', manufacturer: ft.getAttribute('Manufacturer') || '', model: ft.getAttribute('LongName') || ft.getAttribute('Name') || '', type: '', panRange: 540, tiltRange: 270, modes });
  }

  function finishProfile(p) {
    p.modes = (p.modes || []).filter((m) => m.channels && m.channels.length);
    for (const m of p.modes) m.footprint = m.channels.length;
    if (!p.type) {
      const attrs = new Set(p.modes.flatMap((m) => m.channels.map((c) => c.attr)));
      p.type = attrs.has('pan') ? 'Moving Head' : (attrs.has('red') || attrs.has('cyan')) ? 'Color Changer' : attrs.has('fog') ? 'Hazer' : 'Dimmer';
    }
    return p;
  }

  // Built-in generic profiles, always available.
  function chan(name, attr, extra = {}) { return finishChannel({ name, attr, caps: [], ...extra }); }
  const GENERIC = [
    { key: 'gen:dimmer', source: 'Generic', manufacturer: 'Generic', model: 'Dimmer', type: 'Dimmer', modes: [{ name: '1 channel', channels: [chan('Intensity', 'dimmer')] }] },
    { key: 'gen:rgb', source: 'Generic', manufacturer: 'Generic', model: 'RGB', type: 'Color Changer', modes: [{ name: '3 channel', channels: [chan('Red', 'red'), chan('Green', 'green'), chan('Blue', 'blue')] }] },
    { key: 'gen:drgb', source: 'Generic', manufacturer: 'Generic', model: 'Dimmer + RGB', type: 'Color Changer', modes: [{ name: '4 channel', channels: [chan('Intensity', 'dimmer'), chan('Red', 'red'), chan('Green', 'green'), chan('Blue', 'blue')] }] },
    { key: 'gen:rgbw', source: 'Generic', manufacturer: 'Generic', model: 'RGBW', type: 'Color Changer', modes: [{ name: '4 channel', channels: [chan('Red', 'red'), chan('Green', 'green'), chan('Blue', 'blue'), chan('White', 'white')] }] },
    { key: 'gen:drgbw', source: 'Generic', manufacturer: 'Generic', model: 'Dimmer + RGBW', type: 'Color Changer', modes: [{ name: '5 channel', channels: [chan('Intensity', 'dimmer'), chan('Red', 'red'), chan('Green', 'green'), chan('Blue', 'blue'), chan('White', 'white')] }] },
    { key: 'gen:rgba', source: 'Generic', manufacturer: 'Generic', model: 'RGBA', type: 'Color Changer', modes: [{ name: '4 channel', channels: [chan('Red', 'red'), chan('Green', 'green'), chan('Blue', 'blue'), chan('Amber', 'amber')] }] },
    { key: 'gen:rgbwauv', source: 'Generic', manufacturer: 'Generic', model: 'Dimmer + RGBWA+UV', type: 'Color Changer', modes: [{ name: '7 channel', channels: [chan('Intensity', 'dimmer'), chan('Red', 'red'), chan('Green', 'green'), chan('Blue', 'blue'), chan('White', 'white'), chan('Amber', 'amber'), chan('UV', 'uv')] }] },
    { key: 'gen:hazer', source: 'Generic', manufacturer: 'Generic', model: 'Hazer (output + fan)', type: 'Hazer', modes: [{ name: '2 channel', channels: [chan('Haze output', 'fog'), chan('Fan', 'fan')] }] }
  ].map((p) => finishProfile({ panRange: 540, tiltRange: 270, ...p }));

  // ---------- compile a patched fixture for fast output ----------
  // Returns { fix, profile, mode, params: {attr: [{c, f}]}, chans: [...], def: {attr: 0..1}, virtualDimmer }
  function compile(fix, profile) {
    const mode = profile && (profile.modes.find((m) => m.name === fix.mode) || profile.modes[0]);
    const out = { fix, profile, mode, params: {}, caps: {}, def: {}, inv: {}, chans: [], virtualDimmer: false, uni: Number(fix.universe) || 1 };
    if (!mode) return out;
    const base = (Number(fix.address) || 1) - 1;
    mode.channels.forEach((ch, i) => {
      out.chans.push({ ...ch, abs: base + i });
      if (ch.fine) return;
      const fineIdx = mode.channels.findIndex((o) => o.fine && o.coarse === i);
      (out.params[ch.attr] = out.params[ch.attr] || []).push({ c: base + i, f: fineIdx >= 0 ? base + fineIdx : -1, ch: i });
      if (!out.caps[ch.attr]) { out.caps[ch.attr] = ch.caps || []; if (ch.inv) out.inv[ch.attr] = true; }
      if (out.def[ch.attr] === undefined) out.def[ch.attr] = (ch.attr === 'shutter' && inStrobe(ch.caps, ch.def) ? shutterRest(ch.caps) : (ch.def || 0)) / 255;
    });
    if (!out.params.dimmer && (out.params.red || out.params.white || out.params.cyan || out.params.amber || out.params.uv)) {
      out.virtualDimmer = true; // intensity scales the colour channels
      out.def.dimmer = 0;
    }
    if (out.params.dimmer === undefined && !out.virtualDimmer) out.def.dimmer = 0;
    return out;
  }
  function attrsOf(info) {
    const a = Object.keys(info.params);
    if (info.virtualDimmer && !a.includes('dimmer')) a.unshift('dimmer');
    return a;
  }
  function hasAttr(info, attr) { return attr === 'dimmer' ? !!(info.params.dimmer || info.virtualDimmer) : !!info.params[attr]; }

  // Colour picker → attribute values for one fixture.
  function colourToAttrs(info, rgb) {
    const out = {};
    const p = info.params;
    if (p.red && p.green && p.blue) {
      let { r, g, b } = rgb;
      if (p.white) { const w = Math.min(r, g, b); out.white = w; r -= w; g -= w; b -= w; }
      out.red = r; out.green = g; out.blue = b;
      for (const k of ['amber', 'uv', 'lime', 'ww', 'cyan', 'magenta', 'yellow', 'indigo']) if (p[k]) out[k] = 0;
      if (p.colorwheel) out.colorwheel = openSlot(info, 'colorwheel');
    } else if (p.cyan && p.magenta && p.yellow) {
      out.cyan = 1 - rgb.r; out.magenta = 1 - rgb.g; out.yellow = 1 - rgb.b;
      if (p.colorwheel) out.colorwheel = openSlot(info, 'colorwheel');
    } else if (p.hue && p.sat) {
      const h = rgbToHsv(rgb); out.hue = h.h; out.sat = h.s;
    } else if (p.colorwheel || p.colormacro) {
      const attr = p.colorwheel ? 'colorwheel' : 'colormacro';
      const slot = nearestSlot(info, attr, rgb);
      if (slot !== null) out[attr] = slot;
    } else if (p.white && !p.red) {
      out.white = 1;
    }
    return out;
  }
  function slotValue(cap) { return ((cap.min + cap.max) / 2) / 255; }
  function openSlot(info, attr) {
    const caps = info.caps[attr] || [];
    const open = caps.find((c) => c.kind === 'open' || /^open|white$/i.test(c.label || ''));
    return open ? slotValue(open) : 0;
  }
  function nearestSlot(info, attr, rgb) {
    let best = null, bd = Infinity;
    for (const c of info.caps[attr] || []) {
      const col = c.color ? hexToRgb(c.color) : (c.kind === 'open' || /^open$/i.test(c.label || '') ? { r: 1, g: 1, b: 1 } : null);
      if (!col || /\//.test(c.label || '') || /cycl|rainbow|scroll|random|rotat/i.test(c.label || '')) continue;
      const d = colourDist(col, rgb);
      if (d < bd) { bd = d; best = c; }
    }
    return best ? slotValue(best) : null;
  }
  // Approximate light colour from attribute values (for the stage plot and palette swatches).
  function previewColour(info, v) {
    let r = 0, g = 0, b = 0, any = false;
    const add = (k, rr, gg, bb) => { if (v[k] !== undefined && info.params[k]) { r += v[k] * rr; g += v[k] * gg; b += v[k] * bb; any = true; } };
    add('red', 1, 0, 0); add('green', 0, 1, 0); add('blue', 0, 0, 1); add('white', 1, 1, 1); add('ww', 1, 0.85, 0.6); add('amber', 1, 0.6, 0);
    add('uv', 0.35, 0, 0.7); add('lime', 0.6, 1, 0); add('indigo', 0.3, 0, 0.5);
    if (!any && info.params.cyan) { r = 1 - (v.cyan || 0); g = 1 - (v.magenta || 0); b = 1 - (v.yellow || 0); any = true; }
    if (!any && info.params.hue) { const c = hsvToRgb(v.hue || 0, v.sat || 0, 1); r = c.r; g = c.g; b = c.b; any = true; }
    const wheelAttr = info.params.colorwheel ? 'colorwheel' : info.params.colormacro && !any ? 'colormacro' : null;
    if (wheelAttr) {
      const dmx = Math.round((v[wheelAttr] || 0) * 255);
      const cap = (info.caps[wheelAttr] || []).find((c) => dmx >= c.min && dmx <= c.max);
      const col = cap && cap.color ? hexToRgb(cap.color) : null;
      if (col) { if (any) { r *= col.r; g *= col.g; b *= col.b; } else { r = col.r; g = col.g; b = col.b; any = true; } }
    }
    if (!any) { r = g = b = 1; }
    if (info.params.cto && v.cto) { g *= 1 - 0.25 * v.cto; b *= 1 - 0.6 * v.cto; }
    const m = Math.max(r, g, b, 1e-6);
    return m > 1 ? { r: r / m, g: g / m, b: b / m } : { r, g, b };
  }
  function capAt(info, attr, value) {
    const dmx = Math.round(clamp01(value) * 255);
    return (info.caps[attr] || []).find((c) => dmx >= c.min && dmx <= c.max) || null;
  }

  window.Fixtures = { FEATURES, ATTR_FEATURE, ATTR_LABEL, ALL_ATTRS, SNAP, GENERIC, COLOUR_NAMES, parseQxf, parseOfl, parseGdtf, compile, attrsOf, hasAttr,
    colourToAttrs, previewColour, nearestSlot, slotValue, capAt, hexToRgb, rgbToHex, rgbToHsv, hsvToRgb, clamp01, finishProfile, finishChannel, linkFine };
})();

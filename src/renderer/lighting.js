'use strict';
/* ShowCue lighting engine.
   Layers, lowest to highest: fixture defaults → tracked cue state (with fades) → cue FX → programmer → programmer FX
   → grand master / blackout. Builds DMX frames at 40 Hz and hands them to the main process for Art-Net/sACN. */
(function () {
  const F = window.Fixtures;
  const KIND_FEATURE = { intensity: 'intensity', colour: 'colour', position: 'position', beam: 'beam' };
  const FEATURE_ATTRS = F.FEATURES;
  const nid = (p) => p + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
  const now = () => performance.now();
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function defaultFx() {
    const fx = (name, kind, o) => ({ id: nid('fx'), name, kind, rate: 60, size: 1, spread: 0, dir: 1, duty: 0.5, wings: 1, wave: 'sine', path: 'circle', colours: [], colourMode: 'step', attr: 'zoom', ...o });
    return [
      fx('Pulse', 'intensity', { wave: 'sine', rate: 60, size: 0.8 }),
      fx('Wave', 'intensity', { wave: 'sine', rate: 30, spread: 360 }),
      fx('Chase', 'intensity', { wave: 'chase', rate: 120, spread: 360 }),
      fx('Sparkle', 'intensity', { wave: 'random', rate: 300, spread: 360 }),
      fx('Flash on the beat', 'intensity', { wave: 'pulse', rate: 120 }),
      fx('Circle', 'position', { path: 'circle', rate: 20, size: 0.15 }),
      fx('Oval', 'position', { path: 'oval', rate: 18, size: 0.2 }),
      fx('Figure 8', 'position', { path: 'eight', rate: 15, size: 0.2 }),
      fx('Square', 'position', { path: 'square', rate: 10, size: 0.15 }),
      fx('Triangle', 'position', { path: 'triangle', rate: 12, size: 0.15 }),
      fx('Diagonal sweep', 'position', { path: 'diagonal', rate: 12, size: 0.2 }),
      fx('Pan sweep', 'position', { path: 'pan', rate: 15, size: 0.25 }),
      fx('Tilt sweep', 'position', { path: 'tilt', rate: 12, size: 0.2 }),
      fx('Ballyhoo', 'position', { path: 'eight', rate: 25, size: 0.3, spread: 180 }),
      fx('Fan sweep', 'position', { path: 'pan', rate: 12, size: 0.3, spread: 180, wings: 2 }),
      fx('Circle – fanned', 'position', { path: 'circle', rate: 20, size: 0.15, spread: 360 }),
      fx('Flicker', 'intensity', { wave: 'square', rate: 600, duty: 0.3 }),
      fx('Rainbow', 'colour', { colours: ['#ff0000', '#ffaa00', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff'], colourMode: 'fade', rate: 10, spread: 360 }),
      fx('Two-colour chase', 'colour', { colours: ['#ff0000', '#0000ff'], colourMode: 'step', rate: 60, spread: 360 }),
      fx('Zoom breathe', 'beam', { attr: 'zoom', wave: 'sine', rate: 15, size: 0.6 })
    ];
  }
  function ensureLighting(show) {
    const l = show.lighting = show.lighting || {};
    l.fixtures = l.fixtures || [];
    l.groups = l.groups || [];
    l.palettes = l.palettes || [];
    l.fx = l.fx || defaultFx();
    l.looks = l.looks || []; // stored looks to reuse: { id, number, name, light }
    l.profiles = l.profiles || {};
    l.outputs = l.outputs || [{ id: nid('o'), universe: 1, protocol: 'artnet', dest: 'broadcast', ip: '', artnet: 0, sacnUniverse: 1, priority: 100, enabled: true }];
    l.plot = l.plot || { w: 1000, h: 600 };
    return l;
  }
  function emptyLight() { return { groups: {}, fixtures: {}, fx: [], block: false, clearFx: false, fade: 2, fades: { intensity: '', colour: '', position: '', beam: '' } }; }

  // ---------- waveform maths ----------
  function hash(a, b) { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
  function wave(shape, p, duty, n, cycle, i) {
    switch (shape) {
      case 'square': return p < duty ? 1 : 0;
      case 'saw': return p;
      case 'ramp': return 1 - p;
      case 'triangle': return 1 - Math.abs(2 * p - 1);
      case 'pulse': return Math.exp(-7 * p);
      case 'chase': return p < 1 / Math.max(1, n) ? 1 : 0;
      case 'random': return hash(cycle, i) > 0.5 ? 1 : 0;
      default: return 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
    }
  }

  // Where a fixture sits in an effect, MA / Onyx style. Fixtures are taken in selection order:
  //   wings  – the line is split into mirrored halves (2 = both ends move out from the middle)
  //   blocks – this many neighbouring fixtures move together as one step
  //   groups – the pattern repeats every this-many steps ("fan over 4": 8 fixtures = 2 × 4)
  //   dir    – reverses the order
  // Returns the step index and the number of steps; spread 360° spaces the steps evenly over one cycle.
  function fanStep(i, n, d) {
    let per = n;
    const wings = Math.max(1, d.wings | 0);
    if (wings > 1) { per = Math.ceil(n / wings); const w = Math.floor(i / per); i = i % per; if (w % 2) i = per - 1 - i; }
    const blocks = Math.max(1, d.blocks | 0);
    let steps = Math.ceil(per / blocks); i = Math.floor(i / blocks);
    const groups = Math.max(0, d.groups | 0);
    if (groups > 0 && groups < steps) { i = i % groups; steps = groups; }
    return { idx: (d.dir || 1) < 0 ? steps - 1 - i : i, nEff: steps };
  }
  // Position limits for a fixture, in degrees either side of centre: { pan: [from, to], tilt: [from, to] }
  function limitRange(inf, axis) {
    const lim = inf.fix.limits && inf.fix.limits[axis];
    if (!lim || !inf.params[axis]) return null;
    const range = (inf.profile && inf.profile[axis + 'Range']) || (axis === 'pan' ? 540 : 270);
    const a = Number(lim[0]), b = Number(lim[1]);
    if (!Number.isFinite(a) && !Number.isFinite(b)) return null;
    const lo = Number.isFinite(a) ? 0.5 + a / range : 0, hi = Number.isFinite(b) ? 0.5 + b / range : 1;
    return [Math.max(0, Math.min(lo, hi)), Math.min(1, Math.max(lo, hi))];
  }
  function limitPos(inf, v) {
    for (const axis of ['pan', 'tilt']) {
      const r = limitRange(inf, axis); if (!r) continue;
      v[axis] = Math.min(r[1], Math.max(r[0], v[axis] ?? inf.def[axis] ?? 0.5));
    }
  }
  // Can this fixture take part in this kind of effect? (A circle only counts the movers in a mixed selection.)
  function fxCan(inf, def) {
    if (!inf || !def) return false;
    if (def.kind === 'position') return !!(inf.params.pan || inf.params.tilt);
    if (def.kind === 'colour') return Object.keys(F.colourToAttrs(inf, { r: 1, g: 0, b: 0 }) || {}).length > 0;
    if (def.kind === 'beam') return !!inf.params[def.attr || 'zoom'];
    return F.hasAttr(inf, 'dimmer');
  }

  class Lighting {
    constructor(host) {
      this.host = host; // { getShow, log, changed }
      this.info = new Map();
      this.order = [];
      this.stage = new Map();   // fid -> Map(attr -> {from,to,t0,dur})
      this.stageFx = new Map(); // `${fid}|${kind}` -> fx instance
      this.stageRefs = new Map(); // `${fid}|${kind}` -> palette id currently on stage (for live palette edits)
      this.prog = new Map();    // fid -> spec {attr: number|{p}, '@kind': {p}}
      this.progFx = new Map();
      this.progHex = new Map(); // fid -> last picked colour (for palette swatches)
      this.selection = [];
      this.gm = 1; this.blackout = false; this.blind = false;
      // Park: fixtures held at a set intensity on the rig, whatever cues, FX and the programmer say.
      // Only the output is changed: cues, recording and Grab from stage never see it. Not saved.
      this.park = new Map(); // fid -> intensity 0..1
      this.out = new Map();     // universe -> Uint8Array
      this.sent = new Map();
      this.last = new Map();    // fid -> computed values (for the stage plot)
      this.lastSendAll = 0;
      this.listeners = new Set();
      setInterval(() => this.frame(), 25);
    }
    get L() { return ensureLighting(this.host.getShow()); }
    onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    emit(what) { for (const fn of this.listeners) { try { fn(what); } catch (e) { console.error(e); } } }

    // ---------- patch ----------
    rebuild() {
      const L = this.L;
      this.info.clear();
      for (const fix of L.fixtures) this.info.set(fix.id, F.compile(fix, L.profiles[fix.profile] || F.GENERIC.find((g) => g.key === fix.profile)));
      this.order = L.fixtures.map((f) => f.id);
      for (const fid of [...this.stage.keys()]) if (!this.info.has(fid)) this.stage.delete(fid);
      for (const fid of [...this.prog.keys()]) if (!this.info.has(fid)) this.prog.delete(fid);
      for (const fid of [...this.park.keys()]) if (!this.info.has(fid)) this.park.delete(fid);
      this.selection = this.selection.filter((f) => this.info.has(f));
      // universes no longer used go dark
      const used = new Set(this.universes());
      for (const u of this.out.keys()) if (!used.has(u)) { window.api.dmxFrame(u, new Uint8Array(512)); this.out.delete(u); }
      this.pushOutputs();
      this.emit('patch');
    }
    pushOutputs() { const L = this.L; window.api.dmxOutputs(L.outputs, null); this.sent.clear(); }
    fixture(fid) { return this.L.fixtures.find((f) => f.id === fid); }
    group(gid) { return this.L.groups.find((g) => g.id === gid); }
    palette(pid) { return this.L.palettes.find((p) => p.id === pid); }
    fxDef(ref) {
      if (!ref) return null;
      const t = ref.fx ? this.L.fx.find((x) => x.id === ref.fx) : null;
      return { ...(ref.def || {}), ...(t || {}), ...(ref.over || {}) };
    }
    conflicts() {
      const used = new Map(), bad = new Set();
      for (const [fid, inf] of this.info) {
        for (const ch of inf.chans) {
          const k = inf.uni + ':' + ch.abs;
          if (ch.abs > 511) bad.add(fid);
          if (used.has(k) && used.get(k) !== fid) { bad.add(fid); bad.add(used.get(k)); } else used.set(k, fid);
        }
      }
      return bad;
    }
    nextFreeAddress(universe, footprint, after = 0) {
      const taken = new Uint8Array(513);
      for (const inf of this.info.values()) if (inf.uni === universe) for (const ch of inf.chans) if (ch.abs < 512) taken[ch.abs + 1] = 1;
      for (let a = Math.max(1, after); a + footprint - 1 <= 512; a++) {
        let ok = true;
        for (let k = 0; k < footprint; k++) if (taken[a + k]) { ok = false; a += k; break; }
        if (ok) return a;
      }
      return null;
    }

    // ---------- value resolution ----------
    paletteValuesFor(pal, fid) {
      const inf = this.info.get(fid); if (!pal || !inf) return {};
      let v = null;
      if (pal.byFixture && pal.byFixture[fid]) v = pal.byFixture[fid];
      else if (pal.byType && pal.byType[this.typeKey(inf)]) v = pal.byType[this.typeKey(inf)];
      else if (pal.kind === 'colour' && pal.hex) v = F.colourToAttrs(inf, F.hexToRgb(pal.hex) || { r: 1, g: 1, b: 1 });
      else if (pal.generic) v = Object.fromEntries(Object.entries(pal.generic).map(([a, x]) => [a, typeof x === 'number' && inf.inv && inf.inv[a] ? 1 - x : x]));
      if (!v) return {};
      const out = {};
      for (const [a, x] of Object.entries(v)) if (F.hasAttr(inf, a) && typeof x === 'number') out[a] = x;
      return out;
    }
    typeKey(inf) { return (inf.fix.profile || '') + '|' + (inf.mode ? inf.mode.name : ''); }
    resolveSpec(fid, spec) {
      const out = {};
      if (!spec) return out;
      for (const [k, v] of Object.entries(spec)) if (k[0] === '@' && v && v.p) Object.assign(out, this.paletteValuesFor(this.palette(v.p), fid));
      for (const [k, v] of Object.entries(spec)) {
        if (k[0] === '@') continue;
        if (typeof v === 'number') out[k] = v;
        else if (v && v.p) { const pv = this.paletteValuesFor(this.palette(v.p), fid); if (pv[k] !== undefined) out[k] = pv[k]; }
      }
      return out;
    }
    expandLight(light) {
      const per = new Map();
      const add = (fid, spec) => { if (!this.info.has(fid)) return; per.set(fid, { ...(per.get(fid) || {}), ...clone(spec) }); };
      for (const g of this.L.groups) if (light.groups && light.groups[g.id]) for (const fid of g.fixtures) add(fid, light.groups[g.id]);
      for (const [fid, spec] of Object.entries(light.fixtures || {})) add(fid, spec);
      return per;
    }

    // ---------- playback ----------
    current(fid, attr) {
      const st = this.stage.get(fid), e = st && st.get(attr);
      const inf = this.info.get(fid);
      if (!e) return inf && inf.def[attr] !== undefined ? inf.def[attr] : 0;
      if (!e.dur) return e.to;
      const k = Math.min(1, (now() - e.t0) / (e.dur * 1000));
      return e.from + (e.to - e.from) * k;
    }
    setStage(fid, attr, to, dur) {
      let st = this.stage.get(fid);
      if (!st) { st = new Map(); this.stage.set(fid, st); }
      const snap = F.SNAP.has(attr);
      st.set(attr, { from: this.current(fid, attr), to: F.clamp01(to), t0: now(), dur: snap ? 0 : Math.max(0, dur || 0) });
    }
    fireCue(light, opts = {}) {
      if (!light) return 0;
      const base = Number(light.fade) || 0;
      const ft = (feat) => { if (opts.snap) return 0; if (Number.isFinite(opts.fade)) return Math.max(0, opts.fade); const v = light.fades && light.fades[feat]; return v === '' || v === undefined || v === null || !Number.isFinite(Number(v)) ? base : Number(v); };
      const per = this.expandLight(light);
      let maxT = 0;
      const touched = new Map();
      for (const [fid, spec] of per) {
        for (const [k, v] of Object.entries(spec)) {
          if (k[0] === '@' && v && v.p) this.stageRefs.set(fid + '|' + k.slice(1), v.p);
          else if (k[0] !== '@') this.stageRefs.delete(fid + '|' + (F.ATTR_FEATURE[k] || ''));
        }
        const vals = this.resolveSpec(fid, spec);
        touched.set(fid, vals);
        for (const [a, v] of Object.entries(vals)) { const d = ft(F.ATTR_FEATURE[a] || 'control'); maxT = Math.max(maxT, d); this.setStage(fid, a, v, d); }
      }
      if (light.block) {
        for (const [fid, inf] of this.info) {
          if (inf.fix.independent) continue; // hazers, house lights etc. keep their state
          if (!per.has(fid)) for (const k of [...this.stageRefs.keys()]) if (k.startsWith(fid + '|')) this.stageRefs.delete(k);
          const t = touched.get(fid) || {};
          for (const a of F.attrsOf(inf)) if (t[a] === undefined) { const d = ft(F.ATTR_FEATURE[a] || 'control'); this.setStage(fid, a, inf.def[a] || 0, d); }
        }
      }
      if (light.block || light.clearFx) for (const k of [...this.stageFx.keys()]) { const f = this.info.get(k.split('|')[0]); if (!f || !f.fix.independent) this.stageFx.delete(k); }
      for (const ref of light.fx || []) {
        const def = this.fxDef(ref); if (!def) continue;
        const all = this.fxTargets(ref.targets);
        if (ref.stop) { for (const fid of all) this.stageFx.delete(fid + '|' + def.kind); continue; }
        const fids = all.filter((f) => fxCan(this.info.get(f), def));
        fids.forEach((fid, i) => {
          const key = fid + '|' + def.kind;
          if (ref.stop) this.stageFx.delete(key);
          else this.stageFx.set(key, { ref: clone(ref), def, i, n: fids.length, t0: now() });
        });
      }
      this.emit('stage');
      return maxT;
    }
    fxTargets(targets) {
      const out = [];
      const add = (f) => { if (this.info.has(f) && !out.includes(f)) out.push(f); };
      for (const gid of (targets && targets.groups) || []) { const g = this.group(gid); if (g) g.fixtures.forEach(add); }
      for (const fid of (targets && targets.fixtures) || []) add(fid);
      return out;
    }
    // A palette was edited: anything on stage that came from it updates straight away.
    refreshPalette(pid, fade = 0.3) {
      const pal = this.palette(pid); if (!pal) return;
      for (const [key, p] of this.stageRefs) {
        if (p !== pid) continue;
        const fid = key.split('|')[0];
        for (const [a, v] of Object.entries(this.paletteValuesFor(pal, fid))) this.setStage(fid, a, v, fade);
      }
      this.emit('stage');
    }
    refresh() { this.emit('stage'); }
    // Remember what's on stage (values each fixture is at or fading to, running cue FX, palette links),
    // to put it back after previewing a look.
    snapshotStage() {
      const vals = new Map();
      for (const [fid, st] of this.stage) vals.set(fid, new Map([...st].map(([a, e]) => [a, e.to])));
      return { vals, fx: new Map(this.stageFx), refs: new Map(this.stageRefs) };
    }
    restoreStage(snap, fade = 0.5) {
      if (!snap) return;
      for (const [fid, st] of this.stage) {
        const inf = this.info.get(fid); if (!inf) continue;
        const was = snap.vals.get(fid);
        for (const a of st.keys()) this.setStage(fid, a, was && was.has(a) ? was.get(a) : (inf.def[a] || 0), fade);
      }
      for (const [fid, was] of snap.vals) if (!this.stage.has(fid)) for (const [a, v] of was) this.setStage(fid, a, v, fade);
      this.stageFx = new Map(snap.fx); this.stageRefs = new Map(snap.refs);
      this.emit('stage');
    }
    releaseAll(fade = 0) {
      for (const [fid, inf] of this.info) if (!inf.fix.independent) for (const a of F.attrsOf(inf)) this.setStage(fid, a, inf.def[a] || 0, F.ATTR_FEATURE[a] === 'intensity' ? fade : 0);
      this.stageFx.clear();
      this.emit('stage');
    }

    // ---------- programmer ----------
    select(fids, mode = 'set') {
      if (mode === 'add') { for (const f of fids) if (!this.selection.includes(f)) this.selection.push(f); }
      else if (mode === 'toggle') { for (const f of fids) { const i = this.selection.indexOf(f); if (i >= 0) this.selection.splice(i, 1); else this.selection.push(f); } }
      else this.selection = fids.filter((f) => this.info.has(f));
      this.emit('selection');
    }
    progSet(values, fids = this.selection) {
      for (const fid of fids) {
        const inf = this.info.get(fid); if (!inf) continue;
        const spec = this.prog.get(fid) || {};
        for (const [a, v] of Object.entries(values)) if (F.hasAttr(inf, a)) spec[a] = v;
        this.prog.set(fid, spec);
      }
      this.emit('programmer');
    }
    // per-fixture values (e.g. fan, colour conversion)
    progSetEach(fn, fids = this.selection) {
      fids.forEach((fid, i) => {
        const inf = this.info.get(fid); if (!inf) return;
        const vals = fn(inf, i, fids.length); if (!vals) return;
        const spec = this.prog.get(fid) || {};
        for (const [a, v] of Object.entries(vals)) if (F.hasAttr(inf, a)) spec[a] = v;
        this.prog.set(fid, spec);
      });
      this.emit('programmer');
    }
    progColour(hex, fids = this.selection) {
      const rgb = F.hexToRgb(hex);
      for (const fid of fids) { this.progHex.set(fid, hex); const spec = this.prog.get(fid) || {}; delete spec['@colour']; this.prog.set(fid, spec); }
      this.progSetEach((inf) => F.colourToAttrs(inf, rgb), fids);
    }
    progPalette(pal, fids = this.selection) {
      const feat = KIND_FEATURE[pal.kind];
      for (const fid of fids) {
        const inf = this.info.get(fid); if (!inf) continue;
        const spec = this.prog.get(fid) || {};
        if (feat) for (const a of FEATURE_ATTRS[feat]) delete spec[a];
        spec['@' + pal.kind] = { p: pal.id };
        if (pal.kind === 'colour' && pal.hex) this.progHex.set(fid, pal.hex);
        this.prog.set(fid, spec);
      }
      this.emit('programmer');
    }
    progRelease(fids, feature) {
      for (const fid of fids || [...this.prog.keys()]) {
        if (!feature) { this.prog.delete(fid); continue; }
        const spec = this.prog.get(fid); if (!spec) continue;
        for (const a of FEATURE_ATTRS[feature] || []) delete spec[a];
        delete spec['@' + feature];
        if (!Object.keys(spec).length) this.prog.delete(fid);
      }
      if (!fids && !feature) this.progFx.clear();
      this.emit('programmer');
    }
    // ---------- park ----------
    parkSet(fids, level) {
      const lv = Math.max(0, Math.min(1, Number(level)));
      for (const fid of fids || []) if (this.info.has(fid)) this.park.set(fid, lv);
      this.emit('park');
    }
    parkRelease(fids) {
      if (!fids) this.park.clear(); else for (const fid of fids) this.park.delete(fid);
      this.emit('park');
    }
    progClear() { this.prog.clear(); this.progFx.clear(); this.progHex.clear(); this.emit('programmer'); }
    progValue(fid, attr) { // what the programmer holds (resolved), or undefined
      const spec = this.prog.get(fid); if (!spec) return undefined;
      return this.resolveSpec(fid, spec)[attr];
    }
    outputValue(fid, attr) { const v = this.last.get(fid); return v ? v[attr] : undefined; }
    progFxApply(fxId, over, fids = this.selection) {
      const t = this.L.fx.find((x) => x.id === fxId); if (!t) return;
      const ref = { fx: fxId, def: clone(t), over: clone(over || {}), targets: { fixtures: [...fids] } };
      const def = this.fxDef(ref);
      const can = fids.filter((f) => fxCan(this.info.get(f), def));
      can.forEach((fid, i) => this.progFx.set(fid + '|' + def.kind, { ref, def, i, n: can.length, t0: now() }));
      if (def.kind === 'intensity') this.progSetEach((inf) => (this.outputValue(inf.fix.id, 'dimmer') || 0) < 0.05 && this.progValue(inf.fix.id, 'dimmer') === undefined ? { dimmer: 1 } : null, fids);
      this.emit('programmer');
    }
    // Re-read a running effect's settings, keeping its phase so a speed change doesn't make it jump.
    retune(inst, at = now()) {
      const old = inst.def || {}, def = this.fxDef(inst.ref);
      const el = (at - inst.t0) / 1000, r0 = Number(old.rate) || 60, r1 = Number(def.rate) || 60;
      def.offset = (Number(old.offset) || 0) + (r0 !== r1 ? el * (r0 - r1) / 60 : 0);
      inst.def = def;
    }
    // Override one setting (rate, size, spread, wings, dir…) on every running programmer FX;
    // null puts it back to the FX's own value.
    progFxSetOver(key, value) {
      const at = now(), refs = new Set();
      for (const inst of this.progFx.values()) {
        if (!refs.has(inst.ref)) { refs.add(inst.ref); inst.ref.over = inst.ref.over || {}; if (value === null || value === undefined) delete inst.ref.over[key]; else inst.ref.over[key] = value; }
        this.retune(inst, at);
      }
    }
    // After an FX tile is edited: running cues and the programmer pick up the change straight away.
    retuneFx(fxId) {
      const at = now();
      for (const m of [this.stageFx, this.progFx]) for (const inst of m.values()) if (inst.ref && inst.ref.fx === fxId) this.retune(inst, at);
    }
    // the first running programmer FX's value for a setting (what an override slider shows when unset)
    progFxValue(key) { for (const inst of this.progFx.values()) if (inst.def && inst.def[key] !== undefined) return inst.def[key]; return undefined; }
    progFxStop(kind, fids = this.selection) {
      for (const fid of fids) { if (kind) this.progFx.delete(fid + '|' + kind); else for (const k of Object.keys(F.FEATURES)) this.progFx.delete(fid + '|' + k); }
      this.emit('programmer');
    }
    locate(fids = this.selection) {
      this.progSetEach((inf) => {
        const v = { dimmer: 1, pan: 0.5, tilt: 0.5 };
        Object.assign(v, F.colourToAttrs(inf, { r: 1, g: 1, b: 1 }));
        for (const a of ['gobo', 'gobo2', 'prism', 'frost', 'goborot', 'prismrot', 'effect']) if (inf.params[a]) { const open = (inf.caps[a] || []).find((c) => c.kind === 'open' || /^open|no function|off$/i.test(c.label)); v[a] = open ? F.slotValue(open) : 0; }
        if (inf.params.shutter) { const open = (inf.caps.shutter || []).find((c) => c.kind === 'open'); v.shutter = open ? F.slotValue(open) : inf.def.shutter; }
        if (inf.params.iris) v.iris = inf.def.iris || 0;
        return v;
      }, fids);
    }

    // Programmer → cue data, stored by group wherever a whole group has identical values.
    progToLight(onlySelected) {
      const fids = (onlySelected ? this.selection : [...this.prog.keys()]).filter((f) => this.prog.has(f));
      const remaining = new Map(fids.map((f) => [f, clone(this.prog.get(f))]));
      const light = { groups: {}, fixtures: {}, fx: [] };
      const groups = [...this.L.groups].filter((g) => g.fixtures.length).sort((a, b) => b.fixtures.length - a.fixtures.length);
      for (const g of groups) {
        if (!g.fixtures.every((f) => remaining.has(f))) continue;
        const first = JSON.stringify(remaining.get(g.fixtures[0]));
        if (g.fixtures.every((f) => JSON.stringify(remaining.get(f)) === first)) {
          light.groups[g.id] = JSON.parse(first);
          g.fixtures.forEach((f) => remaining.delete(f));
        }
      }
      for (const [f, spec] of remaining) if (Object.keys(spec).length) light.fixtures[f] = spec;
      // FX: one entry per running programmer FX reference
      const seen = new Map();
      for (const inst of this.progFx.values()) {
        if (onlySelected && !inst.ref.targets.fixtures.some((f) => this.selection.includes(f))) continue;
        const k = JSON.stringify([inst.ref.fx, inst.ref.over, inst.ref.targets]);
        if (!seen.has(k)) seen.set(k, inst.ref);
      }
      for (const ref of seen.values()) {
        const fx = clone(ref);
        const g = this.L.groups.find((gr) => gr.fixtures.length === fx.targets.fixtures.length && gr.fixtures.every((f, i) => f === fx.targets.fixtures[i]));
        if (g) fx.targets = { groups: [g.id] };
        light.fx.push(fx);
      }
      return light;
    }
    mergeLight(dst, src) {
      for (const k of ['groups', 'fixtures']) {
        dst[k] = dst[k] || {};
        for (const [id, spec] of Object.entries(src[k] || {})) {
          const cur = dst[k][id] || {};
          // a palette reference for a feature replaces explicit values of that feature and vice versa
          for (const key of Object.keys(spec)) {
            if (key[0] === '@' && KIND_FEATURE[key.slice(1)]) for (const a of FEATURE_ATTRS[KIND_FEATURE[key.slice(1)]]) delete cur[a];
            else if (key[0] !== '@') delete cur['@' + (F.ATTR_FEATURE[key] || '')];
          }
          dst[k][id] = { ...cur, ...spec };
        }
      }
      dst.fx = [...(dst.fx || []).filter((a) => !(src.fx || []).some((b) => JSON.stringify(a.targets) === JSON.stringify(b.targets) && this.fxDef(a).kind === this.fxDef(b).kind)), ...(src.fx || [])];
      return dst;
    }
    // Put a look into the programmer on top of what's there (a stored look, or any light cue).
    progMergeLight(light) {
      const per = this.expandLight(light);
      for (const [fid, spec] of per) {
        const cur = this.prog.get(fid) || {};
        for (const key of Object.keys(spec)) { // a palette reference replaces that feature's values and vice versa
          if (key[0] === '@' && KIND_FEATURE[key.slice(1)]) for (const a of FEATURE_ATTRS[KIND_FEATURE[key.slice(1)]]) delete cur[a];
          else if (key[0] !== '@') delete cur['@' + (F.ATTR_FEATURE[key] || '')];
        }
        this.prog.set(fid, { ...cur, ...spec });
      }
      for (const ref of light.fx || []) {
        const def = this.fxDef(ref); if (!def) continue;
        const fids = this.fxTargets(ref.targets).filter((f) => fxCan(this.info.get(f), def));
        const r2 = { ...clone(ref), targets: { fixtures: fids } };
        fids.forEach((fid, i) => this.progFx.set(fid + '|' + def.kind, { ref: r2, def, i, n: fids.length, t0: now() }));
      }
      this.selection = [...per.keys()];
      this.emit('selection'); this.emit('programmer');
    }
    // Copy what fixtures are doing on stage (from the cues that have played, tracking included, and
    // any FX they're running) into the programmer, to adjust and record. Returns how many fixtures.
    progGrabStage(fids = this.selection) {
      let n = 0;
      const refs = new Map(); // a cue's FX, copied once for all its fixtures
      for (const fid of fids) {
        const st = this.stage.get(fid);
        const spec = { ...(this.prog.get(fid) || {}) };
        let had = false;
        if (st) for (const [a, e] of st) {
          spec[a] = e.to; had = true; // the value it's fading to, if it's mid-fade
          const feat = F.ATTR_FEATURE[a]; if (feat) delete spec['@' + Object.keys(KIND_FEATURE).find((k) => KIND_FEATURE[k] === feat)];
        }
        for (const kind of ['intensity', 'position', 'colour', 'beam']) {
          const fx = this.stageFx.get(fid + '|' + kind); if (!fx) continue;
          if (!refs.has(fx.ref)) refs.set(fx.ref, { ...clone(fx.ref), targets: { fixtures: this.fxTargets(fx.ref.targets) } });
          this.progFx.set(fid + '|' + kind, { ...fx, ref: refs.get(fx.ref) }); had = true;
        }
        if (had) { this.prog.set(fid, spec); n++; }
      }
      this.emit('programmer');
      return n;
    }
    loadLightToProgrammer(light) {
      this.progClear();
      const per = this.expandLight(light);
      for (const [fid, spec] of per) this.prog.set(fid, spec);
      for (const ref of light.fx || []) {
        const def = this.fxDef(ref); const fids = this.fxTargets(ref.targets);
        const r2 = { ...clone(ref), targets: { fixtures: fids } };
        const can = fids.filter((f) => fxCan(this.info.get(f), def));
        can.forEach((fid, i) => this.progFx.set(fid + '|' + def.kind, { ref: r2, def, i, n: can.length, t0: now() }));
      }
      this.select([...per.keys()]);
      this.emit('programmer');
    }

    // ---------- palettes ----------
    recordPalette(kind, name, existing) {
      const fids = (this.selection.length ? this.selection : [...this.prog.keys()]).filter((f) => this.prog.has(f));
      if (!fids.length) return null;
      const feat = KIND_FEATURE[kind];
      const attrs = feat ? FEATURE_ATTRS[feat] : F.ALL_ATTRS;
      const pal = existing || { id: nid('p'), kind, name: name || 'Palette', byFixture: {}, byType: {}, number: this.L.palettes.filter((p) => p.kind === kind).length + 1 };
      pal.byFixture = pal.byFixture || {}; pal.byType = pal.byType || {};
      for (const fid of fids) {
        const vals = this.resolveSpec(fid, this.prog.get(fid));
        const keep = {};
        for (const a of attrs) if (vals[a] !== undefined) keep[a] = vals[a];
        if (!Object.keys(keep).length) continue;
        pal.byFixture[fid] = { ...(pal.byFixture[fid] || {}), ...keep };
        const tk = this.typeKey(this.info.get(fid));
        pal.byType[tk] = { ...(pal.byType[tk] || {}), ...keep };
      }
      if (kind === 'colour') {
        const hex = this.progHex.get(fids[0]);
        if (hex) pal.hex = hex;
        else { const inf = this.info.get(fids[0]); pal.hex = F.rgbToHex(F.previewColour(inf, { ...inf.def, ...this.resolveSpec(fids[0], this.prog.get(fids[0])) })); }
      }
      if (kind === 'intensity') {
        const v = this.resolveSpec(fids[0], this.prog.get(fids[0])).dimmer;
        if (v !== undefined) pal.generic = { dimmer: v };
      }
      if (!existing) this.L.palettes.push(pal);
      this.emit('palettes');
      return pal;
    }
    // Create starter groups and palettes from what's patched. Re-running updates palettes of the same name.
    autoSetup(opts) {
      const L = this.L, made = { groups: 0, palettes: 0, fx: 0 };
      const upsert = (kind, name, fields) => {
        let p = L.palettes.find((x) => x.kind === kind && x.name === name && x.auto);
        if (!p) { p = { id: nid('p'), kind, name, auto: true, byFixture: {}, byType: {}, number: L.palettes.filter((x) => x.kind === kind).length + 1 }; L.palettes.push(p); made.palettes++; }
        Object.assign(p, fields);
        return p;
      };
      const types = new Map();
      for (const [fid, inf] of this.info) { const k = this.typeKey(inf); if (!types.has(k)) types.set(k, []); types.get(k).push(inf); }
      if (opts.groups) {
        const exists = (ids) => L.groups.some((g) => g.fixtures.length === ids.length && g.fixtures.every((f, i) => f === ids[i]));
        const add = (name, infs) => { const ids = infs.map((i) => i.fix.id); if (ids.length && !exists(ids)) { L.groups.push({ id: nid('g'), name, fixtures: ids, auto: true }); made.groups++; } };
        const byFid = (a, b) => (Number(a.fix.fid) || 0) - (Number(b.fix.fid) || 0);
        for (const infs of types.values()) {
          infs.sort(byFid);
          const nm = (infs[0].profile && infs[0].profile.model) || 'Fixtures';
          // one group per fixture type; odd / even / left / right are selection filters now
          add(`All ${nm}`, infs);
        }
        const movers = [...this.info.values()].filter((i) => i.params.pan || i.params.tilt).sort(byFid);
        if (movers.length && types.size > 1) add('All movers', movers);
        const colour = [...this.info.values()].filter((i) => i.params.red || i.params.cyan || i.params.colorwheel).sort(byFid);
        if (colour.length && types.size > 1) add('All colour fixtures', colour);
      }
      // the odd / even / left / right groups older versions made: removed unless a cue, look or FX uses them
      if (opts.removeOld) {
        const used = this.groupsInUse();
        made.removed = 0; made.kept = [];
        L.groups = L.groups.filter((g) => {
          if (!g.auto || !/ (odd|even|left|right)$/.test(g.name)) return true;
          if (used.has(g.id)) { made.kept.push(g.name); return true; }
          made.removed++; return false;
        });
      }
      if (opts.intensity) for (const [n, v] of [['Off', 0], ['25%', 0.25], ['50%', 0.5], ['75%', 0.75], ['Full', 1]]) upsert('intensity', n, { generic: { dimmer: v } });
      if (opts.colours) for (const [n, hex] of opts.colourList) upsert('colour', n, { hex, byFixture: {}, byType: {} });
      if (opts.beam) {
        for (const [n, z] of [['Narrow', 0], ['Mid', 0.5], ['Wide', 1]]) upsert('beam', n, { generic: { zoom: z } });
        // open beam: no gobo, prism, frost, effects – looked up per fixture type
        const byType = {};
        for (const [k, infs] of types) {
          const inf = infs[0], v = {};
          for (const a of ['gobo', 'gobo2', 'prism', 'frost', 'goborot', 'gobo2rot', 'prismrot']) if (inf.params[a]) { const open = (inf.caps[a] || []).find((c) => c.kind === 'open' || /^(open|no function|off|stop)/i.test(c.label || '')); v[a] = open ? F.slotValue(open) : 0; }
          if (inf.params.shutter) { const open = (inf.caps.shutter || []).find((c) => c.kind === 'open'); if (open) v.shutter = F.slotValue(open); }
          if (Object.keys(v).length) byType[k] = v;
        }
        if (Object.keys(byType).length) upsert('beam', 'Open (no gobo/prism)', { byType, byFixture: {} });
      }
      if (opts.position) upsert('position', 'Centre', { generic: { pan: 0.5, tilt: 0.5 } });
      if (opts.fx) for (const d of defaultFx()) if (!L.fx.some((x) => x.name === d.name)) { L.fx.push(d); made.fx++; }
      this.emit('palettes'); this.emit('patch');
      return made;
    }
    // group ids that cues, stored looks or FX refer to
    groupsInUse() {
      const used = new Set();
      const scan = (light) => {
        if (!light) return;
        for (const g of Object.keys(light.groups || {})) used.add(g);
        for (const fx of light.fx || []) for (const g of (fx.targets && fx.targets.groups) || []) used.add(g);
      };
      const walkCues = (cues) => (cues || []).forEach((c) => { scan(c.light); if (c.children) walkCues(c.children); });
      const show = this.host.getShow();
      for (const l of show.lists || []) walkCues(l.cues);
      for (const e of show.library || []) if (e && e.cue) walkCues([e.cue]);
      for (const lk of this.L.looks || []) scan(lk.light);
      return used;
    }
    // Selection filters: narrow a set of fixtures by fixture number (odd, even, every third…) or by where
    // they sit on the stage plot (left, right, upstage, downstage). Works on whatever is selected.
    filterFixtures(ids, kind) {
      const fx = ids.map((id) => this.L.fixtures.find((f) => f.id === id)).filter(Boolean);
      const byNum = [...fx].sort((a, b) => (Number(a.fid) || 0) - (Number(b.fid) || 0));
      const by = (k) => [...fx].sort((a, b) => (a[k] ?? 0) - (b[k] ?? 0) || (Number(a.fid) || 0) - (Number(b.fid) || 0));
      const half = Math.floor(fx.length / 2);
      let out;
      switch (kind) {
        case 'odd': out = byNum.filter((_, i) => i % 2 === 0); break;
        case 'even': out = byNum.filter((_, i) => i % 2 === 1); break;
        case 'third': out = byNum.filter((_, i) => i % 3 === 0); break;
        case 'first': out = byNum.slice(0, Math.ceil(fx.length / 2)); break;
        case 'second': out = byNum.slice(Math.ceil(fx.length / 2)); break;
        case 'left': out = by('x').slice(0, half); break;
        case 'right': out = by('x').slice(fx.length - half); break;
        case 'upstage': out = by('y').slice(0, half); break;
        case 'downstage': out = by('y').slice(fx.length - half); break;
        case 'outside': { const s = by('x'); const q = Math.max(1, Math.floor(s.length / 4)); out = s.length < 3 ? s : [...s.slice(0, q), ...s.slice(s.length - q)]; break; }
        case 'inside': { const s = by('x'); const q = Math.max(1, Math.floor(s.length / 4)); out = s.length < 3 ? [] : s.slice(q, s.length - q); break; }
        default: return ids.slice();
      }
      return out.map((f) => f.id);
    }
    paletteSwatch(pal) {
      if (pal.kind === 'colour') return pal.hex || '#888888';
      if (pal.kind === 'intensity') { const v = pal.generic ? pal.generic.dimmer : 1; const g = Math.round(40 + 215 * (v || 0)); return `rgb(${g},${g},${g})`; }
      return null;
    }

    // ---------- frame ----------
    applyFx(inst, vals, inf, t) {
      const d = inst.def; if (!d) return;
        const { idx, nEff } = fanStep(inst.i, inst.n || 1, d);
      const cyc = t * (Number(d.rate) || 60) / 60 + (Number(d.offset) || 0);
      const p0 = cyc - (idx / nEff) * ((Number(d.spread) || 0) / 360);
      const p = ((p0 % 1) + 1) % 1;
      const size = Number(d.size); const sz = Number.isFinite(size) ? size : 1;
      if (d.kind === 'intensity') {
        const w = wave(d.wave, p, Number(d.duty) || 0.5, nEff, Math.floor(p0), idx);
        const b = vals.dimmer || 0;
        vals.dimmer = b * (1 - sz) + b * sz * w;
      } else if (d.kind === 'position') {
        const a = sz * 0.5, s = Math.sin(2 * Math.PI * p), c = Math.cos(2 * Math.PI * p);
        let dp = 0, dt = 0;
        const ratio = Number.isFinite(Number(d.tiltRatio)) && d.tiltRatio !== '' ? Number(d.tiltRatio) : 1; // tilt size relative to pan
        if (d.path === 'circle') { dp = a * s; dt = a * c; }
        else if (d.path === 'oval') { dp = a * s; dt = a * 0.5 * c; }
        else if (d.path === 'eight') { dp = a * s; dt = a * 0.5 * Math.sin(4 * Math.PI * p); }
        else if (d.path === 'square') { const q = (p * 4) % 1, side = Math.floor(p * 4); const e = 2 * q - 1; [dp, dt] = [[e, -1], [1, e], [-e, 1], [-1, -e]][side].map((x) => x * a); }
        else if (d.path === 'triangle') { const side = Math.floor(p * 3), q = (p * 3) % 1; const pts = [[0, 1], [0.87, -0.5], [-0.87, -0.5]]; const A = pts[side], B = pts[(side + 1) % 3]; dp = a * (A[0] + (B[0] - A[0]) * q); dt = a * (A[1] + (B[1] - A[1]) * q); }
        else if (d.path === 'diagonal') { dp = a * s; dt = a * s; }
        else if (d.path === 'tilt') dt = a * s;
        else dp = a * s;
        dt *= ratio;
        // pan / tilt swing, as a % of the shape (100 = full size): keeps a big shape off the audience
        const pc = (x) => { const n = Number(x); return x === undefined || x === '' || !Number.isFinite(n) ? 1 : Math.max(0, Math.min(200, n)) / 100; };
        dp *= pc(d.panPct); dt *= pc(d.tiltPct);
        if (inf.params.pan) vals.pan = F.clamp01((vals.pan ?? 0.5) + dp);
        if (inf.params.tilt) vals.tilt = F.clamp01((vals.tilt ?? 0.5) + dt);
      } else if (d.kind === 'colour') {
        const cols = (d.colours || []).map(F.hexToRgb).filter(Boolean);
        if (!cols.length) return;
        let rgb;
        const x = p * cols.length, k = Math.floor(x) % cols.length;
        if (d.colourMode === 'fade') { const a = cols[k], b = cols[(k + 1) % cols.length], f = x - Math.floor(x); rgb = { r: a.r + (b.r - a.r) * f, g: a.g + (b.g - a.g) * f, b: a.b + (b.b - a.b) * f }; }
        else rgb = cols[k];
        Object.assign(vals, F.colourToAttrs(inf, rgb));
      } else if (d.kind === 'beam') {
        const attr = d.attr || 'zoom';
        if (!inf.params[attr]) return;
        const w = wave(d.wave, p, Number(d.duty) || 0.5, nEff, Math.floor(p0), idx);
        vals[attr] = F.clamp01((vals[attr] ?? 0.5) + (w - 0.5) * sz);
      }
    }
    frame() {
      if (!this.info.size) return;
      const t = now();
      const bufs = new Map();
      const buf = (u) => { let b = bufs.get(u); if (!b) { b = new Uint8Array(512); bufs.set(u, b); } return b; };
      for (const [fid, inf] of this.info) {
        if (!inf.mode) continue;
        // a disabled fixture (Patch › Off) gets zeros on its channels, whatever cues and the programmer say
        if (inf.fix.disabled) { buf(inf.uni); this.last.set(fid, { ...inf.def, _dim: 0, _off: true }); continue; }
        const vals = {};
        for (const a of F.attrsOf(inf)) vals[a] = this.current(fid, a);
        for (const kind of ['intensity', 'position', 'colour', 'beam']) { const fx = this.stageFx.get(fid + '|' + kind); if (fx) this.applyFx(fx, vals, inf, (t - fx.t0) / 1000); }
        const stageVals = this.blind ? { ...vals } : null;
        const spec = this.prog.get(fid);
        if (spec) Object.assign(vals, this.resolveSpec(fid, spec));
        for (const kind of ['intensity', 'position', 'colour', 'beam']) { const fx = this.progFx.get(fid + '|' + kind); if (fx) this.applyFx(fx, vals, inf, (t - fx.t0) / 1000); }
        // position limits set in Patch: nothing (cue, FX or programmer) takes a fixture past them
        if (inf.fix.limits) { limitPos(inf, vals); if (stageVals) limitPos(inf, stageVals); }
        // vals = what you're programming (shown on the plot); outVals = what goes to the rig
        let outVals = stageVals || vals;
        const parked = this.park.get(fid);
        if (parked !== undefined) outVals = { ...outVals, dimmer: parked };
        const dimPreview = F.clamp01(vals.dimmer || 0) * this.gm * (this.blackout ? 0 : 1);
        const dim = F.clamp01(outVals.dimmer || 0) * this.gm * (this.blackout ? 0 : 1);
        const out = { ...outVals };
        if (inf.fix.invertPan && out.pan !== undefined) out.pan = 1 - out.pan;
        if (inf.fix.invertTilt && out.tilt !== undefined) out.tilt = 1 - out.tilt;
        this.last.set(fid, { ...vals, _dim: parked !== undefined ? dim : dimPreview, _park: parked });
        const b = buf(inf.uni);
        for (const [a, list] of Object.entries(inf.params)) {
          let v = a === 'dimmer' ? dim : F.clamp01(out[a] ?? inf.def[a] ?? 0);
          if (inf.virtualDimmer && F.ATTR_FEATURE[a] === 'colour' && !['colorwheel', 'colorwheel2', 'colormacro', 'hue', 'sat', 'cto', 'ctb'].includes(a)) v *= dim;
          for (const ch of list) {
            if (ch.c > 511) continue;
            if (ch.f >= 0 && ch.f <= 511) { const v16 = Math.round(v * 65535); b[ch.c] = v16 >> 8; b[ch.f] = v16 & 255; }
            else b[ch.c] = Math.round(v * 255);
          }
        }
      }
      const resend = t - this.lastSendAll > 1000;
      if (resend) this.lastSendAll = t;
      for (const [u, b] of bufs) {
        const prev = this.sent.get(u);
        let changed = !prev || resend;
        if (!changed) for (let k = 0; k < 512; k++) if (prev[k] !== b[k]) { changed = true; break; }
        if (changed) { this.sent.set(u, b); window.api.dmxFrame(u, b); }
        this.out.set(u, b);
      }
    }
    universes() { return [...new Set([...this.info.values()].map((i) => i.uni))].sort((a, b) => a - b); }
  }

  window.LightingEngine = { Lighting, ensureLighting, emptyLight, defaultFx, nid, KIND_FEATURE, fanStep, fxCan, limitRange };
})();

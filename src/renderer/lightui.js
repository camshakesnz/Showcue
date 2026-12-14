'use strict';
/* ShowCue lighting screens: Programmer (stage plot + feature panels + FX), Palettes, Patch,
   fixture library / import / custom profile dialogs, and the lighting part of Settings.
   Uses app.js globals at call time: state, lighting, engine, markDirty, log, openModal, closeModal, el, esc, ... */
(function () {
  const F = window.Fixtures;
  const { nid, emptyLight } = window.LightingEngine;
  const $ = (s, r = document) => r.querySelector(s);
  const pct = (v) => Math.round((v || 0) * 100);
  const L = () => lighting.L;
  const KIND_LABEL = { intensity: 'Intensity', colour: 'Colour', position: 'Position', beam: 'Beam', all: 'Presets' };
  const SWATCHES = [
    ['Red', '#ff0000'], ['Orange', '#ff6a00'], ['Amber', '#ffaa00'], ['Gold', '#ffc83c'], ['Yellow', '#ffff00'], ['Lime', '#aaff00'], ['Green', '#00ff00'],
    ['Sage Green', '#9dc183'], ['Turquoise', '#00e5c8'], ['Cyan', '#00ffff'], ['Light Blue', '#7ec8ff'], ['Blue', '#0050ff'], ['Electric Blue', '#2a7bff'],
    ['Deep Blue', '#0000ff'], ['Show Blue', '#1a2fd0'], ['Lavender', '#b48cff'], ['Purple', '#8a00ff'], ['Magenta', '#ff00ff'], ['Hot Pink', '#ff1493'],
    ['Pink', '#ff5fa8'], ['Soft Pink', '#ffb3d1'], ['Peach', '#ffb38a'], ['Warm White', '#ffd9a0'], ['White', '#ffffff'], ['Cool White', '#dfefff']
  ];
  let labelsSaved = true; try { labelsSaved = localStorage.getItem('showcue.plotLabels') !== '0'; } catch (e) {}
  let patchViewSaved = 'list'; try { patchViewSaved = localStorage.getItem('showcue.patchView') || 'list'; } catch (e) {}
  const ui = { patchView: patchViewSaved, labels: labelsSaved, tab: 'cues', feat: 'intensity', arrange: false, palEdit: null, patchSel: [], libIndex: null, plotDrag: null, lastGroup: null, stepIdx: -1, fxOver: {} };
  let plotCanvas, plotCtx;

  // ---------- helpers ----------
  function changed(what) { markDirty(); if (what === 'patch') lighting.rebuild(); }
  function fidLabel(fid) { const f = lighting.fixture(fid); return f ? String(f.fid ?? '') : '?'; }
  function fixtureName(f) { return f.name || `${f.fid}`; }
  function selectionText() {
    const s = lighting.selection;
    if (!s.length) return 'No fixtures selected';
    const nums = s.map((f) => Number(fidLabel(f))).filter(Number.isFinite);
    return `${s.length} selected` + (nums.length ? ` · ${compactRanges(nums)}` : '');
  }
  function compactRanges(nums) {
    const out = []; let a = null, b = null;
    for (const n of nums) { if (a === null) { a = b = n; } else if (n === b + 1) b = n; else { out.push(a === b ? a : `${a}–${b}`); a = b = n; } }
    if (a !== null) out.push(a === b ? a : `${a}–${b}`);
    return out.join(', ');
  }
  function selInfos() { return lighting.selection.map((f) => lighting.info.get(f)).filter(Boolean); }
  function firstValue(attr) { // programmer value, else output, for the first selected fixture with the attribute
    for (const fid of lighting.selection) { const inf = lighting.info.get(fid); if (!inf || !F.hasAttr(inf, attr)) continue; const p = lighting.progValue(fid, attr); return p !== undefined ? p : lighting.outputValue(fid, attr) ?? inf.def[attr] ?? 0; }
    return null;
  }
  function inProg(attr) { return lighting.selection.some((fid) => { const s = lighting.prog.get(fid); return s && (s[attr] !== undefined || s['@' + (F.ATTR_FEATURE[attr] || '')]); }); }
  function slider(label, value, oninput, opts = {}) {
    const w = el(`<div class="lslider ${opts.active ? 'active' : ''}"><div class="ls-top"><span class="ls-label">${esc(label)}</span><span class="ls-val"></span></div><input type="range" min="0" max="${opts.max ?? 1000}" step="1"></div>`);
    const r = w.querySelector('input'), v = w.querySelector('.ls-val');
    const show = (x) => { v.textContent = opts.fmt ? opts.fmt(x) : pct(x) + '%'; };
    r.value = String(Math.round((value ?? 0) * (opts.max ?? 1000))); show(value ?? 0);
    r.oninput = () => { const x = Number(r.value) / (opts.max ?? 1000); show(x); w.classList.add('active'); oninput(x); };
    if (opts.onstart) r.onpointerdown = opts.onstart;
    return w;
  }
  function btn(label, onclick, cls = '') { const b = el(`<button class="${cls}">${esc(label)}</button>`); b.onclick = onclick; return b; }
  // A slider with a number box beside it: drag, or type an exact value (Enter or click away to apply).
  // o: value (null = not set: shows `shown` greyed), min, max, step, log, unit, typedMin/typedMax,
  //    onchange(v | null), reset (adds ↺ to clear the value), shownAfterReset()
  function numSlider(label, o) {
    const w = el(`<div class="nslider"><div class="ns-top"><span class="ls-label">${esc(label)}</span><span class="ns-right"><input class="ns-num" type="number" step="any"><span class="ns-unit">${esc(o.unit || '')}</span>${o.reset ? '<button class="ns-reset" title="Back to the FX’s own value">↺</button>' : ''}</span></div><input class="ns-range" type="range" min="0" max="1000" step="1"></div>`);
    const num = w.querySelector('.ns-num'), r = w.querySelector('.ns-range');
    const lo = o.min, hi = o.max;
    const toPos = (v) => 1000 * F.clamp01(o.log ? Math.log(Math.max(lo, v) / lo) / Math.log(hi / lo) : (v - lo) / (hi - lo));
    const fromPos = (x) => (o.log ? lo * Math.pow(hi / lo, x / 1000) : lo + ((hi - lo) * x) / 1000);
    const dec = (String(o.step).split('.')[1] || '').length;
    const snap = (v) => Number((Math.round(v / o.step) * o.step).toFixed(dec));
    const show = (v, isSet) => { num.value = String(Number(Number(v).toFixed(Math.max(dec, 1))) ); r.value = String(Math.round(toPos(v))); w.classList.toggle('unset', !isSet); };
    const isSet = o.value !== null && o.value !== undefined;
    show(isSet ? o.value : o.shown ?? lo, isSet);
    r.oninput = () => { const v = snap(fromPos(Number(r.value))); num.value = String(v); w.classList.remove('unset'); o.onchange(v); };
    num.onchange = () => {
      if (num.value === '') return;
      let v = Number(num.value); if (!Number.isFinite(v)) return;
      v = Math.min(o.typedMax ?? hi, Math.max(o.typedMin ?? lo, v));
      num.value = String(v); r.value = String(Math.round(toPos(v))); w.classList.remove('unset'); o.onchange(v);
    };
    num.onkeydown = (e) => { if (e.key === 'Enter') { num.blur(); } };
    num.onfocus = () => num.select();
    if (o.reset) w.querySelector('.ns-reset').onclick = () => { o.onchange(null); const v = o.shownAfterReset ? o.shownAfterReset() : o.shown; show(v ?? lo, false); };
    w.setValue = (v, set = true) => show(v, set);
    w.addButton = (b) => { w.querySelector('.ns-right').appendChild(b); return w; };
    return w;
  }
  // ---------- FX speed, size, spread, wings for the programmer's running FX ----------
  const FX_KEYS = [
    ['rate', 'Speed', { min: 2, max: 600, log: true, step: 1, unit: 'BPM', typedMin: 0.5, typedMax: 1200, def: 60 }],
    ['size', 'Size', { min: 0, max: 1, step: 0.01, unit: '', def: 1 }],
    ['spread', 'Spread', { min: 0, max: 720, step: 5, unit: '°', def: 0 }],
    ['wings', 'Wings', { min: 1, max: 8, step: 1, unit: '', def: 1 }],
    ['groups', 'Fan over', { min: 0, max: 24, step: 1, unit: '0 = all', def: 0 }],
    ['blocks', 'Blocks', { min: 1, max: 12, step: 1, unit: '', def: 1 }]
  ];
  const POS_KEYS = [
    ['panPct', 'Pan swing', { min: 0, max: 100, step: 1, unit: '%', def: 100 }],
    ['tiltPct', 'Tilt swing', { min: 0, max: 100, step: 1, unit: '%', def: 100 }]
  ];
  function setFxOver(key, v) {
    if (v === null) delete ui.fxOver[key]; else ui.fxOver[key] = Array.isArray(v) ? [...v] : v;
    lighting.progFxSetOver(key, v);
    const sw = $('.fxswing'); if (sw) sw.textContent = swingText();
  }
  // how far a running position FX actually moves a fixture, in degrees
  function swingText() {
    for (const [k, inst] of lighting.progFx) {
      if (!inst.def || inst.def.kind !== 'position') continue;
      const inf = lighting.info.get(k.split('|')[0]); if (!inf) continue;
      const d = inst.def, size = Number(d.size), a = (Number.isFinite(size) ? size : 1) * 0.5;
      const pr = (inf.profile && inf.profile.panRange) || 540, tr = (inf.profile && inf.profile.tiltRange) || 270;
      const shape = { pan: [1, 0], tilt: [0, 1], oval: [1, 0.5], eight: [1, 0.5] }[d.path] || [1, 1];
      const ratio = Number.isFinite(Number(d.tiltRatio)) && d.tiltRatio !== '' && d.tiltRatio !== undefined ? Number(d.tiltRatio) : 1;
      const pc = (x) => (x === undefined || x === '' || !Number.isFinite(Number(x)) ? 1 : Number(x) / 100);
      return `Swing on ${inf.fix.name || inf.fix.fid}: pan ±${Math.round(a * shape[0] * pc(d.panPct) * pr)}°, tilt ±${Math.round(a * shape[1] * ratio * pc(d.tiltPct) * tr)}° around where it's pointing`;
    }
    return '';
  }
  // A row of colour swatches: click one to change it, ✕ to remove, + to add from the palettes or any colour.
  function colourChips(colours, onchange) {
    const list = [...(colours || [])];
    const box = el('<div class="cchips"></div>');
    const draw = () => {
      box.innerHTML = '';
      list.forEach((hex, i) => {
        const chip = el(`<span class="cchip" title="${esc(hex)} · click to change"><input type="color"><button class="cx" title="Remove">✕</button><span class="cnum">${i + 1}</span></span>`);
        chip.style.background = hex;
        const inp = chip.querySelector('input'); inp.value = /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#ffffff';
        inp.oninput = () => { list[i] = inp.value; chip.style.background = inp.value; chip.title = inp.value; onchange([...list]); };
        chip.querySelector('.cx').onclick = (e) => { e.preventDefault(); e.stopPropagation(); list.splice(i, 1); draw(); onchange([...list]); };
        box.appendChild(chip);
      });
      const add = btn('+ Colour', (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const pals = L().palettes.filter((x) => x.kind === 'colour' && x.hex);
        const push = (hex) => { list.push(hex); draw(); onchange([...list]); };
        ContextMenu.show(r.left, r.bottom + 2, [
          pals.length && { header: 'Colour palettes' },
          ...pals.map((x) => ({ label: x.name, swatch: x.hex, action: () => push(x.hex) })),
          { label: 'More colours', submenu: SWATCHES.map(([n, h]) => ({ label: n, swatch: h, action: () => push(h) })) },
          { label: 'Pick any colour…', action: () => { push('#ffffff'); const inputs = box.querySelectorAll('.cchip input'); const last = inputs[inputs.length - 1]; if (last) last.click(); } }
        ]);
      }, 'mini');
      box.appendChild(add);
    };
    draw();
    return box;
  }
  function fxOverrides(p) {
    const box = el('<div class="fxover"></div>');
    for (const [key, label, o] of FX_KEYS) {
      const cur = () => { const v = lighting.progFxValue(key); return v === undefined || v === '' ? o.def : Number(v); };
      const s = numSlider(label, { ...o, value: ui.fxOver[key] ?? null, shown: cur(), reset: true, shownAfterReset: cur, onchange: (v) => setFxOver(key, v) });
      s.dataset.fxkey = key;
      if (key === 'rate') {
        const tap = el('<button class="ns-tap" title="Tap the beat (two or more taps) to set the speed">Tap</button>');
        tap.onclick = () => {
          const t = performance.now(), taps = ui.taps = (ui.taps || []).filter((x) => t - x < 2500);
          taps.push(t); if (taps.length > 6) taps.shift();
          if (taps.length < 2) return;
          const avg = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
          const bpm = Math.round(600000 / avg) / 10;
          s.setValue(bpm); setFxOver('rate', bpm);
        };
        s.addButton(tap);
      }
      box.appendChild(s);
    }
    const kinds = new Set([...lighting.progFx.values()].map((i) => i.def && i.def.kind));
    if (kinds.has('position')) {
      for (const [key, label, o] of POS_KEYS) {
        const cur = () => { for (const i of lighting.progFx.values()) if (i.def && i.def.kind === 'position') { const v = Number(i.def[key]); return Number.isFinite(v) && i.def[key] !== '' && i.def[key] !== undefined ? v : o.def; } return o.def; };
        const s = numSlider(label, { ...o, value: ui.fxOver[key] ?? null, shown: cur(), reset: true, shownAfterReset: cur, onchange: (v) => setFxOver(key, v) });
        s.dataset.fxkey = key; box.appendChild(s);
      }
      box.appendChild(el(`<div class="help fxswing">${esc(swingText())}</div>`));
    }
    if (kinds.has('colour')) {
      const cur = () => { for (const i of lighting.progFx.values()) if (i.def && i.def.kind === 'colour') return i.def.colours || []; return []; };
      const row = el('<div class="nslider"><div class="ns-top"><span class="ls-label">Colours (in order)</span><span class="ns-right"><button class="ns-reset" title="Back to the FX’s own colours">↺</button></span></div></div>');
      row.appendChild(colourChips(ui.fxOver.colours || cur(), (list) => setFxOver('colours', list)));
      row.querySelector('.ns-reset').onclick = () => { setFxOver('colours', null); rerenderFxControls(); };
      row.dataset.fxkey = 'colours'; box.appendChild(row);
    }
    const dirNow = () => Number(ui.fxOver.dir ?? lighting.progFxValue('dir') ?? 1) || 1;
    const row = el('<div class="btnrow"></div>');
    row.append(
      btn('Direction ⇄', () => { setFxOver('dir', -dirNow()); }),
      btn('Reset speed & size', () => { for (const k of Object.keys(ui.fxOver)) lighting.progFxSetOver(k, null); ui.fxOver = {}; rerenderFxControls(); }),
      btn('Stop all FX', () => { lighting.progFxStop(null, [...new Set([...lighting.progFx.keys()].map((k) => k.split('|')[0]))]); rerenderFxControls(); }, 'ghost'));
    box.appendChild(row);
    const running = [...new Set([...lighting.progFx.values()].map((i) => i.def.name + ' · ' + i.ref.targets.fixtures.length + ' fixtures'))];
    box.appendChild(el(`<div class="help fxrunning">Running in programmer: ${running.length ? esc(running.join(', ')) : 'none'}. These change every FX running in the programmer, and are recorded with the cue.</div>`));
    p.appendChild(box);
  }
  function rerenderFxControls() { if (ui.tab === 'programmer') renderProgrammer(); else if (ui.tab === 'palettes') renderPalSide(); }

  // ---------- tabs ----------
  const LIGHT_TABS = ['programmer', 'palettes', 'patch'];
  function setTab(tab) {
    if (tab === 'lighting') tab = ui.lastLight || 'programmer';
    const light = LIGHT_TABS.includes(tab);
    if (light) ui.lastLight = tab;
    if (ui.tab === 'audio' && tab !== 'audio' && window.MediaTab) { /* keep a preview playing while you look elsewhere */ }
    ui.tab = tab;
    for (const b of document.querySelectorAll('#tabs > [data-tab]')) b.classList.toggle('on', b.dataset.tab === tab || (b.dataset.tab === 'lighting' && light));
    for (const b of document.querySelectorAll('#subtabs [data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
    $('#subtabs').classList.toggle('hidden', !light);
    for (const p of document.querySelectorAll('.tabpane')) p.classList.toggle('hidden', p.id !== 'tab-' + tab);
    if ((tab === 'audio' || tab === 'video') && window.MediaTab) MediaTab.render(tab);
    if (tab === 'programmer') { renderProgrammer(); requestPlot(); }
    if (tab === 'palettes') renderPalettes();
    if (tab === 'patch') renderPatch();
    if (tab === 'cues' && window.Timeline) Timeline.requestDraw();
  }

  // ---------- stage plot ----------
  function ensurePositions() {
    const fx = L().fixtures; let changedPos = false;
    const unplaced = fx.filter((f) => !(Number.isFinite(f.x) && Number.isFinite(f.y)));
    if (!unplaced.length) return;
    // lay out new fixtures in rows by group/type
    const rows = new Map();
    for (const f of unplaced) { const k = f.profile + '|' + f.mode; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(f); }
    let row = 0;
    const usedRows = new Set(fx.filter((f) => Number.isFinite(f.y)).map((f) => Math.round(f.y * 20)));
    for (const list of rows.values()) {
      while (usedRows.has(Math.round((0.12 + row * 0.13) * 20))) row++;
      const y = Math.min(0.95, 0.12 + row * 0.13);
      list.forEach((f, i) => { f.x = list.length === 1 ? 0.5 : 0.08 + (0.84 * i) / (list.length - 1); f.y = y; });
      row++; changedPos = true;
    }
    if (changedPos) markDirty();
  }
  let plotRaf = 0;
  function requestPlot() { if (!plotRaf) plotRaf = requestAnimationFrame(drawPlot); }
  setInterval(() => { if (ui.tab === 'programmer') requestPlot(); }, 66);
  function plotGeom() {
    const W = plotCanvas.clientWidth, H = plotCanvas.clientHeight;
    const n = Math.max(1, L().fixtures.length);
    const r = Math.max(9, Math.min(22, Math.sqrt((W * H) / n) / 4));
    const pad = r + 8;
    return { W, H, r, pad, padB: pad + (ui.labels ? 16 : 0) + 10 };
  }
  const plotXY = (f, g) => [g.pad + f.x * (g.W - 2 * g.pad), g.pad + f.y * (g.H - g.pad - g.padB)];
  function drawPlot() {
    plotRaf = 0;
    if (!plotCanvas || ui.tab !== 'programmer') return;
    const dpr = window.devicePixelRatio || 1;
    const W = plotCanvas.clientWidth, H = plotCanvas.clientHeight;
    if (plotCanvas.width !== Math.round(W * dpr) || plotCanvas.height !== Math.round(H * dpr)) { plotCanvas.width = Math.round(W * dpr); plotCanvas.height = Math.round(H * dpr); }
    const c = plotCtx; c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#0b0d10'; c.fillRect(0, 0, W, H);
    ensurePositions();
    const g = plotGeom();
    c.strokeStyle = '#1f242c'; c.setLineDash([4, 4]); c.strokeRect(g.pad - 4, g.pad - 4, W - 2 * g.pad + 8, H - g.pad - g.padB + 8 + (ui.labels ? 16 : 0)); c.setLineDash([]);
    c.fillStyle = '#3a404c'; c.font = '10px system-ui'; c.textAlign = 'center'; c.fillText('AUDIENCE', W / 2, H - 4);
    if (!L().fixtures.length) { c.fillStyle = '#8b93a3'; c.font = '13px system-ui'; c.fillText('No fixtures patched yet – add them on the Patch tab.', W / 2, H / 2); return; }
    const sel = lighting.selection;
    const pts = L().fixtures.map((f) => [f, ...plotXY(f, g)]);
    for (const [f, x, y] of pts) {
      const inf = lighting.info.get(f.id); if (!inf) continue;
      const v = lighting.last.get(f.id) || inf.def;
      const col = F.previewColour(inf, v);
      const dim = Math.max(0, Math.min(1, v._dim ?? 0));
      const rgb = (k) => `rgb(${col.r * k * 255 | 0},${col.g * k * 255 | 0},${col.b * k * 255 | 0})`;
      // beam glow
      if (dim > 0.02) { const grd = c.createRadialGradient(x, y, 0, x, y, g.r * 2.2); grd.addColorStop(0, `rgba(${col.r * 255 | 0},${col.g * 255 | 0},${col.b * 255 | 0},${0.55 * dim})`); grd.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = grd; c.beginPath(); c.arc(x, y, g.r * 2.2, 0, Math.PI * 2); c.fill(); }
      // body: the output colour, bright enough to read even at a low level; nearly dark when off
      c.fillStyle = rgb(dim > 0.004 ? 0.35 + 0.65 * dim : 0.1);
      c.beginPath(); c.arc(x, y, g.r, 0, Math.PI * 2); c.fill();
      c.lineWidth = 1; c.strokeStyle = lighting.prog.has(f.id) ? '#f87171' : '#3a404c'; c.stroke();
      // intensity ring: a gauge round the fixture, from 12 o'clock
      c.lineWidth = 3; c.strokeStyle = '#262b33';
      c.beginPath(); c.arc(x, y, g.r + 3.5, 0, Math.PI * 2); c.stroke();
      if (dim > 0.004) { c.strokeStyle = '#eef0f4'; c.beginPath(); c.arc(x, y, g.r + 3.5, -Math.PI / 2, -Math.PI / 2 + dim * Math.PI * 2); c.stroke(); }
      if (v._off) { // disabled in Patch: a red cross through it
        c.lineWidth = 2; c.strokeStyle = '#ef4444'; c.beginPath(); c.moveTo(x - g.r, y - g.r); c.lineTo(x + g.r, y + g.r); c.moveTo(x + g.r, y - g.r); c.lineTo(x - g.r, y + g.r); c.stroke();
      }
      if (v._park !== undefined) { // parked: an amber square round it, and a P
        c.lineWidth = 2; c.strokeStyle = '#f59e0b'; c.strokeRect(x - g.r - 5, y - g.r - 5, (g.r + 5) * 2, (g.r + 5) * 2);
        c.fillStyle = '#f59e0b'; c.font = '700 9px system-ui'; c.textAlign = 'center'; c.fillText('P', x + g.r + 5, y - g.r - 6);
      }
      if (sel.includes(f.id)) { c.lineWidth = 2; c.strokeStyle = '#facc15'; c.beginPath(); c.arc(x, y, g.r + 7.5, 0, Math.PI * 2); c.stroke(); }
      c.lineWidth = 1;
      const lum = (dim > 0.004 ? 0.35 + 0.65 * dim : 0.1) * (0.3 * col.r + 0.59 * col.g + 0.11 * col.b);
      if (inf.params.pan || inf.params.tilt) { // pan/tilt indicator
        const pan = ((v.pan ?? 0.5) - 0.5) * 2 * Math.PI * ((inf.profile && inf.profile.panRange) || 540) / 360;
        const len = g.r * (0.3 + 1.2 * (v.tilt ?? 0.5));
        c.lineWidth = 2; c.strokeStyle = lum > 0.55 ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.75)'; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.sin(pan) * len, y - Math.cos(pan) * len); c.stroke();
      }
      c.lineWidth = 1;
      c.fillStyle = lum > 0.55 ? '#000' : '#e7e9ee';
      c.font = `600 ${Math.max(9, g.r * 0.7)}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(f.fid ?? ''), x, y + 0.5);
      c.textBaseline = 'alphabetic';
      if (ui.labels) {
        // name and level under the fixture, kept clear of its neighbours on the same row
        let room = 150;
        for (const [o, ox, oy] of pts) if (o !== f && Math.abs(oy - y) < g.r * 2.5) room = Math.min(room, Math.abs(ox - x) - 6);
        room = Math.max(g.r * 2, room);
        const pctT = Math.round(dim * 100) + '%';
        c.font = '600 10px system-ui'; const pw = c.measureText(pctT).width;
        c.font = '11px system-ui';
        let name = fixtureName(f), nw = c.measureText(name).width;
        const avail = room - pw - 5;
        if (avail < 18) { name = ''; nw = 0; }
        else if (nw > avail) { while (name.length > 1 && c.measureText(name + '…').width > avail) name = name.slice(0, -1); name += '…'; nw = c.measureText(name).width; }
        const total = nw + (name ? 5 : 0) + pw, x0 = x - total / 2, ty = y + g.r + 19;
        c.textAlign = 'left';
        if (name) { c.fillStyle = '#c9ced8'; c.fillText(name, x0, ty); }
        c.font = '600 10px system-ui'; c.fillStyle = dim > 0.004 ? '#eef0f4' : '#5b6270';
        c.fillText(pctT, x0 + nw + (name ? 5 : 0), ty);
        c.textAlign = 'center';
      }
    }
    if (ui.plotDrag && ui.plotDrag.kind === 'rubber') {
      const d = ui.plotDrag; c.strokeStyle = '#facc15'; c.setLineDash([3, 3]);
      c.strokeRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0)); c.setLineDash([]);
    }
  }
  function plotHit(x, y) {
    const g = plotGeom();
    let best = null, bd = g.r + 4;
    for (const f of L().fixtures) { const [fx, fy] = plotXY(f, g); const d = Math.hypot(fx - x, fy - y); if (d < bd) { bd = d; best = f; } }
    return best;
  }
  function plotEvents() {
    const pos = (e) => { const r = plotCanvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    plotCanvas.addEventListener('pointerdown', (e) => {
      const [x, y] = pos(e);
      const f = plotHit(x, y);
      plotCanvas.setPointerCapture(e.pointerId);
      if (f) {
        if (ui.arrange) {
          if (!lighting.selection.includes(f.id)) lighting.select([f.id], e.shiftKey ? 'add' : 'set');
          ui.plotDrag = { kind: 'move', x0: x, y0: y, start: lighting.selection.map((id) => { const fx = lighting.fixture(id); return [fx, fx.x, fx.y]; }) };
        } else lighting.select([f.id], 'toggle'); // like a console: clicks build up the selection
        ui.stepIdx = -1;
      } else ui.plotDrag = { kind: 'rubber', x0: x, y0: y, x1: x, y1: y, remove: e.altKey };
      requestPlot();
    });
    plotCanvas.addEventListener('pointermove', (e) => {
      const d = ui.plotDrag; if (!d) return;
      const [x, y] = pos(e); const g = plotGeom();
      if (d.kind === 'rubber') { d.x1 = x; d.y1 = y; }
      else if (d.kind === 'move') {
        const dx = (x - d.x0) / (g.W - 2 * g.pad), dy = (y - d.y0) / (g.H - 2 * g.pad);
        for (const [fx, sx, sy] of d.start) { fx.x = Math.max(0, Math.min(1, sx + dx)); fx.y = Math.max(0, Math.min(1, sy + dy)); }
        d.moved = true;
      }
      requestPlot();
    });
    plotCanvas.addEventListener('dblclick', (e) => { // double-click a fixture: select just that one
      if (ui.arrange) return;
      const [x, y] = pos(e); const f = plotHit(x, y);
      if (f) { lighting.select([f.id]); ui.stepIdx = -1; }
    });
    plotCanvas.addEventListener('pointerup', () => {
      const d = ui.plotDrag; ui.plotDrag = null;
      if (d && d.kind === 'rubber') {
        const g = plotGeom();
        const [xa, xb] = [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)], [ya, yb] = [Math.min(d.y0, d.y1), Math.max(d.y0, d.y1)];
        if (xb - xa >= 3 || yb - ya >= 3) { // a box adds what's inside it (Alt: takes it out); a click on empty space does nothing
          const hit = L().fixtures.filter((f) => { const [fx, fy] = plotXY(f, g); return fx >= xa && fx <= xb && fy >= ya && fy <= yb; })
            .sort((a, b) => a.x - b.x || a.y - b.y).map((f) => f.id);
          if (d.remove) lighting.select(lighting.selection.filter((id) => !hit.includes(id)));
          else lighting.select(hit, 'add');
        }
      }
      if (d && d.kind === 'move' && d.moved) markDirty();
      requestPlot();
    });
  }

  // ---------- programmer ----------
  function renderGroupBar() {
    const bar = $('#grpBar'); if (!bar) return;
    bar.innerHTML = '';
    bar.appendChild(btn('All', (e) => { ui.lastGroup = null; ui.filterStack = []; ui.stepBase = null; lighting.select(L().fixtures.map((f) => f.id), e.shiftKey ? 'add' : 'set'); }));
    for (const gr of L().groups) {
      const b = btn(gr.name, (e) => { ui.lastGroup = gr.id; ui.stepIdx = -1; ui.filterStack = []; ui.stepBase = null; lighting.select([...gr.fixtures], e.shiftKey || e.metaKey ? 'add' : 'set'); });
      b.title = `${gr.fixtures.length} fixtures · shift-click to add`;
      if (gr.fixtures.length && gr.fixtures.every((f) => lighting.selection.includes(f)) && gr.fixtures.length === lighting.selection.length) b.classList.add('on');
      bar.appendChild(b);
    }
    if (!L().groups.length) bar.appendChild(el('<span class="help">Make groups on the Patch tab.</span>'));
  }
  function renderSelBar() {
    renderFilterBar();
    const ec = editCue();
    for (const b of [$('#progUpdate'), $('#palUpdate')]) if (b) { b.classList.toggle('hidden', !ec); if (ec) { b.textContent = `Update ${ec.number || ''} “${ec.name}”`.replace('  ', ' '); } }
    const s = $('#selInfo'); if (s) s.textContent = selectionText() + (lighting.prog.size ? ` · programmer: ${lighting.prog.size} fixture${lighting.prog.size === 1 ? '' : 's'}` : '');
    for (const bl of [$('#progBlind'), $('#palBlind')]) if (bl) { bl.classList.toggle('on', lighting.blind); bl.textContent = lighting.blind ? 'Blind ON' : 'Blind'; }
    const dm = $('#progDmx'); if (dm) { const on = !!state.settings.dmxEnabled; dm.classList.toggle('live', on); dm.textContent = on ? 'DMX: LIVE' : 'DMX: OFF'; }
    const bo = $('#progBlackout'); if (bo) bo.classList.toggle('danger', lighting.blackout);
    for (const pk of [$('#progPark'), $('#palPark')]) if (pk) { const n = lighting.park.size; pk.classList.toggle('on', n > 0); pk.textContent = n ? `Parked (${n})…` : 'Park…'; }
    const ar = $('#plotArrange'); if (ar) ar.classList.toggle('on', ui.arrange);
    const lb = $('#plotLabels'); if (lb) lb.classList.toggle('on', ui.labels);
  }
  // ---------- selection filters (odd, even, left, right…) on whatever is selected ----------
  const FILTERS = [['odd', 'Odd'], ['even', 'Even'], ['third', '1 in 3'], ['left', 'Left'], ['right', 'Right'], ['upstage', 'Up'], ['downstage', 'Down'], ['outside', 'Outside'], ['inside', 'Inside'], ['first', '1st half'], ['second', '2nd half']];
  const FILTER_LABEL = Object.fromEntries(FILTERS);
  function selFilter(kind) {
    if (kind === 'back') {
      if (!ui.filterStack || !ui.filterStack.length) return false;
      const prev = ui.filterStack.pop();
      ui.stepBase = ui.filterStack.length ? prev : null; ui.stepIdx = -1;
      lighting.select(prev);
      return true;
    }
    if (kind === 'invert') {
      // the other fixtures of the same kinds (or of the last group picked)
      const sel = lighting.selection;
      const pool = ui.filterStack && ui.filterStack.length ? ui.filterStack[0] : ui.lastGroup ? (lighting.group(ui.lastGroup) || {}).fixtures || [] : (() => { const types = new Set(sel.map((id) => { const f = L().fixtures.find((x) => x.id === id); return f && f.profile + '|' + f.mode; })); return L().fixtures.filter((f) => !sel.length || types.has(f.profile + '|' + f.mode)).map((f) => f.id); })();
      const out = pool.filter((id) => !sel.includes(id));
      if (!out.length) { toast('Nothing to swap to'); return false; }
      ui.filterStack = ui.filterStack || []; ui.filterStack.push(sel.slice());
      ui.stepBase = out; ui.stepIdx = -1;
      lighting.select(out);
      return true;
    }
    if (!FILTER_LABEL[kind]) return false;
    const sel = lighting.selection.slice();
    if (sel.length < 2) { toast('Select two or more fixtures first'); return false; }
    const out = lighting.filterFixtures(sel, kind);
    if (!out.length) { toast(`No fixtures left after “${FILTER_LABEL[kind]}”`); return false; }
    ui.filterStack = ui.filterStack || []; ui.filterStack.push(sel);
    if (ui.filterStack.length > 20) ui.filterStack.shift();
    ui.stepBase = out; ui.stepIdx = -1;
    lighting.select(out);
    return true;
  }
  function renderFilterBar() {
    const bar = $('#selFilters'); if (!bar) return;
    const n = lighting.selection.length, back = !!(ui.filterStack && ui.filterStack.length);
    if (bar._key === n + '|' + back) return;
    bar._key = n + '|' + back;
    bar.innerHTML = '';
    bar.appendChild(el('<span class="self-h">Filter</span>'));
    for (const [k, label] of FILTERS) { const b = btn(label, () => selFilter(k)); b.dataset.filter = k; b.disabled = n < 2; bar.appendChild(b); }
    const inv = btn('Invert', () => selFilter('invert')); inv.dataset.filter = 'invert'; inv.title = 'Select the other fixtures of the same type (or of the group you picked)'; bar.appendChild(inv);
    const bk = btn('↩', () => selFilter('back')); bk.dataset.filter = 'back'; bk.title = 'Back to the selection before the last filter'; bk.disabled = !back; bar.appendChild(bk);
  }
  function stepSel(dir) {
    const base = ui.stepBase && ui.stepBase.length ? ui.stepBase : ui.lastGroup ? (lighting.group(ui.lastGroup) || {}).fixtures || [] : L().fixtures.map((f) => f.id);
    if (!base.length) return;
    ui.stepIdx = ui.stepIdx < 0 ? (dir > 0 ? 0 : base.length - 1) : (ui.stepIdx + dir + base.length) % base.length;
    lighting.select([base[ui.stepIdx]]);
  }
  function renderProgrammer() {
    renderGroupBar(); renderSelBar();
    for (const b of document.querySelectorAll('#featTabs [data-feat]')) b.classList.toggle('on', b.dataset.feat === ui.feat);
    const p = $('#featPanel'); if (!p) return;
    p.innerHTML = '';
    if (!L().fixtures.length) { p.appendChild(el('<div class="help">Patch some fixtures first (Patch tab).</div>')); return; }
    sessionBanner(p);
    if (!lighting.selection.length && ui.feat !== 'fx') p.appendChild(el('<div class="help warnline">Select fixtures on the plot or with the group buttons.</div>'));
    ({ intensity: panelIntensity, colour: panelColour, position: panelPosition, beam: panelBeam, fx: panelFx, raw: panelRaw }[ui.feat] || panelIntensity)(p);
  }
  function paletteStrip(p, kind) {
    const pals = L().palettes.filter((x) => x.kind === kind);
    const wrap = el(`<div class="pstrip"><div class="pstrip-h">${KIND_LABEL[kind]} palettes</div><div class="tiles small"></div></div>`);
    const tiles = wrap.querySelector('.tiles');
    for (const pal of pals) tiles.appendChild(paletteTile(pal, () => { lighting.progPalette(pal); }));
    const rec = btn('+ Record', () => recordPaletteDialog(kind)); rec.className = 'tile add';
    tiles.appendChild(rec);
    p.appendChild(wrap);
  }
  function paletteTile(pal, onclick) {
    const sw = lighting.paletteSwatch(pal);
    const t = el(`<button class="tile" title="${esc(pal.name)}"><span class="tnum">${esc(pal.number ?? '')}</span>${sw ? `<span class="tsw" style="background:${sw}"></span>` : ''}<span class="tname">${esc(pal.name)}</span></button>`);
    t.onclick = onclick;
    const used = lighting.selection.some((fid) => { const s = lighting.prog.get(fid); return s && s['@' + pal.kind] && s['@' + pal.kind].p === pal.id; });
    if (used) t.classList.add('on');
    return t;
  }
  function releaseBtn(feature) { return btn('Release ' + feature, () => lighting.progRelease(lighting.selection, feature), 'ghost'); }

  function panelIntensity(p) {
    const v = firstValue('dimmer');
    p.appendChild(slider('Intensity', v ?? 0, (x) => lighting.progSet({ dimmer: x }), { active: inProg('dimmer') }));
    const row = el('<div class="btnrow"></div>');
    for (const lv of [0, 10, 25, 50, 75, 100]) row.appendChild(btn(lv === 0 ? 'Out' : lv === 100 ? 'Full' : lv + '%', () => lighting.progSet({ dimmer: lv / 100 })));
    row.appendChild(btn('Locate', () => lighting.locate()));
    row.appendChild(releaseBtn('intensity'));
    p.appendChild(row);
    paletteStrip(p, 'intensity');
  }

  // colour
  function panelColour(p) {
    const infs = selInfos();
    const box = el('<div class="colourbox"><canvas width="300" height="150" class="hs"></canvas><div class="cside"><div class="cnow"></div><input class="chex" placeholder="#rrggbb"></div></div>');
    const cv = box.querySelector('canvas'), cx = cv.getContext('2d');
    for (let x = 0; x < 300; x++) for (let y = 0; y < 150; y += 3) { const c = F.hsvToRgb(x / 300, 1 - y / 150, 1); cx.fillStyle = F.rgbToHex(c); cx.fillRect(x, y, 1, 3); }
    const hexIn = box.querySelector('.chex'), now = box.querySelector('.cnow');
    const cur = lighting.selection.map((f) => lighting.progHex.get(f)).find(Boolean) || '';
    hexIn.value = cur; now.style.background = cur || 'transparent';
    const apply = (hex) => { hexIn.value = hex; now.style.background = hex; lighting.progColour(hex); };
    let down = false;
    const pick = (e) => { const r = cv.getBoundingClientRect(); const x = Math.max(0, Math.min(299, (e.clientX - r.left) * (300 / r.width))), y = Math.max(0, Math.min(149, (e.clientY - r.top) * (150 / r.height))); apply(F.rgbToHex(F.hsvToRgb(x / 300, 1 - y / 150, 1))); };
    cv.onpointerdown = (e) => { down = true; cv.setPointerCapture(e.pointerId); pick(e); };
    cv.onpointermove = (e) => { if (down) pick(e); };
    cv.onpointerup = () => { down = false; };
    hexIn.onchange = () => { if (F.hexToRgb(hexIn.value)) apply(hexIn.value.startsWith('#') ? hexIn.value : '#' + hexIn.value); };
    p.appendChild(box);
    const sw = el('<div class="swatches big"></div>');
    for (const [name, hex] of SWATCHES) { const s = el(`<div class="swatch" title="${name}" style="background:${hex}"></div>`); s.onclick = () => apply(hex); sw.appendChild(s); }
    p.appendChild(sw);
    // colour wheel slots of the first selected wheel fixture
    const wheelInf = infs.find((i) => i.params.colorwheel);
    if (wheelInf) {
      const caps = (wheelInf.caps.colorwheel || []).filter((c) => c.color || c.kind === 'open' || /open|white/i.test(c.label));
      if (caps.length) {
        const row = el('<div class="btnrow wrap"><span class="tb-label">Colour wheel:</span></div>');
        for (const c of caps.slice(0, 40)) { const b = btn(c.label, () => lighting.progSetEach((inf) => (inf.profile === wheelInf.profile && inf.mode === wheelInf.mode ? { colorwheel: F.slotValue(c) } : null))); if (c.color) b.style.borderLeft = `6px solid ${c.color}`; row.appendChild(b); }
        p.appendChild(row);
      }
    }
    // individual colour channels present in the selection
    const attrs = F.FEATURES.colour.filter((a) => !['colorwheel', 'colorwheel2', 'colormacro'].includes(a) && infs.some((i) => i.params[a]));
    if (attrs.length) {
      const grid = el('<div class="sgrid"></div>');
      for (const a of attrs) grid.appendChild(slider(F.ATTR_LABEL[a], firstValue(a), (x) => lighting.progSet({ [a]: x }), { active: inProg(a) }));
      p.appendChild(grid);
    }
    p.appendChild(el('<div class="btnrow"></div>')).appendChild(releaseBtn('colour'));
    paletteStrip(p, 'colour');
  }

  // position
  function panelPosition(p) {
    const infs = selInfos().filter((i) => i.params.pan || i.params.tilt);
    if (!infs.length) { p.appendChild(el('<div class="help">No moving fixtures selected.</div>')); paletteStrip(p, 'position'); return; }
    const pad = el('<div class="xypad"><canvas width="260" height="200"></canvas><div class="xyhelp">Drag to move the selection. Pan ↔ · Tilt ↕</div></div>');
    const cv = pad.querySelector('canvas'), cx = cv.getContext('2d');
    const draw = () => {
      cx.fillStyle = '#0d0f12'; cx.fillRect(0, 0, 260, 200);
      cx.strokeStyle = '#2a2f38'; for (let i = 1; i < 4; i++) { cx.beginPath(); cx.moveTo(i * 65, 0); cx.lineTo(i * 65, 200); cx.stroke(); cx.beginPath(); cx.moveTo(0, i * 50); cx.lineTo(260, i * 50); cx.stroke(); }
      for (const fid of lighting.selection) {
        const inf = lighting.info.get(fid); if (!inf || !(inf.params.pan || inf.params.tilt)) continue;
        const pv = lighting.progValue(fid, 'pan') ?? lighting.outputValue(fid, 'pan') ?? 0.5, tv = lighting.progValue(fid, 'tilt') ?? lighting.outputValue(fid, 'tilt') ?? 0.5;
        cx.fillStyle = '#facc15'; cx.beginPath(); cx.arc(pv * 260, (1 - tv) * 200, 4, 0, Math.PI * 2); cx.fill();
      }
    };
    draw();
    let drag = null;
    cv.onpointerdown = (e) => {
      cv.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, base: new Map(lighting.selection.map((fid) => [fid, [lighting.progValue(fid, 'pan') ?? lighting.outputValue(fid, 'pan') ?? 0.5, lighting.progValue(fid, 'tilt') ?? lighting.outputValue(fid, 'tilt') ?? 0.5]])) };
    };
    cv.onpointermove = (e) => {
      if (!drag) return;
      const fine = e.altKey ? 0.15 : 1;
      const dx = ((e.clientX - drag.x) / 260) * fine, dy = (-(e.clientY - drag.y) / 200) * fine;
      lighting.progSetEach((inf) => { const b = drag.base.get(inf.fix.id); return b ? { pan: F.clamp01(b[0] + dx), tilt: F.clamp01(b[1] + dy) } : null; });
      draw();
    };
    cv.onpointerup = () => { drag = null; renderProgrammer(); };
    p.appendChild(pad);
    const grid = el('<div class="sgrid"></div>');
    grid.appendChild(slider('Pan', firstValue('pan'), (x) => lighting.progSet({ pan: x }), { active: inProg('pan'), fmt: (x) => Math.round((x - 0.5) * ((infs[0].profile && infs[0].profile.panRange) || 540)) + '°' }));
    grid.appendChild(slider('Tilt', firstValue('tilt'), (x) => lighting.progSet({ tilt: x }), { active: inProg('tilt'), fmt: (x) => Math.round((x - 0.5) * ((infs[0].profile && infs[0].profile.tiltRange) || 270)) + '°' }));
    // fan: spread pan (or tilt) across the selection order around each fixture's current value
    let fanBase = null;
    const fan = (attr) => slider('Fan ' + attr, 0.5, (x) => {
      if (!fanBase) fanBase = new Map(lighting.selection.map((fid) => [fid, lighting.progValue(fid, attr) ?? lighting.outputValue(fid, attr) ?? 0.5]));
      const amt = (x - 0.5) * 0.6;
      lighting.progSetEach((inf, i, n) => { const b = fanBase.get(inf.fix.id); return b === undefined ? null : { [attr]: F.clamp01(b + amt * (n > 1 ? i / (n - 1) - 0.5 : 0) * 2) }; });
      draw();
    }, { fmt: (x) => Math.round((x - 0.5) * 200) + '', onstart: () => { fanBase = null; } });
    grid.appendChild(fan('pan')); grid.appendChild(fan('tilt'));
    p.appendChild(grid);
    const row = el('<div class="btnrow"></div>');
    row.append(btn('Centre', () => { lighting.progSet({ pan: 0.5, tilt: 0.5 }); draw(); }), btn('Flip pan', () => { lighting.progSetEach((inf) => { const v = lighting.progValue(inf.fix.id, 'pan') ?? lighting.outputValue(inf.fix.id, 'pan') ?? 0.5; const half = 180 / ((inf.profile && inf.profile.panRange) || 540); return { pan: F.clamp01(v + (v > 0.5 ? -half : half)) }; }); draw(); }), releaseBtn('position'));
    p.appendChild(row);
    paletteStrip(p, 'position');
  }

  // beam
  function panelBeam(p) {
    const infs = selInfos();
    const attrs = F.FEATURES.beam.filter((a) => infs.some((i) => i.params[a]));
    if (!attrs.length) p.appendChild(el('<div class="help">No beam attributes on the selected fixtures.</div>'));
    for (const a of attrs) {
      const ref = infs.find((i) => i.params[a]);
      const caps = (ref.caps[a] || []).filter((c) => c.label && c.max - c.min < 200);
      const sec = el(`<div class="bsec"><div class="bsec-h">${esc(F.ATTR_LABEL[a])}</div></div>`);
      sec.appendChild(slider('', firstValue(a), (x) => lighting.progSet({ [a]: x }), { active: inProg(a), max: 255, fmt: (x) => { const c = F.capAt(ref, a, x / 1); return `${Math.round(x * 255)}${c ? ' · ' + c.label : ''}`; } }));
      if (caps.length && caps.length <= 48 && ['gobo', 'gobo2', 'prism', 'shutter', 'frost', 'goborot', 'prismrot', 'iris'].includes(a)) {
        const row = el('<div class="btnrow wrap caps"></div>');
        const seen = new Set();
        for (const c of caps) {
          if (seen.has(c.label) || /shake|cycle|random|reverse/i.test(c.label) && a.startsWith('gobo') && !a.endsWith('rot')) continue;
          seen.add(c.label);
          row.appendChild(btn(c.label, () => lighting.progSetEach((inf) => (inf.profile === ref.profile && inf.mode === ref.mode ? { [a]: F.slotValue(c) } : inf.params[a] && a === 'shutter' && c.kind ? (() => { const m = (inf.caps.shutter || []).find((x) => x.kind === c.kind); return m ? { shutter: F.slotValue(m) } : null; })() : null))));
        }
        sec.appendChild(row);
      }
      p.appendChild(sec);
    }
    p.appendChild(el('<div class="btnrow"></div>')).appendChild(releaseBtn('beam'));
    paletteStrip(p, 'beam');
  }

  // FX
  function panelFx(p) {
    p.appendChild(el('<div class="help">Pick an effect to run it on the selected fixtures, in selection order (the order you clicked them, or the group’s order). Adjust it, then record it into a cue like any other value.</div>'));
    const over = ui.fxOver;
    fxOverrides(p);
    for (const kind of ['intensity', 'position', 'colour', 'beam']) {
      const list = L().fx.filter((x) => x.kind === kind);
      if (!list.length) continue;
      const sec = el(`<div class="bsec"><div class="bsec-h">${KIND_LABEL[kind]} FX</div><div class="tiles small"></div></div>`);
      const tiles = sec.querySelector('.tiles');
      for (const fx of list) {
        const running = lighting.selection.some((fid) => { const r = lighting.progFx.get(fid + '|' + kind); return r && r.ref.fx === fx.id; });
        const t = el(`<button class="tile ${running ? 'on' : ''}"><span class="tname">${esc(fx.name)}</span></button>`);
        t.onclick = () => { if (!lighting.selection.length) { log('Select fixtures first'); return; } lighting.progFxApply(fx.id, ui.fxOver); };
        tiles.appendChild(t);
      }
      const stop = btn('Stop', () => lighting.progFxStop(kind)); stop.className = 'tile add';
      tiles.appendChild(stop);
      p.appendChild(sec);
    }
    p.appendChild(el('<div class="help">Edit the FX themselves on the Palettes &amp; FX tab.</div>'));
  }

  // raw channels
  function panelRaw(p) {
    const infs = selInfos();
    if (!infs.length) return;
    const attrs = F.ALL_ATTRS.filter((a) => infs.some((i) => F.hasAttr(i, a)));
    p.appendChild(el('<div class="help">Every attribute on the selected fixtures (0–255). Values go to all selected fixtures that have the attribute.</div>'));
    const grid = el('<div class="sgrid"></div>');
    for (const a of attrs) {
      const ref = infs.find((i) => F.hasAttr(i, a));
      grid.appendChild(slider(F.ATTR_LABEL[a] || a, firstValue(a), (x) => lighting.progSet({ [a]: x }), { active: inProg(a), max: 255, fmt: (x) => { const c = F.capAt(ref, a, x); return `${Math.round(x * 255)}${c ? ' · ' + c.label : ''}`; } }));
    }
    p.appendChild(grid);
    p.appendChild(el('<div class="btnrow"></div>')).appendChild(releaseBtn('control'));
  }

  // ---------- record ----------
  function selectedLightCue() { const f = state.selectedId && findCue(state.selectedId); return f && f.cue.type === 'light' ? f.cue : null; }
  // Record: a new cue in any cue list (after the selected cue, or at the start / end), into the current
  // timeline, over an existing light cue (merge or replace), or into the Looks library to reuse.
  function topOf(id) { const f = id && findCue(id); return f ? (f.parent || f.cue) : null; }
  function listOfCue(cue) { return state.show.lists.find((L) => L.cues.includes(cue)) || null; }
  function lightCueOptions(selId) {
    return state.show.lists.map((Lst) => {
      const opts = [];
      walk(Lst.cues, (c) => { if (c.type === 'light') opts.push(`<option value="${c.id}" ${c.id === selId ? 'selected' : ''}>${esc((c.number ? c.number + ' · ' : '') + (c.name || 'Light cue'))}</option>`); });
      return opts.length ? `<optgroup label="${esc(Lst.name)}">${opts.join('')}</optgroup>` : '';
    }).join('');
  }
  function recordCueDialog(opts = {}) {
    if (!lighting.prog.size && !lighting.progFx.size) { alert('The programmer is empty – set some values first.'); return; }
    const existing = editCue() || selectedLightCue();
    const owner = window.Timeline && Timeline.ownerId ? findCue(Timeline.ownerId) : null;
    const group = owner && owner.cue.type === 'group' ? owner.cue : null;
    const tl = window.Timeline && Timeline._tl;
    const live = group ? engine.liveInstance(group.id) : null;
    const tlTime = live ? live.position() : tl && tl.cursor !== null ? tl.cursor : null;
    const nLights = allCues().filter((c) => c.type === 'light').length;
    const anyLight = nLights > 0;
    const selTop = topOf(state.selectedId);
    const curList = activeList();
    openModal(`<h2>Record light cue</h2>
      <div class="row2"><div class="field"><label>Name</label><input id="rcName" value="${esc(opts.name || 'Look ' + (nLights + 1))}"></div><div class="field"><label>Fade (s)</label><input id="rcFade" type="number" step="0.1" value="2"></div></div>
      <div class="check"><input type="checkbox" id="rcBlock"><label for="rcBlock">Block – everything not in this cue goes to its default (blackout for intensity)</label></div>
      <div class="check"><input type="checkbox" id="rcSel"><label for="rcSel">Only record the selected fixtures</label></div>
      <div class="rc-where">
        <label class="rc-opt"><input type="radio" name="rcTo" value="new" checked><span><b>New cue</b> in
          <select id="rcList">${state.show.lists.map((Lst) => `<option value="${Lst.id}" ${Lst === curList ? 'selected' : ''}>${esc(Lst.name)}</option>`).join('')}</select>
          <select id="rcPos"><option value="after">after the selected cue</option><option value="end">at the end</option><option value="start">at the start</option></select></span></label>
        ${group ? `<label class="rc-opt"><input type="radio" name="rcTo" value="tl"><span><b>In timeline</b> ${esc(group.number || group.name)} at ${tlTime !== null ? fmtT(tlTime) : '0:00.0'}</span></label>` : ''}
        ${anyLight ? `<label class="rc-opt"><input type="radio" name="rcTo" value="update"><span><b>Update</b> <select id="rcCue">${lightCueOptions(existing && existing.id)}</select>
          <select id="rcHow"><option value="merge">merge the programmer in</option><option value="replace">replace it</option></select></span></label>` : ''}
        <label class="rc-opt"><input type="radio" name="rcTo" value="look"><span><b>Looks library</b> – store it to reuse (from the Palettes &amp; FX page)</span></label>
      </div>
      <div class="modal-actions"><button id="rcCancel">Cancel</button><button id="rcOk" class="primary">Record</button></div>`, (root) => {
      const data = () => {
        const d = lighting.progToLight($('#rcSel', root).checked);
        return { ...emptyLight(), ...d, fade: Number($('#rcFade', root).value) || 0, block: $('#rcBlock', root).checked };
      };
      const to = () => (root.querySelector('input[name="rcTo"]:checked') || {}).value;
      const pick = (v) => { const r = root.querySelector(`input[name="rcTo"][value="${v}"]`); if (r) r.checked = true; };
      for (const id of ['rcList', 'rcPos']) $('#' + id, root).addEventListener('change', () => pick('new'));
      for (const id of ['rcCue', 'rcHow']) { const x = $('#' + id, root); if (x) x.addEventListener('change', () => pick('update')); }
      if (opts.to) pick(opts.to);
      else if (editCue() && $('#rcCue', root)) { $('#rcCue', root).value = editCue().id; pick('update'); }
      // "after the selected cue" only makes sense in the list the selected cue is in
      const syncPos = () => { const Lst = listById($('#rcList', root).value); const ok = selTop && Lst && Lst.cues.includes(selTop); const p = $('#rcPos', root); p.options[0].disabled = !ok; if (!ok && p.value === 'after') p.value = 'end'; };
      $('#rcList', root).addEventListener('change', syncPos); syncPos();
      $('#rcCancel', root).onclick = closeModal;
      $('#rcName', root).select();
      $('#rcOk', root).onclick = () => {
        const name = $('#rcName', root).value || 'Look';
        const where = to();
        if (where === 'new') {
          const Lst = listById($('#rcList', root).value) || curList;
          const cue = makeCue('light', { name, light: data() });
          const pos = $('#rcPos', root).value;
          const i = pos === 'start' ? 0 : pos === 'after' && selTop && Lst.cues.includes(selTop) ? Lst.cues.indexOf(selTop) + 1 : Lst.cues.length;
          Lst.cues.splice(i, 0, cue);
          markDirty();
          if (Lst === activeList()) select(cue.id); else renderAll();
          closeModal(); log(`Recorded light cue “${cue.name}” in ${Lst.name}`); toast(`Recorded “${cue.name}” in ${Lst.name}`);
        } else if (where === 'tl' && group) {
          const cue = makeCue('light', { name, light: data(), preWait: Math.max(0, Math.round((tlTime || 0) * 100) / 100) });
          group.children.push(cue);
          const master = ShowEngine.findMasterCue(group, resolvePath);
          group.children.sort((a, b) => (a === master ? -1 : b === master ? 1 : (a.atAudioEnd ? 1e9 : Number(a.preWait) || 0) - (b.atAudioEnd ? 1e9 : Number(b.preWait) || 0)));
          state.collapsed.delete(group.id); markDirty(); select(cue.id); closeModal();
          log(`Recorded “${cue.name}” at ${fmtT(cue.preWait)} in ${group.number || group.name}`); toast(`Recorded “${cue.name}” at ${fmtT(cue.preWait)} in ${group.number || group.name}`);
        } else if (where === 'update') {
          const f = findCue($('#rcCue', root).value); if (!f) return;
          const c = f.cue, d = data(), merge = $('#rcHow', root).value === 'merge'; c.light = c.light || emptyLight();
          if (merge) lighting.mergeLight(c.light, d);
          else c.light = { ...c.light, groups: d.groups, fixtures: d.fixtures, fx: d.fx };
          markDirty(); closeModal(); renderList(); renderInspector();
          const how = merge ? 'Updated' : 'Replaced';
          log(`${how} “${c.name}”`); toast(`${how} “${c.name}”`);
        } else if (where === 'look') {
          const look = { id: nid('look'), number: (L().looks.reduce((m, x) => Math.max(m, Number(x.number) || 0), 0) + 1), name, light: data() };
          L().looks.push(look); markDirty(); closeModal();
          if (ui.tab === 'palettes') renderPalCols();
          log(`Stored look “${name}”`); toast(`Stored “${name}” in the Looks library`);
        }
      };
    });
  }
  // Record without the dialog (Stream Deck / OSC): update the cue being edited, else a new cue after
  // the selected one in the list on screen.
  function quickRecord(opts = {}) {
    if (!lighting.prog.size && !lighting.progFx.size) { log('Record: the programmer is empty', 'err'); return null; }
    if (editCue() && !opts.forceNew) { updateEditCue('merge'); return editCue(); }
    const nLights = allCues().filter((c) => c.type === 'light').length;
    const cue = makeCue('light', { name: opts.name || 'Look ' + (nLights + 1), light: { ...emptyLight(), ...lighting.progToLight(false), fade: Number.isFinite(Number(opts.fade)) && opts.fade !== '' && opts.fade !== undefined ? Number(opts.fade) : 2 } });
    const Lst = activeList(), sel = topOf(state.selectedId);
    const i = sel && Lst.cues.includes(sel) ? Lst.cues.indexOf(sel) + 1 : Lst.cues.length;
    Lst.cues.splice(i, 0, cue); markDirty(); select(cue.id);
    log(`Recorded light cue “${cue.name}”`); toast(`Recorded “${cue.name}”`);
    return cue;
  }
  // Update the cue being edited, or the selected light cue, with the programmer (merge)
  function quickUpdate() {
    if (!lighting.prog.size && !lighting.progFx.size) { log('Update: the programmer is empty', 'err'); return; }
    if (editCue()) { updateEditCue('merge'); return; }
    const c = selectedLightCue(); if (!c) { log('Update: no light cue is being edited or selected', 'err'); return; }
    ui.editCue = c.id; updateEditCue('merge');
  }
  // ---------- Looks library ----------
  function lookToCue(look) {
    const cue = makeCue('light', { name: look.name, light: JSON.parse(JSON.stringify(look.light)) });
    const sel = topOf(state.selectedId), Lst = activeList();
    const i = sel && Lst.cues.includes(sel) ? Lst.cues.indexOf(sel) + 1 : Lst.cues.length;
    Lst.cues.splice(i, 0, cue); markDirty(); select(cue.id);
    log(`Added look “${look.name}” as a cue`); toast(`Added “${look.name}” to ${Lst.name}`);
  }
  function lookMenu(look) {
    const empty = !lighting.prog.size && !lighting.progFx.size;
    return [
      { header: `Look ${look.number ?? ''} · ${look.name}` },
      { label: 'Load into programmer', action: () => { lighting.progMergeLight(look.light); toast(`Loaded “${look.name}”`); } },
      { label: 'Add to the cue list (after the selected cue)', action: () => lookToCue(look) },
      '-',
      { label: 'Update: merge the programmer in', disabled: empty, action: () => { lighting.mergeLight(look.light, lighting.progToLight(false)); markDirty(); toast(`Updated “${look.name}”`); } },
      { label: 'Replace with the programmer', disabled: empty, action: () => { const d = lighting.progToLight(false); look.light = { ...look.light, groups: d.groups, fixtures: d.fixtures, fx: d.fx }; markDirty(); toast(`Replaced “${look.name}”`); } },
      { label: 'Rename…', action: () => { ui.palEdit = { type: 'look', id: look.id }; renderPalettes(); const n = $('#palSideBody input'); if (n) { n.focus(); n.select(); } } },
      '-',
      { label: 'Delete', danger: true, action: () => { if (!confirm(`Delete look “${look.name}”? Cues made from it keep their own copy.`)) return; L().looks.splice(L().looks.indexOf(look), 1); if (ui.palEdit && ui.palEdit.id === look.id) ui.palEdit = null; markDirty(); renderPalettes(); } }
    ];
  }
  function fmtT(t) { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(1).padStart(4, '0'); }
  function recordPaletteDialog(kind) {
    if (!lighting.prog.size) { alert('The programmer is empty – set some values first.'); return; }
    const pals = L().palettes.filter((x) => x.kind === kind);
    openModal(`<h2>Record ${KIND_LABEL[kind].toLowerCase()} ${kind === 'all' ? '' : 'palette'}</h2>
      <div class="field"><label>Name</label><input id="rpName" value=""></div>
      <div class="help">Records the ${kind === 'all' ? 'programmer values (every attribute)' : KIND_LABEL[kind].toLowerCase() + ' values'} of the ${lighting.selection.length ? 'selected' : 'programmer’s'} fixtures. Cues that use a palette follow it when you update it later.</div>
      ${pals.length ? `<div class="field"><label>…or update an existing one (merge)</label><select id="rpExisting"><option value="">— new palette —</option>${pals.map((x) => `<option value="${x.id}">${esc((x.number ?? '') + ' ' + x.name)}</option>`).join('')}</select></div>` : ''}
      <div class="modal-actions"><button id="rpCancel">Cancel</button><button class="primary" id="rpOk">Record</button></div>`, (root) => {
      const nameIn = $('#rpName', root); nameIn.focus();
      $('#rpCancel', root).onclick = closeModal;
      $('#rpOk', root).onclick = () => {
        const exId = $('#rpExisting', root) ? $('#rpExisting', root).value : '';
        const ex = exId ? lighting.palette(exId) : null;
        const pal = lighting.recordPalette(kind, nameIn.value || (kind === 'colour' && lighting.progHex.size ? 'Colour' : KIND_LABEL[kind]), ex);
        if (!pal) { alert('Nothing to record for that kind of palette.'); return; }
        if (ex && nameIn.value) ex.name = nameIn.value;
        // the selection now uses the palette
        lighting.progPalette(pal, lighting.selection.filter((f) => pal.byFixture[f]));
        markDirty(); closeModal(); if (ex) lighting.refreshPalette(ex.id); renderProgrammer(); if (ui.tab === 'palettes') renderPalettes();
        log(`${ex ? 'Updated' : 'Recorded'} ${KIND_LABEL[kind].toLowerCase()} palette “${pal.name}”`); toast(`${ex ? 'Updated' : 'Recorded'} ${KIND_LABEL[kind].toLowerCase()} palette “${pal.name}”`);
      };
    });
  }

  // ---------- palettes screen ----------
  function renderPalettes() { renderPalCols(); renderPalSide(); }
  function renderPalCols() {
    const root = $('#palCols'); if (!root) return;
    root.innerHTML = '';
    for (const kind of ['intensity', 'colour', 'position', 'beam', 'all']) {
      const col = el(`<div class="palcol"><div class="palcol-h"><span>${KIND_LABEL[kind]}</span></div><div class="tiles"></div></div>`);
      const tiles = col.querySelector('.tiles');
      for (const pal of L().palettes.filter((x) => x.kind === kind).sort((a, b) => (a.number || 0) - (b.number || 0))) {
        const t = paletteTile(pal, (e) => { if (ui.palEditMode || e.altKey) { ui.palEdit = { type: 'pal', id: pal.id }; renderPalettes(); } else { lighting.progPalette(pal); log(`Applied ${pal.name} to ${lighting.selection.length} fixtures`); renderPalettes(); } });
        if (ui.palEdit && ui.palEdit.id === pal.id) t.classList.add('editing');
        tiles.appendChild(t);
      }
      const rec = btn('+ Record', () => recordPaletteDialog(kind)); rec.className = 'tile add'; tiles.appendChild(rec);
      root.appendChild(col);
    }
    const lookcol = el('<div class="palcol"><div class="palcol-h"><span>Looks</span></div><div class="tiles"></div></div>');
    const lt = lookcol.querySelector('.tiles');
    for (const look of [...L().looks].sort((a, b) => (a.number || 0) - (b.number || 0))) {
      const t = el(`<button class="tile look" title="${esc(look.name)} · ${esc(lightSummary(look.light))}. Click to load into the programmer · right-click for more"><span class="tnum">${esc(look.number ?? '')}</span><span class="tname">${esc(look.name)}</span></button>`);
      t.onclick = (e) => { if (ui.palEditMode || e.altKey) { ui.palEdit = { type: 'look', id: look.id }; renderPalettes(); } else { lighting.progMergeLight(look.light); toast(`Loaded “${look.name}”`); } };
      t.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); ContextMenu.show(e.clientX, e.clientY, lookMenu(look)); };
      if (ui.palEdit && ui.palEdit.id === look.id) t.classList.add('editing');
      lt.appendChild(t);
    }
    const addLook = btn('+ Store', () => recordCueDialog({ to: 'look' })); addLook.className = 'tile add'; addLook.title = 'Store the programmer as a look'; lt.appendChild(addLook);
    root.appendChild(lookcol);
    const fxcol = el('<div class="palcol"><div class="palcol-h"><span>FX</span></div><div class="tiles"></div></div>');
    const ft = fxcol.querySelector('.tiles');
    for (const fx of L().fx) {
      const t = el(`<button class="tile"><span class="tnum">${esc(KIND_LABEL[fx.kind].slice(0, 3))}</span><span class="tname">${esc(fx.name)}</span></button>`);
      t.onclick = (e) => { if (ui.palEditMode || e.altKey) { ui.palEdit = { type: 'fx', id: fx.id }; renderPalettes(); } else { if (!lighting.selection.length) { log('Select fixtures first (Programmer tab)'); return; } lighting.progFxApply(fx.id, ui.fxOver); } };
      if (ui.palEdit && ui.palEdit.id === fx.id) t.classList.add('editing');
      ft.appendChild(t);
    }
    const addFx = btn('+ New FX', () => { const fx = { ...window.LightingEngine.defaultFx()[0], id: nid('fx'), name: 'New FX' }; L().fx.push(fx); markDirty(); ui.palEdit = { type: 'fx', id: fx.id }; renderPalettes(); }); addFx.className = 'tile add';
    ft.appendChild(addFx);
    root.appendChild(fxcol);
    $('#palEditToggle').classList.toggle('on', !!ui.palEditMode);
    $('#palSel').textContent = selectionText();
  }
  // Right-hand side of the Palettes & FX page: group tiles, then intensity + FX speed (or the editor
  // for the tile being edited), then the record / clear buttons. Select a group, click palettes, record.
  function renderPalGroups() {
    const root = $('#palGroups'); if (!root) return;
    root.innerHTML = '<div class="palcol-h"><span>Groups</span></div>';
    const tiles = el('<div class="tiles gtiles"></div>');
    const same = (ids) => ids.length && ids.length === lighting.selection.length && ids.every((f) => lighting.selection.includes(f));
    const tile = (name, sub, ids, onSel) => {
      const t = el(`<button class="tile gtile"><span class="tname">${esc(name)}</span><span class="tnum">${esc(sub)}</span></button>`);
      t.title = 'Click to select · shift-click to add to the selection';
      if (same(ids)) t.classList.add('on');
      t.onclick = (e) => { onSel(); lighting.select(ids, e.shiftKey || e.metaKey || e.ctrlKey ? 'add' : 'set'); };
      tiles.appendChild(t);
    };
    tile('All', `${L().fixtures.length}`, L().fixtures.map((f) => f.id), () => { ui.lastGroup = null; ui.filterStack = []; ui.stepBase = null; });
    for (const gr of L().groups) tile(gr.name, `${gr.fixtures.length}`, [...gr.fixtures], () => { ui.lastGroup = gr.id; ui.stepIdx = -1; ui.filterStack = []; ui.stepBase = null; });
    const none = btn('Deselect', () => lighting.select([])); none.className = 'tile add'; tiles.appendChild(none);
    root.appendChild(tiles);
    if (!L().groups.length) root.appendChild(el('<div class="help">Make groups on the Patch tab (or Auto-create).</div>'));
  }
  function renderPalSide() {
    renderPalGroups();
    renderPalEditor();
    const bl = $('#palBlind'); if (bl) { bl.classList.toggle('on', lighting.blind); bl.textContent = lighting.blind ? 'Blind ON' : 'Blind'; }
  }
  function palQuickControls(box) {
    if (!L().fixtures.length) { box.appendChild(el('<div class="help">Patch some fixtures first (Patch tab).</div>')); return; }
    box.appendChild(el(`<div class="help">${lighting.selection.length ? 'Click' : '<b>Select a group above</b>, then click'} palettes to build the look, then <b>Record cue</b>. Turn on <b>Edit</b> (or Alt-click a tile) to change a palette or FX.</div>`));
    const lv = firstValue('dimmer');
    const inten = numSlider('Intensity', { min: 0, max: 100, step: 1, unit: '%', value: lv === null ? null : Math.round(lv * 100), shown: 0, onchange: (v) => lighting.progSet({ dimmer: v / 100 }) });
    inten.dataset.quick = 'intensity';
    box.appendChild(inten);
    const row = el('<div class="btnrow"></div>');
    for (const v of [0, 25, 50, 75, 100]) row.appendChild(btn(v === 0 ? 'Out' : v === 100 ? 'Full' : v + '%', () => { lighting.progSet({ dimmer: v / 100 }); inten.setValue(v); }));
    box.appendChild(row);
    box.appendChild(el('<h4>FX</h4>'));
    fxOverrides(box);
  }
  function renderPalEditor() {
    const box = $('#palSideBody'); if (!box) return;
    box.innerHTML = '';
    const pe = ui.palEdit;
    $('#palEditor').classList.toggle('editing', !!pe);
    if (!pe) { palQuickControls(box); return; }
    const head = el('<div class="paledit-head"></div>');
    head.appendChild(btn('✓ Done editing', () => { ui.palEdit = null; renderPalettes(); }));
    box.appendChild(head);
    if (pe.type === 'look') {
      const look = L().looks.find((x) => x.id === pe.id); if (!look) { ui.palEdit = null; return renderPalEditor(); }
      box.appendChild(el('<h3>Look</h3>'));
      const r = el('<div class="row2"></div>');
      r.appendChild(field('Number', bindInput(look, 'number', { type: 'number', after: () => renderPalettesSoon() })));
      r.appendChild(field('Name', bindInput(look, 'name', { after: () => renderPalettesSoon() })));
      box.appendChild(r);
      box.appendChild(el(`<div class="help">${esc(lightSummary(look.light))}. Loading a look adds it to the programmer; adding it to the cue list makes a copy, so the cue keeps its values if the look changes.</div>`));
      const row = el('<div class="btnrow wrap"></div>');
      for (const it of lookMenu(look).filter((x) => x && x !== '-' && !x.header)) { const b = btn(it.label, it.action, it.danger ? 'danger-text' : ''); b.disabled = !!it.disabled; row.appendChild(b); }
      box.appendChild(row);
      return;
    }
    if (pe.type === 'pal') {
      const pal = lighting.palette(pe.id); if (!pal) { ui.palEdit = null; return renderPalEditor(); }
      box.appendChild(el(`<h3>${KIND_LABEL[pal.kind]} palette</h3>`));
      const r = el('<div class="row2"></div>');
      r.appendChild(field('Number', bindInput(pal, 'number', { type: 'number', after: () => renderPalettesSoon() })));
      r.appendChild(field('Name', bindInput(pal, 'name', { after: () => renderPalettesSoon() })));
      box.appendChild(r);
      if (pal.kind === 'colour') box.appendChild(field('Colour (used for any fixture type without its own values)', bindInput(pal, 'hex', { placeholder: '#ff0000', after: () => { if (F.hexToRgb(pal.hex)) lighting.refreshPalette(pal.id); renderPalettesSoon(); } })));
      if (pal.kind === 'intensity') { const g = pal.generic = pal.generic || { dimmer: 1 }; box.appendChild(slider('Level for every fixture', g.dimmer, (x) => { g.dimmer = x; for (const k of Object.keys(pal.byFixture || {})) pal.byFixture[k].dimmer = x; for (const k of Object.keys(pal.byType || {})) pal.byType[k].dimmer = x; markDirty(); lighting.refreshPalette(pal.id, 0); renderPalettesSoon(); })); }
      const users = cuesUsingPalette(pal.id);
      const ub = el(`<div class="help">${users.length ? `Used by ${users.length} cue${users.length === 1 ? '' : 's'}:` : 'Not used by any cue yet.'} Changes show on stage straight away wherever this palette is live.</div>`);
      if (users.length) {
        const chips = el('<div class="lpals"></div>');
        for (const c of users) { const L0 = listOfCue(c); const chip = el(`<button class="lpal" title="${esc((L0 ? L0.name + ' · ' : '') + (c.name || ''))} – click to select it in the cue list">${esc(c.number || c.name || '?')}</button>`); chip.onclick = () => { setTab('cues'); select(c.id, { movePlayhead: false }); }; chips.appendChild(chip); }
        ub.appendChild(chips);
      }
      box.appendChild(ub);
      box.appendChild(el('<h4>Per fixture type</h4>'));
      box.appendChild(el('<div class="help">Each fixture type can have its own values for this palette – e.g. a pink that really looks pink on the wash lights. Edit opens them in the Programmer.</div>'));
      for (const [tk, infs] of typesPatched()) {
        const has = (pal.byType && pal.byType[tk]) || infs.some((i) => pal.byFixture && pal.byFixture[i.fix.id]);
        const fallback = (pal.kind === 'colour' && pal.hex) || pal.generic;
        const vals = lighting.paletteValuesFor(pal, infs[0].fix.id);
        const st = has ? 'own values' : fallback ? (Object.keys(vals).length ? 'automatic' : 'not used by this type') : 'no values';
        const sw = pal.kind === 'colour' && Object.keys(vals).length ? `<span class="tsw2" style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${F.rgbToHex(F.previewColour(infs[0], { ...infs[0].def, ...vals }))}"></span> ` : '';
        const row = el(`<div class="typerow"><span class="tname2" title="${esc(typeName(infs[0]))}">${sw}${esc(typeName(infs[0]))} <span class="tstate">× ${infs.length}</span></span><span class="tstate">${st}</span></div>`);
        row.appendChild(btn('Edit', () => startPaletteSession(pal, tk, infs.map((i) => i.fix.id))));
        if (has && fallback) row.appendChild(btn('Reset', () => { if (pal.byType) delete pal.byType[tk]; for (const i of infs) if (pal.byFixture) delete pal.byFixture[i.fix.id]; markDirty(); lighting.refreshPalette(pal.id); renderPalEditor(); }, 'ghost'));
        box.appendChild(row);
      }
      const row = el('<div class="btnrow wrap"></div>');
      row.append(
        btn('Update from programmer', () => { if (lighting.recordPalette(pal.kind, pal.name, pal)) { markDirty(); lighting.refreshPalette(pal.id); log(`Updated ${pal.name}`); renderPalettes(); } }),
        btn('Select its fixtures', () => lighting.select(Object.keys(pal.byFixture || {}).filter((f) => lighting.info.has(f)))),
        btn('Delete', () => { const u = countUses(pal.id); if (!confirm(`Delete palette “${pal.name}”?${u ? ` ${u} cue(s) use it and will lose those values.` : ''}`)) return; L().palettes.splice(L().palettes.indexOf(pal), 1); ui.palEdit = null; markDirty(); renderPalettes(); }, 'danger-text')
      );
      box.appendChild(row);
    } else {
      const fx = L().fx.find((x) => x.id === pe.id); if (!fx) { ui.palEdit = null; return renderPalEditor(); }
      box.appendChild(el('<h3>FX</h3>'));
      box.appendChild(field('Name', bindInput(fx, 'name', { after: () => renderPalettesSoon() })));
      box.appendChild(field('Acts on', bindInput(fx, 'kind', { type: 'select', options: [['intensity', 'Intensity'], ['position', 'Position (pan/tilt)'], ['colour', 'Colour'], ['beam', 'Beam attribute']], rerender: true, after: () => renderPalettesSoon(true) })));
      if (fx.kind === 'intensity' || fx.kind === 'beam') box.appendChild(field('Waveform', bindInput(fx, 'wave', { type: 'select', after: () => lighting.retuneFx(fx.id), options: [['sine', 'Sine (smooth)'], ['square', 'Square (on/off)'], ['pulse', 'Pulse (flash and decay)'], ['chase', 'Chase (one at a time)'], ['saw', 'Saw up'], ['ramp', 'Ramp down'], ['triangle', 'Triangle'], ['random', 'Random (sparkle)']] })));
      if (fx.kind === 'beam') box.appendChild(field('Attribute', bindInput(fx, 'attr', { type: 'select', after: () => lighting.retuneFx(fx.id), options: ['zoom', 'focus', 'iris', 'frost', 'goborot', 'prismrot'].map((a) => [a, F.ATTR_LABEL[a]]) })));
      if (fx.kind === 'position') {
        box.appendChild(field('Path', bindInput(fx, 'path', { type: 'select', after: () => lighting.retuneFx(fx.id), options: [['circle', 'Circle'], ['oval', 'Oval'], ['eight', 'Figure 8'], ['square', 'Square'], ['triangle', 'Triangle'], ['diagonal', 'Diagonal sweep'], ['pan', 'Pan sweep'], ['tilt', 'Tilt sweep']] })));
        for (const [k, label, o] of POS_KEYS) box.appendChild(numSlider(label, { ...o, value: fx[k] ?? o.def, onchange: (v) => { fx[k] = v; markDirty(); lighting.retuneFx(fx.id); } }));
        box.appendChild(el('<div class="help">Pan and tilt swing shrink the shape on each axis – e.g. tilt 40% keeps a circle from dipping into the audience. The shape moves around wherever the fixture is pointing. For a hard limit nothing can pass, set <b>Position limits</b> on the fixture in Patch.</div>'));
      }
      if (fx.kind === 'colour') {
        box.appendChild(field('Colours, in order (click one to change it)', colourChips(fx.colours || [], (list) => { fx.colours = list; markDirty(); lighting.retuneFx(fx.id); renderPalettesSoon(); }), 'These are the FX’s own colours. To use different colours in one cue only, change them in the FX controls while it runs in the programmer – they’re recorded with the cue.'));
        box.appendChild(field('Between colours', bindInput(fx, 'colourMode', { type: 'select', after: () => lighting.retuneFx(fx.id), options: [['step', 'Snap'], ['fade', 'Fade']] })));
      }
      const setFx = (key) => (v) => { fx[key] = v; markDirty(); lighting.retuneFx(fx.id); };
      const keys = [...FX_KEYS.map(([k, l, o]) => [k, k === 'spread' ? 'Spread (across fixtures)' : k === 'wings' ? 'Wings (mirror groups)' : k === 'groups' ? 'Fan over (fixtures per repeat)' : k === 'blocks' ? 'Blocks (fixtures moving together)' : l, o])];
      if (fx.kind !== 'position' && fx.kind !== 'colour') keys.push(['duty', 'Duty (square wave)', { min: 0.05, max: 0.95, step: 0.01, unit: '', def: 0.5 }]);
      for (const [k, label, o] of keys) box.appendChild(numSlider(label, { ...o, value: fx[k] ?? o.def, onchange: setFx(k) }));
      box.appendChild(field('Direction', bindInput(fx, 'dir', { type: 'select', options: [['1', 'Forward'], ['-1', 'Reverse']], after: () => { fx.dir = Number(fx.dir); lighting.retuneFx(fx.id); } })));
      box.appendChild(el('<div class="help"><b>Fanning</b> works in selection order, and only counts the fixtures this FX can move (a circle on pars and movers spaces just the movers). <b>Spread</b> 360° spaces the fixtures evenly over one cycle (4 fixtures = 0°, 90°, 180°, 270°); 0 = all in step; 180 = alternate. <b>Fan over</b> repeats the pattern every N fixtures (8 fixtures fanned over 4 = two sets of 4). <b>Blocks</b> moves N neighbours together. <b>Wings</b> mirrors from the centre. Changes apply to every cue that uses this FX.</div>'));
      const row = el('<div class="btnrow"></div>');
      row.append(btn('Run on selection', () => lighting.progFxApply(fx.id, ui.fxOver)), btn('Duplicate', () => { const c = { ...JSON.parse(JSON.stringify(fx)), id: nid('fx'), name: fx.name + ' copy' }; L().fx.push(c); markDirty(); ui.palEdit = { type: 'fx', id: c.id }; renderPalettes(); }),
        btn('Delete', () => { if (!confirm(`Delete FX “${fx.name}”? Cues keep a copy of its settings.`)) return; L().fx.splice(L().fx.indexOf(fx), 1); ui.palEdit = null; markDirty(); renderPalettes(); }, 'danger-text'));
      box.appendChild(row);
    }
  }
  function typesPatched() {
    const m = new Map();
    for (const inf of lighting.info.values()) { const k = lighting.typeKey(inf); if (!m.has(k)) m.set(k, []); m.get(k).push(inf); }
    return m;
  }
  function typeName(inf) { return `${inf.profile ? inf.profile.manufacturer + ' ' + inf.profile.model : '?'}${inf.mode ? ' (' + inf.mode.name + ')' : ''}`; }
  // Palette editing session: load a palette's values for one fixture type into the programmer, tweak, save back.
  function startPaletteSession(pal, typeKey, fids) {
    const feat = window.LightingEngine.KIND_FEATURE[pal.kind];
    const attrs = feat ? F.FEATURES[feat] : F.ALL_ATTRS;
    for (const fid of fids) {
      const spec = lighting.prog.get(fid) || {};
      for (const a of attrs) delete spec[a];
      delete spec['@' + pal.kind];
      Object.assign(spec, lighting.paletteValuesFor(pal, fid));
      if (pal.kind !== 'intensity' && spec.dimmer === undefined && (lighting.outputValue(fid, 'dimmer') || 0) < 0.05) spec.dimmer = 1; // so you can see it
      lighting.prog.set(fid, spec);
      if (pal.kind === 'colour' && pal.hex) lighting.progHex.set(fid, pal.hex);
    }
    ui.palSession = { palId: pal.id, typeKey, fids };
    lighting.select(fids);
    ui.feat = { intensity: 'intensity', colour: 'colour', position: 'position', beam: 'beam' }[pal.kind] || 'raw';
    lighting.emit('programmer');
    setTab('programmer');
  }
  function sessionBanner(p) {
    const ses = ui.palSession; if (!ses) return;
    const pal = lighting.palette(ses.palId); if (!pal) { ui.palSession = null; return; }
    const inf = lighting.info.get(ses.fids[0]);
    if (ses.cueId) { cueSessionBanner(p, ses, pal); return; }
    const b = el(`<div class="palsession">Editing <b>${esc(KIND_LABEL[pal.kind])} palette “${esc(pal.name)}”</b> for <b>${esc(inf ? typeName(inf) : 'fixtures')}</b> (${ses.fids.length}). Adjust the selected fixtures, then save.<div class="btnrow wrap"></div></div>`);
    const row = b.querySelector('.btnrow');
    const save = (onlySel) => {
      const feat = window.LightingEngine.KIND_FEATURE[pal.kind];
      const attrs = feat ? F.FEATURES[feat] : F.ALL_ATTRS;
      const fids = onlySel ? lighting.selection.filter((f) => ses.fids.includes(f)) : ses.fids;
      pal.byFixture = pal.byFixture || {}; pal.byType = pal.byType || {};
      let first = null;
      for (const fid of fids) {
        const vals = lighting.resolveSpec(fid, lighting.prog.get(fid) || {});
        const keep = {}; for (const a of attrs) if (vals[a] !== undefined) keep[a] = vals[a];
        if (!Object.keys(keep).length) continue;
        pal.byFixture[fid] = keep; if (!first) first = keep;
      }
      if (!onlySel && first) pal.byType[ses.typeKey] = first;
      lighting.progRelease(ses.fids);
      lighting.refreshPalette(pal.id);
      ui.palSession = null; markDirty();
      log(`Saved “${pal.name}” for ${fids.length} fixture(s)`);
      ui.palEdit = { type: 'pal', id: pal.id }; setTab('palettes');
    };
    row.append(btn('Save for this fixture type', () => save(false), 'primary'), btn('Save for selected fixtures only', () => save(true)),
      btn('Cancel', () => { lighting.progRelease(ses.fids); ui.palSession = null; renderProgrammer(); }, 'ghost'));
    p.appendChild(b);
  }
  // A palette opened from the cue inspector: edit it on the fixtures that use it in that cue, then
  // save it for every cue that uses the palette, or only for this cue (stored in the cue as values).
  function cueSessionBanner(p, ses, pal) {
    const c = (findCue(ses.cueId) || {}).cue;
    const uses = cuesUsingPalette(pal.id).length;
    const b = el(`<div class="palsession">Editing <b>${esc(KIND_LABEL[pal.kind])} palette “${esc(pal.name)}”</b> from cue <b>${esc(c ? cueTitle(c) : '?')}</b> (${ses.fids.length} fixture${ses.fids.length === 1 ? '' : 's'}). Adjust, then choose where the change goes.<div class="btnrow wrap"></div></div>`);
    const row = b.querySelector('.btnrow');
    const ev = btn(`Update palette everywhere (${uses} cue${uses === 1 ? '' : 's'})`, () => saveCuePalette('everywhere'), 'primary');
    ev.title = 'Change the palette itself: every cue that uses it changes';
    const jc = btn('Just this cue', () => saveCuePalette('cue'));
    jc.title = 'Leave the palette alone: this cue keeps the new values as its own';
    row.append(ev, jc, btn('Cancel', () => { lighting.progRelease(ses.fids); ui.palSession = null; renderProgrammer(); if (c) cueInspector(c); }, 'ghost'));
    p.appendChild(b);
  }
  function saveCuePalette(where) {
    const ses = ui.palSession; if (!ses || !ses.cueId) return;
    const pal = lighting.palette(ses.palId), f = findCue(ses.cueId), c = f && f.cue;
    if (!pal || !c) { ui.palSession = null; return; }
    const feat = window.LightingEngine.KIND_FEATURE[pal.kind];
    const attrs = feat ? F.FEATURES[feat] : F.ALL_ATTRS;
    const vals = new Map();
    for (const fid of ses.fids) {
      const v = lighting.resolveSpec(fid, lighting.prog.get(fid) || {});
      const keep = {}; for (const a of attrs) if (v[a] !== undefined) keep[a] = v[a];
      if (Object.keys(keep).length) vals.set(fid, keep);
    }
    const name = `“${pal.name}”`;
    if (where === 'everywhere') {
      pal.byFixture = pal.byFixture || {}; pal.byType = pal.byType || {};
      const typed = new Set();
      for (const [fid, keep] of vals) {
        pal.byFixture[fid] = keep;
        const tk = lighting.typeKey(lighting.info.get(fid));
        if (!typed.has(tk)) { typed.add(tk); pal.byType[tk] = keep; }
      }
      if (pal.kind === 'colour') { const hex = lighting.progHex.get(ses.fids[0]); if (hex) pal.hex = hex; }
      if (pal.kind === 'intensity' && vals.size) { const first = vals.values().next().value; if (first.dimmer !== undefined) pal.generic = { dimmer: first.dimmer }; }
      lighting.refreshPalette(pal.id);
      log(`Updated palette ${name} everywhere (${cuesUsingPalette(pal.id).length} cues)`); toast(`Palette ${name} updated in every cue`);
    } else {
      const lt = c.light = c.light || emptyLight();
      lt.fixtures = lt.fixtures || {};
      for (const [fid, keep] of vals) {
        const spec = { ...(lt.fixtures[fid] || {}) };
        if (spec['@' + pal.kind] && spec['@' + pal.kind].p === pal.id) delete spec['@' + pal.kind];
        lt.fixtures[fid] = { ...spec, ...keep };
      }
      // a group whose fixtures now all have their own values no longer needs the palette link
      for (const [gid, spec] of Object.entries(lt.groups || {})) {
        const g = lighting.group(gid);
        if (g && spec['@' + pal.kind] && spec['@' + pal.kind].p === pal.id && g.fixtures.every((fid) => vals.has(fid))) {
          delete spec['@' + pal.kind];
          if (!Object.keys(spec).length) delete lt.groups[gid];
        }
      }
      log(`Changed ${name} for cue ${cueTitle(c)} only`); toast(`Saved in ${cueTitle(c)} only – palette ${name} unchanged`);
    }
    lighting.progRelease(ses.fids);
    ui.palSession = null; markDirty(); renderList(); renderInspector();
    cueInspector(c);
  }
  // Open one palette from a cue in the programmer, on the fixtures of that cue that use it.
  function editPaletteFromCue(c, pid) {
    const pal = lighting.palette(pid); if (!pal) return;
    const per = lighting.expandLight(c.light || emptyLight());
    const fids = [...per].filter(([, spec]) => spec['@' + pal.kind] && spec['@' + pal.kind].p === pid).map(([fid]) => fid);
    if (!fids.length) { toast('No fixtures in this cue use that palette'); return; }
    closeModal();
    startPaletteSession(pal, null, fids);
    ui.palSession.cueId = c.id;
    renderProgrammer();
  }

  // ---------- cue inspector: what's inside a light cue ----------
  function cueTitle(c) { return `${c.number ? c.number + ' ' : ''}${c.name || 'Light cue'}`.trim(); }
  const swatchHtml = (hex, title = '') => `<span class="ci-sw" style="background:${esc(hex)}" title="${esc(title)}"></span>`;
  // The look up to and including a cue, in list order (light cues track): [light, …]
  function trackedLightsTo(c) {
    const f = findCue(c.id); if (!f) return [c.light];
    const top = f.parent || f.cue;
    const list = state.show.lists.find((Lx) => Lx.cues.includes(top));
    const out = [];
    const add = (x) => {
      if (!x || x.disabled) return;
      if (x.type === 'light' && x.light) out.push(x.light);
      else if (x.type === 'group') { const t = (ch) => (ch.atAudioEnd ? Infinity : Number(ch.preWait) || 0); [...(x.children || [])].map((ch, i) => ({ ch, i })).sort((a, b) => t(a.ch) - t(b.ch) || a.i - b.i).forEach(({ ch }) => { if (ch === c) return; add(ch); }); }
    };
    if (list) for (const x of list.cues) { if (x === top) break; if (!x.manualOnly) add(x); }
    if (f.parent) { // light inside a group: what plays before it in that group
      const t = (ch) => (ch.atAudioEnd ? Infinity : Number(ch.preWait) || 0);
      for (const ch of [...(f.parent.children || [])].filter((ch) => ch !== c && !ch.disabled && t(ch) <= t(c))) if (ch.type === 'light' && ch.light) out.push(ch.light);
    }
    out.push(c.light);
    return out;
  }
  function previewCue(c) {
    if (state.mode === 'show') { toast('Preview is for edit mode'); return; }
    if (!ui.preview) ui.preview = { snap: lighting.snapshotStage() };
    ui.preview.cueId = c.id;
    lighting.stage.clear(); lighting.stageFx.clear(); lighting.stageRefs.clear();
    for (const light of trackedLightsTo(c)) lighting.fireCue(light, { snap: true });
    Alerts.set('lpreview', 'warn', `<b>PREVIEWING</b> · ${esc(cueTitle(c))} is on stage (tracked from the top of its list) <button data-lpreview="back">Put the stage back</button>`);
    log(`Previewing ${cueTitle(c)} on stage`);
  }
  function endPreview() {
    if (!ui.preview) return;
    lighting.restoreStage(ui.preview.snap, 0.5);
    ui.preview = null; Alerts.clear('lpreview');
    log('Preview ended – stage put back');
  }
  function cueInspector(c) {
    if (!c || c.type !== 'light') return;
    const lt = c.light = c.light || emptyLight();
    const per = lighting.expandLight(lt);
    const from = new Map(); // fid -> where its values come from
    for (const g of L().groups) if (lt.groups && lt.groups[g.id]) for (const fid of g.fixtures) from.set(fid, [...(from.get(fid) || []), g.name]);
    for (const fid of Object.keys(lt.fixtures || {})) from.set(fid, [...(from.get(fid) || []), 'own']);
    const pals = palettesIn(lt);
    const palCell = (spec, kind) => { const r = spec['@' + kind]; const pal = r && lighting.palette(r.p); return pal ? `<button class="ci-pal k-${esc(kind)}" data-pal="${esc(pal.id)}">${kind === 'colour' && pal.hex ? swatchHtml(pal.hex) : ''}${esc(pal.name)}</button>` : null; };
    const fxNames = (fid) => (lt.fx || []).filter((ref) => lighting.fxTargets(ref.targets).includes(fid)).map((ref) => (lighting.fxDef(ref) || {}).name + (ref.stop ? ' (stop)' : ''));
    const order = [...per.keys()].sort((a, b) => (Number((lighting.fixture(a) || {}).fid) || 0) - (Number((lighting.fixture(b) || {}).fid) || 0));
    const rows = order.map((fid) => {
      const spec = per.get(fid), inf = lighting.info.get(fid), fx = lighting.fixture(fid) || {};
      const v = lighting.resolveSpec(fid, spec);
      const has = (feat) => F.FEATURES[feat].some((a) => spec[a] !== undefined);
      const inten = palCell(spec, 'intensity') || (spec.dimmer !== undefined ? `${pct(spec.dimmer)}%` : '');
      let col = palCell(spec, 'colour');
      if (!col && has('colour') && inf) { const rgb = F.previewColour(inf, { ...inf.def, ...v }); col = `${swatchHtml(F.rgbToHex(rgb))}<span class="dim">own values</span>`; }
      const pos = palCell(spec, 'position') || (has('position') ? `${spec.pan !== undefined ? 'pan ' + pct(spec.pan) + '%' : ''} ${spec.tilt !== undefined ? 'tilt ' + pct(spec.tilt) + '%' : ''}`.trim() || 'own values' : '');
      const beam = palCell(spec, 'beam') || (has('beam') ? F.FEATURES.beam.filter((a) => spec[a] !== undefined).map((a) => F.ATTR_LABEL[a] || a).join(', ') : '');
      const src = (from.get(fid) || []).map((x) => (x === 'own' ? 'fixture' : x)).join(' + ');
      return `<tr data-fid="${esc(fid)}"><td><input type="checkbox" class="ci-pick"></td><td><b>${esc(String(fx.fid ?? ''))}</b> ${esc(fx.name || '')}</td><td>${inten || '<span class="dim">–</span>'}</td><td>${col || '<span class="dim">–</span>'}</td><td>${esc(pos) ? pos : '<span class="dim">–</span>'}</td><td>${beam || '<span class="dim">–</span>'}</td><td>${esc(fxNames(fid).join(', ')) || '<span class="dim">–</span>'}</td><td class="dim">${esc(src)}</td></tr>`;
    }).join('');
    const palRows = pals.map((p) => {
      const pal = lighting.palette(p.id), n = cuesUsingPalette(p.id).length;
      const nf = [...per.values()].filter((spec) => spec['@' + p.kind] && spec['@' + p.kind].p === p.id).length;
      return `<tr><td><span class="lpal k-${esc(p.kind)}">${pal && p.kind === 'colour' && pal.hex ? swatchHtml(pal.hex) : ''}${esc(p.name)}</span></td><td class="dim">${esc(KIND_LABEL[p.kind] || p.kind)}</td><td>${nf} fixture${nf === 1 ? '' : 's'} here</td><td class="dim">used in ${n} cue${n === 1 ? '' : 's'}</td><td>${pal ? `<button data-editpal="${esc(p.id)}">Edit in programmer…</button>` : '<span class="dim">deleted</span>'}</td></tr>`;
    }).join('');
    const flags = [`fade ${Number(lt.fade) || 0} s`, lt.block ? 'block' : '', lt.clearFx ? 'stops earlier FX' : ''].filter(Boolean).join(' · ');
    const previewing = ui.preview && ui.preview.cueId === c.id;
    openModal(`<div class="cueinsp"><h2>Light cue ${esc(cueTitle(c))}</h2>
      <div class="help">${esc(flags)} · ${per.size} fixture${per.size === 1 ? '' : 's'}${(lt.fx || []).length ? ` · ${(lt.fx || []).length} FX` : ''}</div>
      <h4>Palettes used</h4>${palRows ? `<table class="ci-table">${palRows}</table>` : '<div class="help">No palettes – this cue stores its own values.</div>'}
      <h4>Fixtures</h4>${rows ? `<table class="ci-table ci-fix"><thead><tr><th><input type="checkbox" class="ci-all" title="Select all"></th><th>Fixture</th><th>Intensity</th><th>Colour</th><th>Position</th><th>Beam</th><th>FX</th><th>From</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="help">Empty.</div>'}
      <div class="modal-actions ci-actions">
        <button id="ciPreview" ${state.mode === 'show' ? 'disabled title="Edit mode only"' : ''}>${previewing ? 'Put the stage back' : 'Preview on stage'}</button>
        <span class="sp"></span>
        <button id="ciSome" disabled>Open selected fixtures in programmer</button>
        <button id="ciAll" class="primary">Open whole cue in programmer</button>
        <button id="ciClose" class="ghost">Close</button>
      </div></div>`, (body) => {
      const root = body.querySelector('.cueinsp'); // listeners go on this, not the modal body (which is reused)
      const picks = () => [...root.querySelectorAll('tr[data-fid]')].filter((tr) => tr.querySelector('.ci-pick').checked).map((tr) => tr.dataset.fid);
      const sync = () => { const n = picks().length; const b = $('#ciSome', root); b.disabled = !n; b.textContent = n ? `Open ${n} fixture${n === 1 ? '' : 's'} in programmer` : 'Open selected fixtures in programmer'; };
      root.addEventListener('change', (e) => { if (e.target.classList.contains('ci-all')) root.querySelectorAll('.ci-pick').forEach((x) => (x.checked = e.target.checked)); sync(); });
      root.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-fid]');
        const pb = e.target.closest('[data-pal],[data-editpal]');
        if (pb) { editPaletteFromCue(c, pb.dataset.pal || pb.dataset.editpal); return; }
        if (tr && !e.target.closest('input')) { const x = tr.querySelector('.ci-pick'); x.checked = !x.checked; sync(); }
      });
      $('#ciAll', root).onclick = () => { closeModal(); loadCueForEdit(c); setTab('programmer'); };
      $('#ciSome', root).onclick = () => {
        const fids = picks(); if (!fids.length) return;
        const part = { groups: {}, fixtures: Object.fromEntries(fids.map((fid) => [fid, per.get(fid)])), fx: (lt.fx || []).filter((ref) => lighting.fxTargets(ref.targets).some((f) => fids.includes(f))) };
        closeModal(); loadCueForEdit(c, part); setTab('programmer');
      };
      $('#ciPreview', root).onclick = () => { if (ui.preview && ui.preview.cueId === c.id) endPreview(); else previewCue(c); cueInspector(c); };
      $('#ciClose', root).onclick = closeModal;
    });
  }

  let palTimer = null;
  function renderPalettesSoon(editor) { clearTimeout(palTimer); palTimer = setTimeout(() => { renderPalCols(); if (editor) renderPalEditor(); }, 150); }
  function countUses(pid) {
    let n = 0;
    allCues().forEach((c) => { if (c.type === 'light' && JSON.stringify(c.light || {}).includes(pid)) n++; });
    return n;
  }

  // ---------- patch screen ----------
  function renderPatch() { renderPatchTable(); renderPatchGrid(); renderPatchSide(); }
  // ---------- patch grid: each universe's 512 channels and what is patched on them ----------
  function typeHue(inf) { let h = 0; for (const ch of lighting.typeKey(inf)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }
  function renderPatchGrid() {
    const grid = $('#patchGrid'); if (!grid) return;
    const isGrid = ui.patchView === 'grid';
    grid.classList.toggle('hidden', !isGrid);
    $('#patchTable').classList.toggle('hidden', isGrid);
    $('#patchViewList').classList.toggle('on', !isGrid); $('#patchViewGrid').classList.toggle('on', isGrid);
    if (!isGrid) { grid.innerHTML = ''; return; }
    const unis = [...new Set([...lighting.universes(), ...L().outputs.map((o) => Number(o.universe) || 1)])].sort((a, b) => a - b);
    if (!unis.length) unis.push(1);
    const bad = lighting.conflicts();
    let html = '';
    for (const u of unis) {
      const cells = Array.from({ length: 512 }, () => []);
      for (const [fid, inf] of lighting.info) {
        if (inf.uni !== u || !inf.mode) continue;
        const a0 = (Number(inf.fix.address) || 1) - 1;
        for (let k = 0; k < inf.mode.footprint; k++) if (a0 + k < 512) cells[a0 + k].push([fid, inf, k]);
      }
      const used = cells.filter((c) => c.length).length;
      html += `<div class="pg-uni"><div class="pg-head">Universe ${u}<span class="help">${used} of 512 channels used</span></div><div class="pg-cells">`;
      cells.forEach((list, i) => {
        if (!list.length) { html += `<div class="pg-cell free" data-u="${u}" data-a="${i + 1}"><span class="pg-n">${i + 1}</span></div>`; return; }
        const [fid, inf, k] = list[0];
        const clash = list.length > 1 || bad.has(fid);
        const sel = ui.patchSel.includes(fid);
        const first = k === 0 || i % 32 === 0;
        const left = Math.min(inf.mode.footprint - k, 32 - (i % 32));
        const f = inf.fix;
        const tip = list.map(([id, x, kk]) => `${x.fix.fid} ${x.fix.name || ''} · ${typeName(x)} · channel ${kk + 1} of ${x.mode.footprint}`).join('\n');
        html += `<div class="pg-cell used ${clash ? 'clash' : ''} ${sel ? 'sel' : ''} ${k === 0 ? 'start' : ''}" data-id="${fid}" data-u="${u}" data-a="${i + 1}" title="${esc(i + 1 + ': ' + tip)}" style="--h:${typeHue(inf)}">`
          + (first ? `<span class="pg-lab" style="width:calc(${left} * var(--cw) - 6px)"><b>${esc(f.fid ?? '')}</b> ${esc(f.name || '')}</span>` : '') + '</div>';
      });
      html += '</div></div>';
    }
    grid.innerHTML = html + '<div class="help pg-help">Click a fixture to select it (Cmd/Ctrl-click to add). Right-click an empty channel to move the selected fixtures there. Red channels are patched twice.</div>';
  }
  function patchGridEvents() {
    const grid = $('#patchGrid');
    grid.addEventListener('click', (e) => {
      const c = e.target.closest('.pg-cell'); if (!c) return;
      const id = c.dataset.id;
      if (!id) { if (!(e.metaKey || e.ctrlKey)) ui.patchSel = []; }
      else if (e.metaKey || e.ctrlKey || e.shiftKey) { const i = ui.patchSel.indexOf(id); if (i >= 0) ui.patchSel.splice(i, 1); else ui.patchSel.push(id); }
      else ui.patchSel = [id];
      renderPatch();
    });
    grid.addEventListener('contextmenu', (e) => {
      const c = e.target.closest('.pg-cell'); if (!c) return;
      e.preventDefault(); e.stopPropagation();
      const u = Number(c.dataset.u), a = Number(c.dataset.a);
      if (c.dataset.id && !ui.patchSel.includes(c.dataset.id)) { ui.patchSel = [c.dataset.id]; renderPatch(); }
      const sel = ui.patchSel.map((id) => lighting.fixture(id)).filter(Boolean);
      const items = [{ header: `Universe ${u}, channel ${a}` }];
      if (sel.length) {
        const total = sel.reduce((n, f) => n + ((lighting.info.get(f.id) || {}).mode || { footprint: 1 }).footprint, 0);
        items.push({ label: `Move ${sel.length === 1 ? sel[0].name || 'fixture ' + sel[0].fid : sel.length + ' fixtures'} to ${u}.${a}`, disabled: a + total - 1 > 512, action: () => {
          let addr = a;
          for (const f of [...sel].sort((x, y) => (Number(x.fid) || 0) - (Number(y.fid) || 0))) { const inf = lighting.info.get(f.id); f.universe = u; f.address = addr; addr += inf && inf.mode ? inf.mode.footprint : 1; }
          changed('patch'); renderPatch(); toast(`Moved to ${u}.${a}`);
        } });
        items.push({ label: 'Re-address…', action: () => readdress(sel) });
        items.push({ label: 'Deselect', action: () => { ui.patchSel = []; renderPatch(); } });
      } else items.push({ label: 'Add fixtures…', action: addFixturesDialog });
      ContextMenu.show(e.clientX, e.clientY, items);
    });
    const setView = (v) => { ui.patchView = v; try { localStorage.setItem('showcue.patchView', v); } catch (err) {} renderPatch(); };
    $('#patchViewList').onclick = () => setView('list');
    $('#patchViewGrid').onclick = () => setView('grid');
  }
  function renderPatchTable() {
    const body = $('#patchBody'); if (!body) return;
    const bad = lighting.conflicts();
    const fixtures = [...L().fixtures].sort((a, b) => (Number(a.fid) || 0) - (Number(b.fid) || 0));
    body.innerHTML = fixtures.map((f) => {
      const inf = lighting.info.get(f.id);
      const prof = inf && inf.profile;
      const groups = L().groups.filter((g) => g.fixtures.includes(f.id)).map((g) => g.name).join(', ');
      return `<tr data-id="${f.id}" class="${ui.patchSel.includes(f.id) ? 'selected' : ''} ${bad.has(f.id) ? 'conflict' : ''} ${f.disabled ? 'fix-off' : ''}">
        <td class="tnum">${esc(f.fid)}</td><td>${esc(f.name || '')}${f.disabled ? ' <span class="offtag" title="Disabled: sends nothing">OFF</span>' : ''}</td>
        <td title="${esc(prof ? prof.source : '')}">${prof ? esc(prof.manufacturer + ' ' + prof.model) : '<span style="color:#fca5a5">missing profile</span>'}</td>
        <td>${esc(inf && inf.mode ? inf.mode.name : f.mode)}</td>
        <td>${f.universe}.${f.address}${bad.has(f.id) ? ' ⚠' : ''}</td><td>${inf && inf.mode ? inf.mode.footprint : ''}</td><td>${esc(groups)}</td></tr>`;
    }).join('') || '<tr><td colspan="7" class="help" style="padding:24px;text-align:center">No fixtures yet. Click “Add fixtures…”.</td></tr>';
    $('#patchCount').textContent = `${L().fixtures.length} fixtures · ${lighting.universes().length} universe(s)${bad.size ? ` · ${bad.size} with address conflicts` : ''}`;
  }
  function renderPatchSide() {
    const box = $('#patchSide'); box.innerHTML = '';
    const sel = ui.patchSel.map((id) => lighting.fixture(id)).filter(Boolean);
    // selected fixture(s)
    const s1 = el(`<div class="pside"><h3>${sel.length ? sel.length === 1 ? 'Fixture' : sel.length + ' fixtures' : 'Fixture'}</h3></div>`);
    if (!sel.length) s1.appendChild(el('<div class="help">Select fixtures in the list (Shift/Cmd for several).</div>'));
    else if (sel.length === 1) {
      const f = sel[0]; const inf = lighting.info.get(f.id); const prof = inf && inf.profile;
      const r = el('<div class="row3"></div>');
      r.append(field('Fixture #', bindInput(f, 'fid', { type: 'number', after: () => { markDirty(); renderPatchSoon(); } })),
        field('Universe', bindInput(f, 'universe', { type: 'number', after: () => { changed('patch'); renderPatchSoon(); } })),
        field('Address', bindInput(f, 'address', { type: 'number', after: () => { changed('patch'); renderPatchSoon(); } })));
      s1.appendChild(r);
      s1.appendChild(field('Name', bindInput(f, 'name', { after: () => renderPatchSoon() })));
      if (prof) s1.appendChild(field('Mode', bindInput(f, 'mode', { type: 'select', options: prof.modes.map((m) => [m.name, `${m.name} (${m.footprint} ch)`]), after: () => { changed('patch'); renderPatchSoon(true); } })));
      s1.appendChild(bindInput(f, 'invertPan', { type: 'checkbox', label: 'Invert pan', after: () => changed('patch') }));
      s1.appendChild(bindInput(f, 'invertTilt', { type: 'checkbox', label: 'Invert tilt', after: () => changed('patch') }));
      s1.appendChild(bindInput(f, 'independent', { type: 'checkbox', label: 'Independent – block cues and Release don’t touch it (hazers, house lights)', after: () => changed('patch') }));
      s1.appendChild(bindInput(f, 'disabled', { type: 'checkbox', label: 'Off – send nothing to this fixture (all its channels at 0). Cues keep it; turn it back on any time', after: () => { markDirty(); renderPatchSoon(); requestPlot(); log(`Fixture ${f.fid} ${f.name || ''} ${f.disabled ? 'disabled' : 'enabled'}`); } }));
      if (prof) {
        s1.appendChild(el(`<div class="help">${esc(prof.manufacturer)} ${esc(prof.model)} · ${esc(prof.source)} profile${inf.virtualDimmer ? ' · no dimmer channel: intensity scales the colour channels' : ''}</div>`));
        const chs = (inf.mode ? inf.mode.channels : []).map((c, i) => `<tr><td>${Number(f.address) + i}</td><td>${esc(c.name)}</td><td>${esc(c.fine ? (F.ATTR_LABEL[c.attr] || c.attr) + ' fine' : F.ATTR_LABEL[c.attr] || c.attr)}</td></tr>`).join('');
        s1.appendChild(el(`<details class="chlist"><summary>Channels</summary><table class="simple"><tr><th>DMX</th><th>Channel</th><th>Treated as</th></tr>${chs}</table></details>`));
        s1.appendChild(btn('Edit a copy of this profile…', () => profileEditor(prof, f)));
      }
    } else {
      const r = el('<div class="btnrow wrap"></div>');
      r.append(btn('Re-address in a row…', () => readdress(sel)), btn('Renumber…', () => renumber(sel)),
        btn(sel.every((f) => f.disabled) ? 'Turn them on' : 'Turn them off', () => { const off = !sel.every((f) => f.disabled); sel.forEach((f) => { f.disabled = off; }); markDirty(); renderPatch(); requestPlot(); log(`${sel.length} fixtures ${off ? 'disabled' : 'enabled'}`); }));
      s1.appendChild(r);
      const p = lighting.info.get(sel[0].id) && lighting.info.get(sel[0].id).profile;
      if (p && sel.every((f) => f.profile === sel[0].profile)) {
        s1.appendChild(field('Mode (all selected)', (() => { const s = document.createElement('select'); p.modes.forEach((m) => { const o = document.createElement('option'); o.value = m.name; o.textContent = `${m.name} (${m.footprint} ch)`; s.appendChild(o); }); s.value = sel[0].mode; s.onchange = () => { sel.forEach((f) => { f.mode = s.value; }); changed('patch'); renderPatch(); }; return s; })()));
      }
    }
    const movers = sel.filter((f) => { const inf = lighting.info.get(f.id); return inf && (inf.params.pan || inf.params.tilt); });
    if (movers.length) {
      const inf0 = lighting.info.get(movers[0].id), prof0 = inf0.profile || {};
      const lim0 = movers[0].limits || {};
      const pr = prof0.panRange || 540, tr = prof0.tiltRange || 270;
      const deg = (axis) => { const v = (lighting.last.get(movers[0].id) || {})[axis]; return v === undefined ? '?' : Math.round((v - 0.5) * (axis === 'pan' ? pr : tr)); };
      const sec = el(`<div class="limits"><h4>Position limits${movers.length > 1 ? ` (${movers.length} moving lights)` : ''}</h4>
        <div class="help">Degrees either side of centre. Cues, FX and the programmer can’t take the fixture past these – use them to keep beams out of the audience. Blank = no limit. Now: pan ${deg('pan')}°, tilt ${deg('tilt')}° (range ±${pr / 2}° / ±${tr / 2}°).</div></div>`);
      const row = (axis, label) => {
        const r = el(`<div class="limrow"><span>${label}</span><input type="number" step="1" placeholder="−${(axis === 'pan' ? pr : tr) / 2}"><span>to</span><input type="number" step="1" placeholder="${(axis === 'pan' ? pr : tr) / 2}"><span>°</span><button class="mini" title="Use where the fixture is pointing now as the lower limit">Low = now</button><button class="mini" title="Use where the fixture is pointing now as the upper limit">High = now</button></div>`);
        const [a, b] = r.querySelectorAll('input');
        const cur = lim0[axis] || [];
        a.value = Number.isFinite(Number(cur[0])) && cur[0] !== '' && cur[0] !== null ? cur[0] : ''; b.value = Number.isFinite(Number(cur[1])) && cur[1] !== '' && cur[1] !== null ? cur[1] : '';
        const save = () => {
          for (const f of movers) {
            f.limits = f.limits || {};
            const va = a.value === '' ? null : Number(a.value), vb = b.value === '' ? null : Number(b.value);
            if (va === null && vb === null) delete f.limits[axis]; else f.limits[axis] = [va, vb];
            if (!Object.keys(f.limits).length) delete f.limits;
          }
          markDirty();
        };
        a.onchange = save; b.onchange = save;
        const [lowB, highB] = r.querySelectorAll('button');
        lowB.onclick = () => { const d = deg(axis); if (d !== '?') { a.value = d; save(); } };
        highB.onclick = () => { const d = deg(axis); if (d !== '?') { b.value = d; save(); } };
        sec.appendChild(r);
      };
      if (inf0.params.pan) row('pan', 'Pan');
      if (inf0.params.tilt) row('tilt', 'Tilt');
      sec.appendChild(btn('Clear limits', () => { for (const f of movers) delete f.limits; markDirty(); renderPatchSide(); }, 'ghost'));
      s1.appendChild(sec);
    }
    if (sel.length) {
      const r2 = el('<div class="btnrow wrap"></div>');
      r2.append(btn('Select in programmer', () => { lighting.select(sel.map((f) => f.id)); setTab('programmer'); }), btn('Delete', () => deleteFixtures(sel), 'danger-text'));
      s1.appendChild(r2);
    }
    box.appendChild(s1);

    // groups
    const s2 = el('<div class="pside"><h3>Groups</h3><div class="glist"></div></div>');
    const gl = s2.querySelector('.glist');
    for (const g of L().groups) {
      const row = el(`<div class="grow"><input value="${esc(g.name)}"><span class="gcount">${g.fixtures.length}</span></div>`);
      const inp = row.querySelector('input');
      inp.oninput = () => { g.name = inp.value; markDirty(); };
      const sb = btn('Select', () => { ui.patchSel = [...g.fixtures]; renderPatch(); });
      const setb = btn('= selection', () => { if (!sel.length) return; g.fixtures = sel.map((f) => f.id); markDirty(); renderPatch(); }); setb.title = 'Make the group exactly the selected fixtures, in list order';
      const addb = btn('+', () => { for (const f of sel) if (!g.fixtures.includes(f.id)) g.fixtures.push(f.id); markDirty(); renderPatch(); }); addb.title = 'Add the selected fixtures';
      const remb = btn('−', () => { g.fixtures = g.fixtures.filter((x) => !ui.patchSel.includes(x)); markDirty(); renderPatch(); }); remb.title = 'Remove the selected fixtures';
      const up = btn('↑', () => { const i = L().groups.indexOf(g); if (i > 0) { L().groups.splice(i, 1); L().groups.splice(i - 1, 0, g); markDirty(); renderPatch(); } });
      const del = btn('✕', () => { if (confirm(`Delete group “${g.name}”? Cues that use it will lose those values.`)) { L().groups.splice(L().groups.indexOf(g), 1); markDirty(); renderPatch(); } }, 'danger-text');
      row.append(sb, setb, addb, remb, up, del);
      gl.appendChild(row);
    }
    const ng = btn(sel.length ? `New group from ${sel.length} selected` : 'New empty group', () => { L().groups.push({ id: nid('g'), name: 'Group ' + (L().groups.length + 1), fixtures: sel.map((f) => f.id) }); markDirty(); renderPatch(); });
    s2.appendChild(el('<div class="btnrow"></div>')).appendChild(ng);
    s2.appendChild(el('<div class="help">Group order is the order FX run across the fixtures. Cues can store values for whole groups, so changing a group changes those cues.</div>'));
    box.appendChild(s2);

    // DMX monitor
    const s3 = el('<div class="pside"><h3>DMX monitor</h3></div>');
    const unis = lighting.universes();
    if (!unis.length) s3.appendChild(el('<div class="help">Nothing patched.</div>'));
    else {
      const pick = document.createElement('select');
      unis.forEach((u) => { const o = document.createElement('option'); o.value = u; o.textContent = 'Universe ' + u; pick.appendChild(o); });
      pick.value = String(ui.monUni && unis.includes(ui.monUni) ? ui.monUni : unis[0]);
      pick.onchange = () => { ui.monUni = Number(pick.value); };
      s3.appendChild(pick);
      s3.appendChild(el('<div id="dmxMon" class="dmxmon"></div>'));
    }
    box.appendChild(s3);
  }
  let patchTimer = null;
  function renderPatchSoon(side) { clearTimeout(patchTimer); patchTimer = setTimeout(() => { renderPatchTable(); if (side) renderPatchSide(); }, 250); }
  setInterval(() => {
    const mon = $('#dmxMon'); if (!mon || ui.tab !== 'patch') return;
    const u = ui.monUni || lighting.universes()[0];
    const b = lighting.out.get(u) || new Uint8Array(512);
    let html = '';
    for (let i = 0; i < 512; i++) html += `<span class="${b[i] ? 'on' : ''}" title="${i + 1}: ${b[i]}">${b[i]}</span>`;
    mon.innerHTML = html;
  }, 200);

  function patchEvents() {
    $('#patchBody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]'); if (!tr) return;
      const id = tr.dataset.id;
      if (e.shiftKey && ui.patchSel.length) {
        const order = [...document.querySelectorAll('#patchBody tr[data-id]')].map((r) => r.dataset.id);
        const a = order.indexOf(ui.patchSel[ui.patchSel.length - 1]), b = order.indexOf(id);
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
        ui.patchSel = [...new Set([...ui.patchSel, ...range])];
      } else if (e.metaKey || e.ctrlKey) { const i = ui.patchSel.indexOf(id); if (i >= 0) ui.patchSel.splice(i, 1); else ui.patchSel.push(id); }
      else ui.patchSel = [id];
      renderPatch();
    });
    $('#patchAdd').onclick = addFixturesDialog;
    $('#patchImport').onclick = importProfiles;
    $('#patchCustom').onclick = () => profileEditor(null);
    $('#patchAll').onclick = () => { ui.patchSel = L().fixtures.map((f) => f.id); renderPatch(); };
    $('#patchAuto').onclick = autoSetupDialog;
    patchGridEvents();
  }
  function deleteFixtures(sel) {
    if (!confirm(`Delete ${sel.length} fixture(s)? Cues and palettes lose their values for them.`)) return;
    const ids = new Set(sel.map((f) => f.id));
    L().fixtures = L().fixtures.filter((f) => !ids.has(f.id));
    for (const g of L().groups) g.fixtures = g.fixtures.filter((f) => !ids.has(f));
    ui.patchSel = [];
    changed('patch'); renderPatch();
  }
  function readdress(sel) {
    const u = Number(prompt('Universe', sel[0].universe)); if (!u) return;
    const a = Number(prompt('Start address', sel[0].address)); if (!a) return;
    const gap = Number(prompt('Gap between fixtures (channels)', '0')) || 0;
    let addr = a;
    for (const f of [...sel].sort((x, y) => (Number(x.fid) || 0) - (Number(y.fid) || 0))) {
      const inf = lighting.info.get(f.id); f.universe = u; f.address = addr; addr += (inf && inf.mode ? inf.mode.footprint : 1) + gap;
    }
    changed('patch'); renderPatch();
  }
  function renumber(sel) {
    const s = Number(prompt('First fixture number', sel[0].fid)); if (!Number.isFinite(s)) return;
    [...sel].sort((x, y) => (Number(x.fid) || 0) - (Number(y.fid) || 0)).forEach((f, i) => { f.fid = s + i; });
    markDirty(); renderPatch();
  }

  // ---------- fixture library / add dialog ----------
  async function loadIndex() { if (!ui.libIndex) ui.libIndex = (await window.api.fixtureIndex()).fixtures || []; return ui.libIndex; }
  async function profileFromLibrary(entry) {
    const key = (entry.s === 'Q' ? 'qlc:' : 'ofl:') + entry.p;
    if (L().profiles[key]) return L().profiles[key];
    const text = await window.api.fixtureRead(entry.p);
    if (entry.s === 'Q') return F.parseQxf(text, key);
    return F.parseOfl(JSON.parse(text), key, entry.m);
  }
  async function addFixturesDialog() {
    const idx = await loadIndex();
    const showProfiles = Object.values(L().profiles);
    openModal(`<h2>Add fixtures</h2>
      <div class="addfx">
        <div class="addfx-left">
          <div class="inline"><input id="afSearch" placeholder="Search manufacturer or model, e.g. “chauvet slimpar” or “robe spot”"><select id="afSrc" class="fixed" style="width:130px"><option value="">All sources</option><option value="show">In this show</option><option value="G">Generic</option><option value="Q">QLC+</option><option value="O">Open Fixture Library</option></select></div>
          <div id="afList" class="aflist"></div>
          <div class="btnrow"><button id="afImport">Import file (.qxf / OFL .json / .gdtf)…</button><button id="afCustom">New custom profile…</button></div>
        </div>
        <div class="addfx-right" id="afDetail"><div class="help">Choose a fixture type on the left.</div></div>
      </div>
      <div class="modal-actions"><button id="afClose">Close</button></div>`, (root) => {
      const list = $('#afList', root), detail = $('#afDetail', root);
      const items = [
        ...showProfiles.map((p) => ({ kind: 'show', p, label: `${p.manufacturer} ${p.model}`, src: p.source, t: p.type })),
        ...F.GENERIC.map((p) => ({ kind: 'G', p, label: `${p.manufacturer} ${p.model}`, src: 'Generic', t: p.type })),
        ...idx.map((e) => ({ kind: e.s, e, label: `${e.m} ${e.n}`, src: e.s === 'Q' ? 'QLC+' : 'OFL', t: e.t }))
      ];
      let chosen = null;
      const render = () => {
        const q = $('#afSearch', root).value.toLowerCase().split(/\s+/).filter(Boolean);
        const src = $('#afSrc', root).value;
        const hits = items.filter((it) => (!src || it.kind === src) && q.every((w) => it.label.toLowerCase().includes(w) || (it.t || '').toLowerCase().includes(w))).slice(0, 300);
        list.innerHTML = hits.map((it, i) => `<div class="afrow" data-i="${i}"><span>${esc(it.label)}</span><span class="afmeta">${esc(it.t || '')} · ${esc(it.src)}</span></div>`).join('') || '<div class="help" style="padding:10px">No matches. Try fewer words, import a file, or make a custom profile.</div>';
        list.onclick = async (e) => {
          const r = e.target.closest('.afrow'); if (!r) return;
          list.querySelectorAll('.afrow').forEach((x) => x.classList.toggle('on', x === r));
          const it = hits[Number(r.dataset.i)];
          try { chosen = it.p || await profileFromLibrary(it.e); } catch (err) { detail.innerHTML = `<div class="help warnline">Couldn’t read that profile: ${esc(err.message)}</div>`; return; }
          showDetail(chosen);
        };
      };
      const showDetail = (prof) => {
        const nextFid = Math.max(0, ...L().fixtures.map((f) => Number(f.fid) || 0)) + 1;
        detail.innerHTML = `<h3>${esc(prof.manufacturer)} ${esc(prof.model)}</h3><div class="help">${esc(prof.type || '')} · ${esc(prof.source)} profile</div>
          <div class="field"><label>Mode</label><select id="afMode">${prof.modes.map((m) => `<option>${esc(m.name)}</option>`).join('')}</select><div class="help" id="afModeInfo"></div></div>
          <div class="row2"><div class="field"><label>How many</label><input id="afQty" type="number" value="1" min="1"></div><div class="field"><label>First fixture #</label><input id="afFid" type="number" value="${nextFid}"></div></div>
          <div class="row2"><div class="field"><label>Universe</label><input id="afUni" type="number" value="1" min="1"></div><div class="field"><label>Start address</label><input id="afAddr" type="number" min="1" max="512"></div></div>
          <div class="field"><label>Name</label><input id="afName" value="${esc(prof.model)}"></div>
          <div class="check"><input type="checkbox" id="afGroup" checked><label for="afGroup">Also make a group of them</label></div>
          <div class="btnrow"><button class="primary" id="afAdd">Add to patch</button></div>`;
        const modeSel = $('#afMode', detail), info = $('#afModeInfo', detail), uni = $('#afUni', detail), addr = $('#afAddr', detail);
        const upd = () => {
          const m = prof.modes.find((x) => x.name === modeSel.value) || prof.modes[0];
          info.textContent = `${m.footprint} channels: ` + m.channels.slice(0, 24).map((c) => c.name).join(', ') + (m.channels.length > 24 ? '…' : '');
          const a = lighting.nextFreeAddress(Number(uni.value) || 1, m.footprint);
          addr.value = a || '';
        };
        modeSel.onchange = upd; uni.onchange = upd; upd();
        $('#afAdd', detail).onclick = () => {
          const m = prof.modes.find((x) => x.name === modeSel.value) || prof.modes[0];
          const qty = Math.max(1, Number($('#afQty', detail).value) || 1);
          let a = Number(addr.value) || 1; const u = Number(uni.value) || 1;
          let fid = Number($('#afFid', detail).value) || 1;
          if (a + qty * m.footprint - 1 > 512 && !confirm('Those fixtures run past address 512 – add them anyway?')) return;
          if (!F.GENERIC.includes(prof)) L().profiles[prof.key] = prof;
          else L().profiles[prof.key] = JSON.parse(JSON.stringify(prof));
          const ids = [];
          const nm = $('#afName', detail).value || prof.model;
          for (let i = 0; i < qty; i++) {
            const f = { id: nid('f'), fid: fid++, name: qty > 1 ? `${nm} ${i + 1}` : nm, profile: prof.key, mode: m.name, universe: u, address: a, invertPan: false, invertTilt: false };
            a += m.footprint;
            L().fixtures.push(f); ids.push(f.id);
          }
          if ($('#afGroup', detail).checked) L().groups.push({ id: nid('g'), name: nm, fixtures: ids });
          changed('patch'); ui.patchSel = ids; renderPatch();
          log(`Patched ${qty} × ${prof.manufacturer} ${prof.model} (${m.name})`);
          upd(); $('#afFid', detail).value = fid;
        };
      };
      $('#afSearch', root).oninput = render; $('#afSrc', root).onchange = render;
      $('#afClose', root).onclick = closeModal;
      $('#afImport', root).onclick = async () => { const ps = await importProfiles(); if (ps && ps[0]) { chosen = ps[0]; showDetail(ps[0]); } };
      $('#afCustom', root).onclick = () => profileEditor(null);
      render(); $('#afSearch', root).focus();
    });
  }
  async function importProfiles() {
    const files = await window.api.fixtureImport();
    const out = [];
    for (const f of files) {
      if (f.error) { alert(`${f.name}: ${f.error}`); continue; }
      try {
        const key = 'import:' + nid('');
        const prof = f.kind === 'qxf' ? F.parseQxf(f.text, key) : f.kind === 'gdtf' ? F.parseGdtf(f.text, key) : F.parseOfl(JSON.parse(f.text), key, '');
        if (!prof.modes.length) throw new Error('no DMX modes found');
        prof.source = (f.kind === 'qxf' ? 'QLC+' : f.kind === 'gdtf' ? 'GDTF' : 'OFL') + ' (imported)';
        L().profiles[key] = prof; out.push(prof);
        log(`Imported ${prof.manufacturer} ${prof.model} (${prof.modes.length} modes)`);
      } catch (err) { alert(`${f.name}: ${err.message}`); }
    }
    if (out.length) markDirty();
    return out;
  }

  // ---------- auto-create groups & palettes ----------
  const AUTO_COLOURS = [['Red', '#ff0000'], ['Orange', '#ff6a00'], ['Amber', '#ffaa00'], ['Yellow', '#ffff00'], ['Lime', '#aaff00'], ['Green', '#00ff00'], ['Cyan', '#00ffff'],
    ['Light Blue', '#7ec8ff'], ['Blue', '#0000ff'], ['Lavender', '#b48cff'], ['Purple', '#8a00ff'], ['Magenta', '#ff00ff'], ['Pink', '#ff5fa8'], ['Warm White', '#ffd9a0'], ['White', '#ffffff'], ['Cool White', '#dfefff']];
  function autoSetupDialog() {
    if (!L().fixtures.length) { alert('Patch your fixtures first, then auto-create.'); return; }
    openModal(`<h2>Auto-create groups &amp; palettes</h2>
      <div class="help">Builds starter groups and palettes from the fixtures you’ve patched. Colour, intensity and beam palettes work on any fixture type, including ones you patch later. Run it again after re-patching – it updates its own palettes and won’t duplicate groups. Anything you’ve recorded yourself is left alone.</div>
      <div class="check"><input type="checkbox" id="asG" checked><label for="asG"><b>Groups</b> – one for each fixture type, plus all movers. (Odd / even / left / right are selection filters under the plot, so they work on any selection.)</label></div>
      ${L().groups.some((g) => g.auto && / (odd|even|left|right)$/.test(g.name)) ? '<div class="check"><input type="checkbox" id="asOld" checked><label for="asOld">Remove the old auto-made odd / even / left / right groups (any a cue uses are kept)</label></div>' : ''}
      <div class="check"><input type="checkbox" id="asI" checked><label for="asI"><b>Intensity</b> – Off, 25%, 50%, 75%, Full</label></div>
      <div class="check"><input type="checkbox" id="asC" checked><label for="asC"><b>Colours</b> – converted for RGB, CMY and colour-wheel fixtures (nearest wheel colour)</label></div>
      <div class="swatches big" id="asCols">${AUTO_COLOURS.map(([n, h], i) => `<label class="swpick" title="${n}"><input type="checkbox" data-i="${i}" checked><span class="swatch" style="background:${h}"></span><span>${n}</span></label>`).join('')}</div>
      <div class="check"><input type="checkbox" id="asB" checked><label for="asB"><b>Beam</b> – Narrow, Mid, Wide (zoom, the right way round for each fixture) and Open (no gobo, prism or frost)</label></div>
      <div class="check"><input type="checkbox" id="asP" checked><label for="asP"><b>Position</b> – Centre (record your real positions on site)</label></div>
      <div class="check"><input type="checkbox" id="asF" checked><label for="asF"><b>FX library</b> – add any missing built-in effects (pulse, chase, wave, sparkle, circle, oval, figure 8, square, sweeps, ballyhoo, rainbow…)</label></div>
      <div class="modal-actions"><button id="asCancel">Cancel</button><button class="primary" id="asGo">Create</button></div>`, (root) => {
      $('#asCancel', root).onclick = closeModal;
      $('#asGo', root).onclick = () => {
        const colourList = [...root.querySelectorAll('#asCols input')].filter((i) => i.checked).map((i) => AUTO_COLOURS[Number(i.dataset.i)]);
        const made = lighting.autoSetup({ removeOld: !!($('#asOld', root) && $('#asOld', root).checked), groups: $('#asG', root).checked, intensity: $('#asI', root).checked, colours: $('#asC', root).checked, colourList, beam: $('#asB', root).checked, position: $('#asP', root).checked, fx: $('#asF', root).checked });
        markDirty(); closeModal();
        log(`Auto-created ${made.groups} group(s), ${made.palettes} new palette(s), ${made.fx} FX (existing auto palettes updated)`);
        if (made.removed !== undefined) log(`Removed ${made.removed} old odd/even/left/right group(s)${made.kept.length ? ` – kept ${made.kept.join(', ')} because cues use ${made.kept.length === 1 ? 'it' : 'them'}` : ''}`);
        if (ui.tab === 'patch') renderPatch(); else setTab('palettes');
      };
    });
  }

  // ---------- custom profile editor ----------
  function profileEditor(base, forFixture) {
    const prof = base ? JSON.parse(JSON.stringify(base)) : { key: '', source: 'Custom', manufacturer: 'Custom', model: 'New fixture', type: 'Color Changer', panRange: 540, tiltRange: 270, modes: [{ name: 'Mode 1', channels: [F.finishChannel({ name: 'Dimmer', attr: 'dimmer', caps: [] })] }] };
    prof.key = 'custom:' + nid(''); prof.source = 'Custom';
    if (base) prof.model = base.model + ' (edited)';
    let mi = 0;
    const attrOpts = F.ALL_ATTRS.map((a) => `<option value="${a}">${esc(F.ATTR_LABEL[a])}</option>`).join('');
    openModal(`<h2>${base ? 'Edit a copy of a profile' : 'New custom profile'}</h2>
      <div class="row3"><div class="field"><label>Manufacturer</label><input id="peMan"></div><div class="field"><label>Model</label><input id="peModel"></div><div class="field"><label>Type</label><select id="peType">${['Color Changer', 'Moving Head', 'Dimmer', 'Scanner', 'Strobe', 'Hazer', 'Smoke', 'LED Bar', 'Effect', 'Other'].map((t) => `<option>${t}</option>`).join('')}</select></div></div>
      <div class="row3"><div class="field"><label>Pan range (°)</label><input id="pePan" type="number"></div><div class="field"><label>Tilt range (°)</label><input id="peTilt" type="number"></div><div class="field"><label>Mode</label><div class="inline"><select id="peMode"></select><button id="peAddMode" class="fixed">+</button></div></div></div>
      <div class="field"><label>Mode name</label><input id="peModeName"></div>
      <table class="simple pe"><thead><tr><th>#</th><th>Channel name</th><th>Attribute</th><th>16-bit fine</th><th>Default</th><th>Ranges (from-to label #colour, one per line)</th><th></th></tr></thead><tbody id="peRows"></tbody></table>
      <div class="btnrow"><button id="peAddCh">+ Channel</button></div>
      <div class="help">Pick what each channel does. A “fine” channel is the low byte of the attribute above it (16-bit pan/tilt). Ranges label wheel slots and shutter states, e.g. <code>0-9 Open</code>, <code>10-19 Red #ff0000</code>, <code>20-250 Strobe slow to fast</code>.</div>
      <div class="modal-actions"><button id="peCancel">Cancel</button><button class="primary" id="peSave">Save profile${forFixture ? ' and use it for this fixture' : ''}</button></div>`, (root) => {
      $('#peMan', root).value = prof.manufacturer; $('#peModel', root).value = prof.model; $('#peType', root).value = prof.type || 'Other';
      $('#pePan', root).value = prof.panRange || 540; $('#peTilt', root).value = prof.tiltRange || 270;
      const rows = $('#peRows', root);
      const modeSel = $('#peMode', root), modeName = $('#peModeName', root);
      const renderModes = () => { modeSel.innerHTML = prof.modes.map((m, i) => `<option value="${i}">${esc(m.name)}</option>`).join(''); modeSel.value = String(mi); modeName.value = prof.modes[mi].name; };
      const renderRows = () => {
        const m = prof.modes[mi];
        rows.innerHTML = '';
        m.channels.forEach((c, i) => {
          const tr = el(`<tr><td>${i + 1}</td><td><input class="pn"></td><td><select class="pa">${attrOpts}</select></td><td><input type="checkbox" class="pf"></td><td><input class="pd" type="number" min="0" max="255" style="width:64px"></td><td><textarea class="pr" rows="2"></textarea></td><td><button class="px">✕</button></td></tr>`);
          tr.querySelector('.pn').value = c.name; tr.querySelector('.pa').value = c.attr; tr.querySelector('.pf').checked = !!c.fine; tr.querySelector('.pd').value = c.def ?? 0;
          tr.querySelector('.pr').value = (c.caps || []).map((x) => `${x.min}-${x.max} ${x.label}${x.color ? ' ' + x.color : ''}`).join('\n');
          tr.querySelector('.pn').oninput = (e) => { c.name = e.target.value; };
          tr.querySelector('.pa').onchange = (e) => { c.attr = e.target.value; };
          tr.querySelector('.pf').onchange = (e) => { c.fine = e.target.checked; };
          tr.querySelector('.pd').oninput = (e) => { c.def = Number(e.target.value) || 0; };
          tr.querySelector('.pr').oninput = (e) => {
            c.caps = e.target.value.split('\n').map((line) => {
              const mm = /^\s*(\d+)\s*-\s*(\d+)\s+(.*?)\s*(#[0-9a-f]{6})?\s*$/i.exec(line); if (!mm) return null;
              const label = mm[3];
              return { min: +mm[1], max: +mm[2], label, kind: /^open/i.test(label) ? 'open' : /^close/i.test(label) ? 'closed' : /strobe|pulse/i.test(label) ? 'strobe' : 'slot', ...(mm[4] ? { color: mm[4].toLowerCase() } : {}) };
            }).filter(Boolean);
          };
          tr.querySelector('.px').onclick = () => { m.channels.splice(i, 1); renderRows(); };
          rows.appendChild(tr);
        });
      };
      modeSel.onchange = () => { mi = Number(modeSel.value); renderModes(); renderRows(); };
      modeName.oninput = () => { prof.modes[mi].name = modeName.value; modeSel.options[mi].textContent = modeName.value; };
      $('#peAddMode', root).onclick = () => { prof.modes.push({ name: 'Mode ' + (prof.modes.length + 1), channels: JSON.parse(JSON.stringify(prof.modes[mi].channels)) }); mi = prof.modes.length - 1; renderModes(); renderRows(); };
      $('#peAddCh', root).onclick = () => { prof.modes[mi].channels.push({ name: 'Channel ' + (prof.modes[mi].channels.length + 1), attr: 'other', fine: false, def: 0, caps: [] }); renderRows(); };
      $('#peCancel', root).onclick = closeModal;
      $('#peSave', root).onclick = () => {
        prof.manufacturer = $('#peMan', root).value; prof.model = $('#peModel', root).value; prof.type = $('#peType', root).value;
        prof.panRange = Number($('#pePan', root).value) || 540; prof.tiltRange = Number($('#peTilt', root).value) || 270;
        prof.modes.forEach((m) => { m.channels = F.linkFine(m.channels.map((c) => F.finishChannel({ name: c.name, attr: c.attr, fine: !!c.fine, def: c.def, caps: c.caps || [] }))); });
        F.finishProfile(prof);
        L().profiles[prof.key] = prof;
        if (forFixture) { forFixture.profile = prof.key; if (!prof.modes.some((m) => m.name === forFixture.mode)) forFixture.mode = prof.modes[0].name; }
        changed('patch'); closeModal(); renderPatch();
        log(`Saved custom profile ${prof.manufacturer} ${prof.model}`);
      };
      renderModes(); renderRows();
    });
  }

  // ---------- settings section ----------
  async function settingsSection(root) {
    const ifs = await window.api.dmxInterfaces();
    const st = await window.api.dmxStatus();
    const s = state.settings;
    const box = el(`<div><h4>Lighting output (Art-Net / sACN)</h4>
      <div class="check"><input type="checkbox" id="lsOn" ${s.dmxEnabled ? 'checked' : ''}><label for="lsOn"><b>Send DMX from this computer</b> – leave off until you’re connected to the lighting network${s.backupMode ? ' (backup mode is on, so nothing is sent anyway)' : ''}</label></div>
      <div class="field"><label>Network interface (this computer)</label><select id="lsIf"><option value="">Automatic</option>${ifs.map((i) => `<option value="${esc(i.address)}" ${i.address === s.dmxIface ? 'selected' : ''}>${esc(i.name)} – ${esc(i.address)} (broadcast ${esc(i.broadcast)})</option>`).join('')}</select></div>
      <div class="field"><label>Outputs for this show (one row per ShowCue universe)</label><div id="lsOuts"></div><button id="lsAdd">+ Add output</button></div>
      <div class="help">Art-Net “Universe” is the 15-bit port-address (0 = Net 0, Sub-net 0, Universe 0). sACN uses multicast unless you give an IP. Status: ${st.enabled ? (st.blocked ? 'blocked (backup mode)' : `sending · ${st.packets} packets`) : 'off'}${st.errors ? ` · ${st.errors} errors (${esc(st.lastError)})` : ''}.</div></div>`);
    root.appendChild(box);
    const outs = $('#lsOuts', box);
    const renderOuts = () => {
      outs.innerHTML = '<div class="out-row out-head"><span>On</span><span>Universe</span><span>Protocol</span><span>Send to</span><span>IP (unicast)</span><span>Art-Net / sACN #</span><span></span></div>';
      L().outputs.forEach((o, i) => {
        const r = el(`<div class="out-row"><input type="checkbox"><input type="number" min="1" class="ou"><select class="op"><option value="artnet">Art-Net</option><option value="sacn">sACN</option></select><select class="od"></select><input class="oi" placeholder="e.g. 2.0.0.10"><input type="number" class="on" min="0"><button>✕</button></div>`);
        const [en, u, p, d, ip, num, x] = r.children;
        en.checked = o.enabled !== false; u.value = o.universe; p.value = o.protocol; ip.value = o.ip || '';
        const fillDest = () => { d.innerHTML = o.protocol === 'sacn' ? '<option value="multicast">Multicast</option><option value="unicast">Unicast IP</option>' : '<option value="broadcast">Broadcast (subnet)</option><option value="limited">Broadcast 255.255.255.255</option><option value="unicast">Unicast IP</option>'; if (![...d.options].some((op) => op.value === o.dest)) o.dest = d.options[0].value; d.value = o.dest; num.value = o.protocol === 'sacn' ? o.sacnUniverse : o.artnet; };
        fillDest();
        const save = () => { markDirty(); window.api.dmxOutputs(L().outputs, null); };
        en.onchange = () => { o.enabled = en.checked; save(); };
        u.oninput = () => { o.universe = Number(u.value) || 1; save(); };
        p.onchange = () => { o.protocol = p.value; fillDest(); save(); };
        d.onchange = () => { o.dest = d.value; save(); };
        ip.oninput = () => { o.ip = ip.value.trim(); save(); };
        num.oninput = () => { if (o.protocol === 'sacn') o.sacnUniverse = Number(num.value) || 1; else o.artnet = Number(num.value) || 0; save(); };
        x.onclick = () => { L().outputs.splice(i, 1); save(); renderOuts(); };
        outs.appendChild(r);
      });
    };
    renderOuts();
    $('#lsAdd', box).onclick = () => { const n = Math.max(0, ...L().outputs.map((o) => Number(o.universe) || 0)) + 1; L().outputs.push({ id: nid('o'), universe: n, protocol: 'artnet', dest: 'broadcast', ip: '', artnet: n - 1, sacnUniverse: n, priority: 100, enabled: true }); markDirty(); window.api.dmxOutputs(L().outputs, null); renderOuts(); };
    $('#lsOn', box).onchange = (e) => applySettings({ dmxEnabled: e.target.checked });
    $('#lsIf', box).onchange = (e) => applySettings({ dmxIface: e.target.value });
  }

  // ---------- light cue inspector (called by app.js) ----------
  function describeSpec(spec) {
    const parts = [];
    for (const [k, v] of Object.entries(spec || {})) {
      if (k[0] === '@') { const p = lighting.palette(v.p); parts.push(`${KIND_LABEL[k.slice(1)] || k.slice(1)}: ${p ? p.name : '(deleted palette)'}`); }
    }
    if (spec && typeof spec.dimmer === 'number') parts.push(`I ${pct(spec.dimmer)}%`);
    const feats = new Set(Object.keys(spec || {}).filter((k) => k[0] !== '@' && k !== 'dimmer').map((k) => F.ATTR_FEATURE[k] || 'other'));
    for (const f of feats) parts.push(`${f} values`);
    return parts.join(' · ');
  }
  // the palettes a light cue (or look) uses: [{ id, kind, name }] in the order they appear
  function palettesIn(light) {
    const out = new Map();
    const scan = (spec) => { for (const [k, v] of Object.entries(spec || {})) if (k[0] === '@' && v && v.p && !out.has(v.p)) { const p = lighting.palette(v.p); out.set(v.p, { id: v.p, kind: k.slice(1), name: p ? p.name : '(deleted palette)' }); } };
    for (const spec of Object.values((light && light.groups) || {})) scan(spec);
    for (const spec of Object.values((light && light.fixtures) || {})) scan(spec);
    return [...out.values()];
  }
  // the light cues that use a palette
  function cuesUsingPalette(pid) { return allCues().filter((c) => c.type === 'light' && palettesIn(c.light).some((p) => p.id === pid)); }
  function lightSummary(light) {
    if (!light) return 'empty';
    const pals = palettesIn(light).map((p) => p.name);
    const g = Object.keys(light.groups || {}).length, f = Object.keys(light.fixtures || {}).length, fx = (light.fx || []).length;
    const bits = [];
    if (g) bits.push(`${g} group${g === 1 ? '' : 's'}`);
    if (f) bits.push(`${f} fixture${f === 1 ? '' : 's'}`);
    if (fx) bits.push(`${fx} FX`);
    if (light.block) bits.push('block');
    return (pals.length ? pals.join(', ') + ' — ' : '') + (bits.join(', ') || 'empty') + ` · ${Number(light.fade) || 0}s`;
  }
  function inspectLight(ins, c) {
    const lt = c.light = c.light || emptyLight();
    lt.fades = lt.fades || {};
    ins.appendChild(el('<h4>Light cue</h4>'));
    const r = el('<div class="row2"></div>');
    r.appendChild(field('Fade (s)', bindInput(lt, 'fade', { type: 'number', step: '0.1' })));
    ins.appendChild(r);
    const r2 = el('<div class="row2"></div>');
    for (const k of ['intensity', 'colour', 'position', 'beam']) r2.appendChild(field(`${KIND_LABEL[k]} fade (blank = same)`, bindInput(lt.fades, k, { type: 'number', step: '0.1', allowBlank: true })));
    ins.appendChild(r2);
    ins.appendChild(bindInput(lt, 'block', { type: 'checkbox', label: 'Block – everything not in this cue goes to its default' }));
    ins.appendChild(bindInput(lt, 'clearFx', { type: 'checkbox', label: 'Stop FX from earlier cues' }));
    const pals = palettesIn(lt);
    if (pals.length) {
      const pb = el('<div class="lpals"><span class="lpals-h">Palettes used</span></div>');
      for (const p of pals) {
        const chip = el(`<button class="lpal k-${esc(p.kind)}" title="${esc(KIND_LABEL[p.kind] || p.kind)} palette – click to open it">${esc(p.name)}</button>`);
        chip.onclick = () => { if (!lighting.palette(p.id)) return; ui.palEdit = { type: 'pal', id: p.id }; setTab('palettes'); };
        pb.appendChild(chip);
      }
      ins.appendChild(pb);
    }
    const list = el('<div class="lcontents"></div>');
    const row = (label, spec, del) => { const d = el(`<div class="lrow"><span class="lname">${esc(label)}</span><span class="ldesc">${esc(describeSpec(spec))}</span></div>`); const x = btn('✕', del, 'ghost'); x.title = 'Remove from this cue'; d.appendChild(x); list.appendChild(d); };
    for (const [gid, spec] of Object.entries(lt.groups || {})) { const g = lighting.group(gid); row(g ? `Group: ${g.name}` : 'Group (deleted)', spec, () => { delete lt.groups[gid]; markDirty(); renderInspector(); renderList(); }); }
    for (const [fid, spec] of Object.entries(lt.fixtures || {})) { const f = lighting.fixture(fid); row(f ? `${f.fid} ${f.name || ''}` : 'Fixture (deleted)', spec, () => { delete lt.fixtures[fid]; markDirty(); renderInspector(); renderList(); }); }
    (lt.fx || []).forEach((ref, i) => { const d = lighting.fxDef(ref); const tg = (ref.targets.groups || []).map((g) => (lighting.group(g) || {}).name).concat((ref.targets.fixtures || []).length ? [`${ref.targets.fixtures.length} fixtures`] : []).join(', '); const dv = el(`<div class="lrow"><span class="lname">FX: ${esc(d.name || '')}</span><span class="ldesc">${esc(tg)}${ref.stop ? ' · stop' : ''}</span></div>`); const x = btn('✕', () => { lt.fx.splice(i, 1); markDirty(); renderInspector(); renderList(); }, 'ghost'); dv.appendChild(x); list.appendChild(dv); });
    if (!list.children.length) list.appendChild(el('<div class="help">Empty. Set a look in the Programmer, then use Update below (or Record there).</div>'));
    ins.appendChild(list);
    const b = el('<div class="btnrow wrap"></div>');
    b.append(
      btn('What’s in this cue…', () => cueInspector(c), 'primary'),
      btn('Load into programmer', () => { loadCueForEdit(c); setTab('programmer'); }),
      btn('Update (merge programmer)', () => { if (!lighting.prog.size && !lighting.progFx.size) { alert('The programmer is empty.'); return; } lighting.mergeLight(lt, lighting.progToLight(false)); markDirty(); renderInspector(); renderList(); log(`Updated “${c.name}”`); }),
      btn('Replace with programmer', () => { if (!lighting.prog.size && !lighting.progFx.size) { alert('The programmer is empty.'); return; } const d = lighting.progToLight(false); lt.groups = d.groups; lt.fixtures = d.fixtures; lt.fx = d.fx; markDirty(); renderInspector(); renderList(); log(`Replaced “${c.name}”`); }),
      btn('Save to Looks library', () => { const look = { id: nid('look'), number: (L().looks.reduce((m, x) => Math.max(m, Number(x.number) || 0), 0) + 1), name: c.name || 'Look', light: JSON.parse(JSON.stringify(lt)) }; L().looks.push(look); markDirty(); toast(`Stored “${look.name}” in the Looks library`); })
    );
    ins.appendChild(b);
  }

  // ---------- keyboard on lighting tabs ----------
  function handleKey(e) {
    if (ui.tab !== 'programmer' && ui.tab !== 'palettes') return false;
    const k = e.key.toLowerCase();
    if (k === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey) { clearPress('C key'); return true; }
    if (k === 'l' && !e.metaKey && !e.ctrlKey) { lighting.locate(); return true; }
    if (k === 'r' && !e.metaKey && !e.ctrlKey) { recordCueDialog(); return true; }
    if (k === ']' ) { stepSel(1); return true; }
    // selection filters: O odd, E even, Shift+← / → left / right half, Shift+↑ / ↓ upstage / downstage, I invert, Backspace back
    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      if (k === 'o') { selFilter('odd'); return true; }
      if (k === 'e') { selFilter('even'); return true; }
      if (k === 'i') { selFilter('invert'); return true; }
      if (e.shiftKey && e.key === 'ArrowLeft') { selFilter('left'); return true; }
      if (e.shiftKey && e.key === 'ArrowRight') { selFilter('right'); return true; }
      if (e.shiftKey && e.key === 'ArrowUp') { selFilter('upstage'); return true; }
      if (e.shiftKey && e.key === 'ArrowDown') { selFilter('downstage'); return true; }
      if (e.key === 'Backspace' && ui.filterStack && ui.filterStack.length) { selFilter('back'); return true; }
    }
    if (k === '[') { stepSel(-1); return true; }
    return false;
  }

  // ---------- editing an existing cue: Load into programmer → adjust → Update cue ----------
  function editCue() { const f = ui.editCue && findCue(ui.editCue); return f && f.cue.type === 'light' ? f.cue : null; }
  function loadCueForEdit(c, part) {
    lighting.loadLightToProgrammer(part || c.light || emptyLight());
    ui.editCue = c.id;
    log(`Loaded “${c.name}” into the programmer`); toast(`Editing “${c.number ? c.number + ' ' : ''}${c.name}” – adjust, then Update cue`);
    renderSelBar();
  }
  function updateEditCue(how = 'merge') {
    const c = editCue(); if (!c) return;
    if (!lighting.prog.size && !lighting.progFx.size) { toast('The programmer is empty'); return; }
    c.light = c.light || emptyLight();
    if (how === 'replace') { const d = lighting.progToLight(false); c.light = { ...c.light, groups: d.groups, fixtures: d.fixtures, fx: d.fx }; }
    else lighting.mergeLight(c.light, lighting.progToLight(false));
    markDirty(); renderList(); renderInspector();
    const t = `${how === 'replace' ? 'Replaced' : 'Updated'} “${c.number ? c.number + ' ' : ''}${c.name}”`;
    log(t); toast(t);
  }
  function editCueMenu(e) {
    e.preventDefault(); e.stopPropagation();
    const c = editCue(); if (!c) return;
    ContextMenu.show(e.clientX, e.clientY, [
      { header: `Editing ${c.number ? c.number + ' · ' : ''}${c.name}` },
      { label: 'Update: merge the programmer in', action: () => updateEditCue('merge') },
      { label: 'Replace the cue with the programmer', action: () => updateEditCue('replace') },
      { label: 'Show the cue', action: () => { setTab('cues'); select(c.id, { movePlayhead: false }); } },
      '-',
      { label: 'Stop editing this cue', action: () => { ui.editCue = null; renderSelBar(); } }
    ]);
  }
  function grabStage() {
    if (!lighting.selection.length) { toast('Select the fixtures to grab first'); return; }
    const n = lighting.progGrabStage();
    toast(n ? `Grabbed ${n} fixture${n === 1 ? '' : 's'} from stage` : 'Nothing on stage for those fixtures');
    log(`Grabbed ${n} fixtures from stage`);
  }

  // ---------- Clear, like a console: first press clears the selection, the next clears the programmer ----------
  let lastClear = 0;
  // Park: hold fixtures at a level on the rig (rehearsal face light etc.) without touching any cue
  function parkDialog() {
    const sel = lighting.selection.filter((fid) => lighting.info.has(fid));
    const name = (fid) => { const f = lighting.fixture(fid); return f ? `${f.fid} ${f.name || ''}`.trim() : '?'; };
    const parked = [...lighting.park.entries()];
    const firstProg = sel.map((fid) => lighting.progValue(fid, 'dimmer')).find((v) => typeof v === 'number');
    const lv0 = Math.round(((firstProg ?? (ui.parkLevel ?? 1))) * 100);
    openModal(`<h2>Park fixtures</h2>
      <div class="help">Parked fixtures stay at the level you set on the rig, whatever the cues, FX and programmer do. Use it to keep face light up while you program during rehearsals. Cues still keep and play their own values for these fixtures, and recording, Update and Grab from stage ignore the park. Parking isn’t saved with the show, and Grand Master and Blackout still apply.</div>
      <div class="field"><label>Selected: ${sel.length ? esc(sel.map(name).join(', ')) : '<i>nothing selected</i>'}</label></div>
      <div class="row2"><div class="field"><label>Park at (%)</label><input id="pkLevel" type="number" min="0" max="100" step="1" value="${lv0}"></div><div></div></div>
      <div class="btnrow wrap"><button id="pkSet" class="primary" ${sel.length ? '' : 'disabled'}>Park selected</button><button id="pkOff" ${sel.some((f) => lighting.park.has(f)) ? '' : 'disabled'}>Release selected</button></div>
      <h4 style="margin-top:14px">Parked now</h4>
      ${parked.length ? `<table class="simple"><tr><th>Fixture</th><th>Level</th></tr>${parked.map(([fid, v]) => `<tr><td>${esc(name(fid))}</td><td>${Math.round(v * 100)}%</td></tr>`).join('')}</table>` : '<div class="help">Nothing is parked.</div>'}
      <div class="modal-actions"><button id="pkAll" class="danger" ${parked.length ? '' : 'disabled'}>Release all</button><button id="pkClose">Close</button></div>`, (root) => {
      const lvl = () => Math.max(0, Math.min(100, Number($('#pkLevel', root).value) || 0)) / 100;
      $('#pkSet', root).onclick = () => { ui.parkLevel = lvl(); lighting.parkSet(sel, lvl()); log(`Parked ${sel.length} fixture${sel.length === 1 ? '' : 's'} at ${Math.round(lvl() * 100)}%`, 'err'); closeModal(); };
      $('#pkOff', root).onclick = () => { lighting.parkRelease(sel); log(`Released ${sel.length} parked fixture${sel.length === 1 ? '' : 's'}`); closeModal(); };
      $('#pkAll', root).onclick = () => { lighting.parkRelease(); log('Released all parked fixtures'); closeModal(); };
      $('#pkClose', root).onclick = closeModal;
    });
  }
  function clearPress(src) {
    const t = performance.now(), quick = t - lastClear < 450; lastClear = t;
    if (lighting.selection.length && !quick) { lighting.select([]); toast('Selection cleared – Clear again (or double-click) clears the programmer'); return; }
    lighting.select([]); lighting.progClear(); ui.editCue = null; renderSelBar(); log(`Programmer cleared (${src})`); toast('Programmer cleared');
  }

  // ---------- init ----------
  let progTimer = null;
  function init() {
    for (const b of document.querySelectorAll('#tabs [data-tab]')) b.onclick = () => setTab(b.dataset.tab);
    for (const b of document.querySelectorAll('#featTabs [data-feat]')) b.onclick = () => { ui.feat = b.dataset.feat; renderProgrammer(); };
    plotCanvas = $('#plotCanvas'); plotCtx = plotCanvas.getContext('2d');
    plotEvents(); patchEvents();
    $('#alertBanner').addEventListener('click', (e) => { if (e.target.closest('[data-lpreview]')) endPreview(); });
    new ResizeObserver(requestPlot).observe(plotCanvas);
    $('#progClear').onclick = () => clearPress('Clear button');
    $('#progLocate').onclick = () => lighting.locate();
    $('#progRecord').onclick = () => recordCueDialog();
    $('#progRecPal').onclick = () => recordPaletteDialog(ui.feat === 'fx' || ui.feat === 'raw' ? 'all' : ui.feat);
    $('#progBlind').onclick = () => { lighting.blind = !lighting.blind; renderSelBar(); log(lighting.blind ? 'Blind: the plot shows your programming, the rig keeps playing the cues' : 'Programmer live on the rig'); };
    $('#progDmx').onclick = async () => {
      const on = !state.settings.dmxEnabled;
      await applySettings({ dmxEnabled: on });
      log(on ? (state.settings.backupMode ? 'DMX output on – but this is the backup machine, so nothing is sent' : 'DMX output LIVE') : 'DMX output OFF – the rig holds its last values', on ? '' : 'err');
      renderSelBar();
    };
    $('#progBlackout').onclick = () => { lighting.blackout = !lighting.blackout; renderSelBar(); };
    $('#plotArrange').onclick = () => { ui.arrange = !ui.arrange; renderSelBar(); };
    $('#plotLabels').onclick = () => { ui.labels = !ui.labels; try { localStorage.setItem('showcue.plotLabels', ui.labels ? '1' : '0'); } catch (e) {} renderSelBar(); requestPlot(); };
    $('#selPrev').onclick = () => stepSel(-1); $('#selNext').onclick = () => stepSel(1);
    $('#selNone').onclick = () => lighting.select([]);
    const gm = $('#progGM'); gm.oninput = () => { lighting.gm = Number(gm.value) / 100; $('#progGMv').textContent = gm.value + '%'; };
    $('#palEditToggle').onclick = () => { ui.palEditMode = !ui.palEditMode; renderPalettes(); };
    $('#palRecord').onclick = () => recordCueDialog();
    for (const id of ['#progUpdate', '#palUpdate']) { $(id).onclick = () => updateEditCue('merge'); $(id).oncontextmenu = editCueMenu; }
    $('#progGrab').onclick = grabStage; $('#palGrab').onclick = grabStage;
    $('#progPark').onclick = parkDialog; $('#palPark').onclick = parkDialog;
    $('#palRecPal').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); ContextMenu.show(r.left, r.top - 4 - 5 * 30, ['intensity', 'colour', 'position', 'beam', 'all'].map((k) => ({ label: k === 'all' ? 'Preset (everything)' : KIND_LABEL[k] + ' palette', action: () => recordPaletteDialog(k) }))); };
    $('#palLocate').onclick = () => lighting.locate();
    $('#palClear').onclick = () => clearPress('Clear button');
    $('#palBlind').onclick = () => $('#progBlind').click();
    $('#palAuto').onclick = autoSetupDialog;
    lighting.onChange((what) => {
      if (what === 'selection' || what === 'programmer') {
        clearTimeout(progTimer);
        progTimer = setTimeout(() => {
          if (ui.tab === 'programmer') {
            // keep slider focus while dragging: only rebuild if not interacting with a range
            const a = document.activeElement;
            if (!(a && a.type === 'range' && a.closest('#featPanel')) && !(a && a.closest && a.closest('.xypad'))) renderProgrammer(); else { renderGroupBar(); renderSelBar(); }
          }
          if (ui.tab === 'palettes') {
            $('#palSel').textContent = selectionText();
            renderPalCols(); renderPalGroups();
            // refresh the intensity / FX controls unless one is being dragged or typed in
            const a = document.activeElement;
            if (!ui.palEdit && !(a && a.closest && a.closest('#palSideBody') && a.matches('input'))) renderPalEditor();
          }
        }, what === 'selection' ? 0 : 120);
        requestPlot();
      }
      if (what === 'palettes' && ui.tab === 'palettes') renderPalettes();
      if (what === 'park') { renderSelBar(); requestPlot(); }
      if (what === 'patch') { if (ui.tab === 'patch') renderPatch(); if (ui.tab === 'programmer') renderProgrammer(); }
    });
  }

  window.LightUI = { init, selFilter, FILTERS, cueInspector, previewCue, endPreview, get preview() { return ui.preview; }, quickRecord, quickUpdate, clearPress, selectionText, stepSel, parkDialog, setTab, settingsSection, inspectLight, lightSummary, handleKey, renderPatch, renderProgrammer, renderPalettes, loadCueForEdit, updateEditCue, grabStage, get editCue() { return editCue(); }, get tab() { return ui.tab; } };
})();

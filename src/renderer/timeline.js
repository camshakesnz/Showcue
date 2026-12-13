'use strict';
/* ShowCue timeline: waveform of a song or video with its cues as draggable markers.
   Uses globals from app.js at call time (state, findCue, select, engine, ...). */
(function () {
  const PEAK_RATE = 200;            // waveform buckets per second
  const RULER_H = 20, LANE_H = 17, LANES = 3;
  const WAVE_Y = RULER_H + LANE_H * LANES + 4;
  const TYPE_COLOR = { light: '#38bdf8', osc: '#fbbf24', video: '#c084fc', audio: '#60a5fa', fade: '#34d399', stop: '#f87171', memo: '#9ca3af', group: '#94a3b8' };
  const peaksCache = new Map();

  const tl = {
    ownerId: null, pinned: false, view: { t0: 0, pps: 20 }, cursor: null, follow: true, chase: true,
    drag: null, hover: null, hits: [], model: null, peaks: null, peaksPath: null, peaksState: '',
    raf: 0, lastW: 0, mouseT: null
  };
  let canvas, ctx, wrapEl, panel, titleEl, timeEl, scrollEl, hintEl;

  // ---------- waveform peaks ----------
  function loadPeaks(path) {
    if (peaksCache.has(path)) return peaksCache.get(path);
    const p = (async () => {
      const res = await fetch(ShowEngine.mediaURL(path));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = await res.arrayBuffer();
      const octx = new OfflineAudioContext(1, 1, 11025);
      const ab = await octx.decodeAudioData(buf);
      const n = Math.max(1, Math.ceil(ab.duration * PEAK_RATE));
      const a = ab.getChannelData(0), b = ab.numberOfChannels > 1 ? ab.getChannelData(1) : null;
      const len = a.length, per = ab.sampleRate / PEAK_RATE;
      const min = new Float32Array(n), max = new Float32Array(n);
      let peak = 0;
      for (let i = 0; i < n; i++) {
        let lo = 0, hi = 0;
        const s1 = Math.min(len, Math.floor((i + 1) * per));
        for (let s = Math.floor(i * per); s < s1; s++) {
          const v = b ? (a[s] + b[s]) * 0.5 : a[s];
          if (v < lo) lo = v; if (v > hi) hi = v;
        }
        min[i] = lo; max[i] = hi;
        if (hi > peak) peak = hi; if (-lo > peak) peak = -lo;
      }
      return { min, max, duration: ab.duration, peak: peak || 1 };
    })();
    peaksCache.set(path, p);
    p.catch(() => peaksCache.delete(path));
    return p;
  }

  // ---------- model ----------
  function ownerCue() { const f = tl.ownerId && findCue(tl.ownerId); return f && !f.parent ? f.cue : null; }
  function masterOf(cue) {
    if (!cue) return null;
    if (cue.type === 'group') return ShowEngine.findMasterCue(cue, resolvePath);
    if ((cue.type === 'audio' && !cue.playlist) || (cue.type === 'video' && kindOfFile(cue.file) === 'video')) return cue.file ? cue : null;
    return null;
  }
  function buildModel() {
    const cue = ownerCue();
    if (!cue) return null;
    const master = masterOf(cue);
    const path = master ? resolvePath(master.file) : null;
    if (path !== tl.peaksPath) {
      tl.peaksPath = path; tl.peaks = null; tl.peaksState = path ? 'loading' : '';
      if (path) loadPeaks(path).then((pk) => { if (tl.peaksPath === path) { tl.peaks = pk; tl.peaksState = 'ok'; if (tl.needFit) fit(); requestDraw(); } })
        .catch(() => { if (tl.peaksPath === path) { tl.peaksState = 'none'; requestDraw(); } });
    }
    const probed = path ? state.durations.get(path) : null;
    const fileDur = tl.peaks ? tl.peaks.duration : (Number.isFinite(probed) ? probed : null);
    const offset = master ? Math.max(0, Number(master.start) || 0) : 0;
    const trimEnd = master && Number(master.end) > 0 ? Number(master.end) : fileDur;
    const songLen = Number.isFinite(trimEnd) ? trimEnd - offset : null;
    const markers = [];
    if (cue.type === 'group') {
      for (const ch of cue.children || []) {
        if (ch === master) continue;
        let t, locked = false;
        if (ch.atAudioEnd) { locked = true; t = songLen !== null ? songLen - (Number(ch.endOffset) || 0) : (Number(ch.preWait) || 0); }
        else t = Number(ch.preWait) || 0;
        markers.push({ cue: ch, t, locked });
      }
    }
    const lastMarker = markers.reduce((m, x) => Math.max(m, x.t), 0);
    const domainEnd = fileDur ? Math.max(fileDur, offset + lastMarker + 1) : Math.max(offset + lastMarker + 5, 20);
    return { cue, master, path, fileDur, offset, trimEnd, songLen, markers, domainEnd, isGroup: cue.type === 'group' };
  }

  function liveInst() {
    const m = tl.model;
    return m ? engine.liveInstance(m.cue.id) : null;
  }
  function instTime(inst) { // timeline time (0 = song start after trim)
    if (!inst || inst.state !== 'running') return null;
    return inst.position();
  }

  // ---------- coordinates ----------
  const xOf = (fileT) => (fileT - tl.view.t0) * tl.view.pps;
  const tOf = (x) => tl.view.t0 + x / tl.view.pps;
  function width() { return wrapEl.clientWidth; }
  function fit() {
    tl.model = buildModel();
    const m = tl.model; if (!m) { requestDraw(); return; }
    const W = width() || 800;
    const end = m.fileDur ? m.fileDur : m.domainEnd;
    tl.view.pps = Math.max(2, (W - 30) / Math.max(5, end));
    tl.view.t0 = -10 / tl.view.pps;
    tl.needFit = !m.fileDur && !!m.path;
    syncScroll(); requestDraw();
  }
  function zoomAt(factor, x) {
    const t = tOf(x);
    tl.view.pps = Math.min(800, Math.max(1, tl.view.pps * factor));
    tl.view.t0 = t - x / tl.view.pps;
    clampView(); syncScroll(); requestDraw();
  }
  function clampView() {
    const m = tl.model; if (!m) return;
    const W = width(), span = W / tl.view.pps;
    const min = -10 / tl.view.pps, max = Math.max(min, m.domainEnd + 20 / tl.view.pps - span);
    tl.view.t0 = Math.min(max, Math.max(min, tl.view.t0));
  }
  function syncScroll() {
    const m = tl.model; if (!m || !scrollEl) return;
    const span = width() / tl.view.pps;
    scrollEl.max = String(Math.max(0, m.domainEnd + 20 / tl.view.pps - span) * 1000);
    scrollEl.value = String(Math.max(0, tl.view.t0) * 1000);
    scrollEl.disabled = Number(scrollEl.max) <= 0;
  }

  // ---------- drawing ----------
  function requestDraw() { if (!tl.raf && panel && !panel.classList.contains('hidden')) tl.raf = requestAnimationFrame(draw); }
  function niceStep(pps) {
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    for (const s of steps) if (s * pps >= 64) return s;
    return 600;
  }
  function draw() {
    tl.raf = 0;
    if (!canvas || panel.classList.contains('hidden')) return;
    tl.model = buildModel();
    const m = tl.model;
    const dpr = window.devicePixelRatio || 1;
    const W = wrapEl.clientWidth, H = wrapEl.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    if (W !== tl.lastW) { tl.lastW = W; syncScroll(); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d0f12'; ctx.fillRect(0, 0, W, H);
    tl.hits = [];
    if (!m) { ctx.fillStyle = '#8b93a3'; ctx.font = '13px system-ui'; ctx.fillText('Select a song, video or timeline group to see its timeline.', 16, 40); return; }

    const inst = liveInst();
    const now = instTime(inst);
    if (tl.follow && now !== null && !tl.drag && !(tl.followPausedUntil > performance.now())) {
      const x = xOf(m.offset + now);
      if (x < W * 0.05 || x > W * 0.85) { tl.view.t0 = m.offset + now - (W * 0.15) / tl.view.pps; clampView(); syncScroll(); }
    }

    // ruler
    ctx.fillStyle = '#16191e'; ctx.fillRect(0, 0, W, RULER_H);
    const step = niceStep(tl.view.pps);
    const tStart = Math.floor(tOf(0) / step) * step;
    ctx.font = '10px ui-monospace, Menlo, monospace'; ctx.textBaseline = 'middle';
    for (let t = tStart; xOf(t) < W; t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      ctx.strokeStyle = '#3a404c'; ctx.beginPath(); ctx.moveTo(x, RULER_H - 7); ctx.lineTo(x, RULER_H); ctx.stroke();
      ctx.strokeStyle = '#1b1e24'; ctx.beginPath(); ctx.moveTo(x, RULER_H); ctx.lineTo(x, H); ctx.stroke();
      const rel = t - m.offset;
      ctx.fillStyle = '#8b93a3'; ctx.fillText(fmtT(rel, step < 1), x + 3, RULER_H / 2 - 1);
      const sub = step / 5;
      for (let k = 1; k < 5; k++) { const xs = Math.round(xOf(t + sub * k)) + 0.5; ctx.strokeStyle = '#2a2f38'; ctx.beginPath(); ctx.moveTo(xs, RULER_H - 3); ctx.lineTo(xs, RULER_H); ctx.stroke(); }
    }

    // waveform
    const top = WAVE_Y, bot = H - 4, mid = (top + bot) / 2, amp = (bot - top) / 2 - 2;
    ctx.fillStyle = '#12151a'; ctx.fillRect(0, top, W, bot - top);
    if (tl.peaks) {
      const pk = tl.peaks, scale = 0.95 / pk.peak;
      const trimA = m.offset, trimB = Number.isFinite(m.trimEnd) ? m.trimEnd : pk.duration;
      for (let x = 0; x < W; x++) {
        const ta = tOf(x), tb = tOf(x + 1);
        if (tb < 0 || ta > pk.duration) continue;
        let ia = Math.max(0, Math.floor(ta * PEAK_RATE)), ib = Math.min(pk.min.length, Math.max(ia + 1, Math.floor(tb * PEAK_RATE)));
        let lo = 0, hi = 0;
        for (let i = ia; i < ib; i++) { if (pk.min[i] < lo) lo = pk.min[i]; if (pk.max[i] > hi) hi = pk.max[i]; }
        const inside = ta >= trimA && ta <= trimB;
        ctx.fillStyle = inside ? '#3d79b8' : '#2b3038';
        const y1 = mid - hi * scale * amp, y2 = mid - lo * scale * amp;
        ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
      }
    } else {
      ctx.fillStyle = '#5b6372'; ctx.font = '12px system-ui'; ctx.textBaseline = 'middle';
      const msg = !m.master ? (m.isGroup ? 'No song or video in this group – cue times count from GO.' : '') :
        tl.peaksState === 'loading' ? 'Reading waveform…' : state.missing.has(m.master.id) ? 'Media file not found – link it to see the waveform.' : 'No waveform for this file.';
      ctx.fillText(msg, 14, mid);
      ctx.strokeStyle = '#2a2f38'; ctx.beginPath(); ctx.moveTo(0, mid + 0.5); ctx.lineTo(W, mid + 0.5); ctx.stroke();
    }
    // trimmed-off areas and fades
    if (m.master) {
      const xa = xOf(m.offset), xb = Number.isFinite(m.trimEnd) ? xOf(m.trimEnd) : null;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      if (xa > 0) ctx.fillRect(0, top, xa, bot - top);
      if (xb !== null && xb < W) ctx.fillRect(xb, top, W - xb, bot - top);
      const fi = Number(m.master.fadeIn) || 0, fo = Number(m.master.fadeOut) || 0;
      ctx.strokeStyle = 'rgba(52,211,153,0.8)'; ctx.lineWidth = 1.5;
      if (fi > 0) { ctx.beginPath(); ctx.moveTo(xa, bot); ctx.lineTo(xOf(m.offset + fi), top + 2); ctx.stroke(); }
      if (fo > 0 && xb !== null) { ctx.beginPath(); ctx.moveTo(xOf(m.trimEnd - fo), top + 2); ctx.lineTo(xb, bot); ctx.stroke(); }
      ctx.lineWidth = 1;
      // trim handles
      for (const [kind, x] of [['trimStart', xa], ['trimEnd', xb]]) {
        if (x === null || x < -6 || x > W + 6) continue;
        const hot = tl.hover && tl.hover.kind === kind;
        ctx.fillStyle = hot ? '#fde68a' : '#f59e0b';
        ctx.fillRect(x - 1, top, 2, bot - top);
        ctx.fillRect(kind === 'trimStart' ? x : x - 8, bot - 16, 8, 16);
        tl.hits.push({ kind, x, y0: top, y1: bot });
      }
      if (xb !== null && xb > 0 && xb < W) { ctx.fillStyle = '#f59e0b'; ctx.font = '10px system-ui'; ctx.textBaseline = 'top'; ctx.fillText('END', xb - 26, top + 3); }
    }

    // markers
    const sel = state.selectedId;
    const firedAt = inst && inst.firedAt ? inst.firedAt : null;
    const nowMs = performance.now();
    const ms = m.markers.map((mk) => ({ ...mk, x: xOf(m.offset + mk.t) })).sort((a, b) => a.x - b.x);
    const laneRight = new Array(LANES).fill(-1e9);
    ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
    let flashing = false;
    for (const mk of ms) {
      const c = mk.cue;
      const col = TYPE_COLOR[c.type] || '#94a3b8';
      const isSel = c.id === sel;
      const fired = (firedAt && firedAt.has(c.id)) || (now !== null && !mk.locked && mk.t < now - 0.02);
      const flash = !!(firedAt && firedAt.has(c.id) && nowMs - firedAt.get(c.id) < 700);
      if (flash) flashing = true;
      const label = markerLabel(c);
      const lw = Math.min(190, ctx.measureText(label).width + 12);
      let lane = laneRight.findIndex((r) => r < mk.x - 2);
      if (lane < 0) lane = laneRight.indexOf(Math.min(...laneRight));
      laneRight[lane] = mk.x + lw;
      const fy = RULER_H + 2 + lane * LANE_H;
      const x = Math.round(mk.x) + 0.5;
      const fx = x + lw > W - 2 ? x - lw : x; // flag sits left of the line near the right edge
      if (x < -200 || x > W + 4) continue;
      // line
      ctx.globalAlpha = c.disabled ? 0.3 : fired && !flash && !isSel ? 0.45 : 1;
      ctx.strokeStyle = flash ? '#ffffff' : isSel ? '#ffffff' : col;
      ctx.lineWidth = isSel || flash ? 2 : 1;
      if (mk.locked) ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, fy); ctx.lineTo(x, bot); ctx.stroke();
      ctx.setLineDash([]); ctx.lineWidth = 1;
      // flag
      ctx.fillStyle = flash ? '#ffffff' : isSel ? col : shade(col);
      roundRect(fx, fy, lw, LANE_H - 3, 3); ctx.fill();
      if (isSel) { ctx.strokeStyle = '#fff'; roundRect(fx, fy, lw, LANE_H - 3, 3); ctx.stroke(); }
      ctx.fillStyle = flash || isSel ? '#111' : '#e7e9ee';
      ctx.save(); ctx.beginPath(); ctx.rect(fx, fy, lw - 3, LANE_H); ctx.clip();
      ctx.fillText(label, fx + 5, fy + (LANE_H - 3) / 2 + 0.5);
      ctx.restore();
      ctx.globalAlpha = 1;
      tl.hits.push({ kind: 'marker', cue: c, locked: mk.locked, x, flag: { x0: fx, x1: fx + lw, y0: fy, y1: fy + LANE_H - 3 }, y0: fy, y1: bot });
    }

    // cursor
    if (tl.cursor !== null) {
      const x = Math.round(xOf(m.offset + tl.cursor)) + 0.5;
      ctx.strokeStyle = '#22c55e'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bot); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#22c55e'; ctx.beginPath(); ctx.moveTo(x - 5, 0); ctx.lineTo(x + 5, 0); ctx.lineTo(x, 7); ctx.fill();
    }
    // playhead
    if (now !== null) {
      const x = Math.round(xOf(m.offset + now)) + 0.5;
      ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bot); ctx.stroke(); ctx.lineWidth = 1;
      ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.moveTo(x - 6, 0); ctx.lineTo(x + 6, 0); ctx.lineTo(x, 9); ctx.fill();
    }
    // drag readout
    if (tl.drag && tl.drag.moved && tl.drag.readout !== undefined) {
      const x = xOf(m.offset + tl.drag.readoutT);
      const txt = tl.drag.readout;
      ctx.font = '600 12px ui-monospace, Menlo, monospace';
      const w = ctx.measureText(txt).width + 12;
      const bx = Math.min(W - w - 2, Math.max(2, x + 8));
      ctx.fillStyle = '#000'; ctx.globalAlpha = 0.85; ctx.fillRect(bx, top + 4, w, 20); ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(txt, bx + 6, top + 14);
    } else if (tl.mouseT !== null && !tl.drag) {
      ctx.fillStyle = '#8b93a3'; ctx.font = '10px ui-monospace, Menlo, monospace'; ctx.textBaseline = 'bottom';
      ctx.fillText(fmtT(tl.mouseT, true), Math.min(W - 50, Math.max(2, xOf(m.offset + tl.mouseT) + 4)), bot - 2);
    }

    // header
    const total = m.songLen;
    timeEl.textContent = (now !== null ? fmtT(now, true) : tl.cursor !== null ? '⟶ ' + fmtT(tl.cursor, true) : '0:00.0') + (Number.isFinite(total) ? ' / ' + fmtT(total, true) : '');
    timeEl.classList.toggle('live', now !== null);
    if (now !== null || flashing || tl.drag) requestDraw();
  }

  function shade(hex) { // darker fill for unselected flags
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return `rgb(${Math.round(r * 0.35)},${Math.round(g * 0.35)},${Math.round(b * 0.35)})`;
  }
  function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x, y + h); ctx.closePath(); }
  function markerLabel(c) {
    if (c.type === 'osc') {
      const a = String(c.args || '').replace(/"/g, '').trim();
      const n = String(c.name || '');
      return n.startsWith(a) || !a ? n || a : `${a} ${n}`;
    }
    return (c.number ? c.number + ' ' : '') + (c.name || c.type);
  }
  function fmtT(t, tenths) {
    if (t === null || !Number.isFinite(t)) return '–';
    const neg = t < 0; t = Math.abs(t);
    const mnt = Math.floor(t / 60), s = t - mnt * 60;
    return (neg ? '-' : '') + mnt + ':' + (tenths ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0'));
  }

  // ---------- interaction ----------
  function hitTest(x, y) {
    // flags first (topmost lane last drawn wins), then lines, then trim handles
    for (let i = tl.hits.length - 1; i >= 0; i--) {
      const h = tl.hits[i];
      if (h.kind === 'marker' && h.flag && x >= h.flag.x0 && x <= h.flag.x1 && y >= h.flag.y0 && y <= h.flag.y1) return h;
    }
    let best = null, bd = 6;
    for (const h of tl.hits) {
      if (y < h.y0 || y > h.y1) continue;
      const d = Math.abs(x - h.x);
      if (d < bd || (d === bd && h.kind === 'marker')) { bd = d; best = h; }
    }
    return best;
  }
  const editable = () => state.mode !== 'show';
  const snap = (t, e) => (e && e.altKey ? Math.round(t * 100) / 100 : Math.round(t * 10) / 10);
  function localXY(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  function onDown(e) {
    if (e.button !== 0) return;
    const m = tl.model; if (!m) return;
    const [x, y] = localXY(e);
    canvas.focus();
    const inst = liveInst();
    const t = tOf(x) - m.offset;
    if (y < RULER_H) {
      // ruler: jump the running song here (rehearsal), otherwise place the cursor
      if (inst && editable()) { inst.seek && inst.seek(Math.max(0, t), tl.chase); if (window.LinkCtl) LinkCtl.emit({ type: 'seek', cueId: inst.cue.id, T: Math.max(0, t), chase: tl.chase }); log(`Jumped to ${fmtT(Math.max(0, t), true)}`); }
      else setCursor(Math.max(0, snap(t, e)));
      tl.drag = { kind: 'cursor', moved: false };
      return;
    }
    const h = hitTest(x, y);
    if (h && h.kind === 'marker') {
      if (!editable()) return;
      select(h.cue.id, { fromTimeline: true });
      tl.drag = { kind: 'marker', cue: h.cue, locked: h.locked, x0: x, orig: Number(h.cue.preWait) || 0, moved: false };
      return;
    }
    if (h && (h.kind === 'trimStart' || h.kind === 'trimEnd') && editable()) {
      tl.drag = { kind: h.kind, x0: x, moved: false };
      return;
    }
    setCursor(Math.max(0, snap(t, e)));
    tl.drag = { kind: 'cursor', moved: false };
  }
  function onMove(e) {
    const m = tl.model; if (!m) return;
    const [x, y] = localXY(e);
    tl.mouseT = tOf(x) - m.offset;
    const d = tl.drag;
    if (!d) {
      const h = y >= RULER_H ? hitTest(x, y) : null;
      const prevKind = tl.hover && tl.hover.kind;
      tl.hover = h;
      canvas.style.cursor = !h ? (y < RULER_H ? 'pointer' : 'crosshair') : h.kind === 'marker' ? (h.locked || !editable() ? 'pointer' : 'ew-resize') : editable() ? 'col-resize' : 'default';
      canvas.title = h && h.kind === 'marker' ? `${markerLabel(h.cue)}\n${h.locked ? 'Fires at the end of the song' : 'at ' + fmtT(Number(h.cue.preWait) || 0, true) + ' – drag to move'}` : y < RULER_H ? 'Click the ruler to jump the playing song here' : 'Click to set the cursor · double-click to add a cue here';
      if (h || prevKind) requestDraw(); else requestDraw();
      return;
    }
    if (Math.abs(x - (d.x0 ?? x)) > 2) d.moved = true;
    if (d.kind === 'marker' && d.moved && !d.locked) {
      const nt = Math.max(0, snap(d.orig + (x - d.x0) / tl.view.pps, e));
      d.cue.preWait = nt;
      d.readout = fmtT(nt, true) + (e.altKey ? '' : '');
      d.readoutT = nt;
      markDirty(); syncInspectorTime(nt);
    } else if (d.kind === 'trimStart' && d.moved) {
      const fileT = Math.max(0, snap(tOf(x), e));
      const end = Number.isFinite(m.trimEnd) ? m.trimEnd : Infinity;
      m.master.start = Math.min(fileT, end - 1);
      d.readout = 'Start ' + fmtT(m.master.start, true); d.readoutT = 0;
      markDirty();
    } else if (d.kind === 'trimEnd' && d.moved) {
      const fileT = snap(tOf(x), e);
      const max = m.fileDur || Infinity;
      m.master.end = fileT >= max - 0.05 ? 0 : Math.max(m.offset + 1, fileT);
      d.readout = 'End ' + fmtT(m.master.end || max, true); d.readoutT = (m.master.end || max) - m.offset;
      markDirty();
    } else if (d.kind === 'cursor') {
      setCursor(Math.max(0, snap(tl.mouseT, e)));
    }
    requestDraw();
  }
  function onUp() {
    const d = tl.drag; tl.drag = null;
    if (!d) return;
    if (d.moved && (d.kind === 'marker' || d.kind.startsWith('trim'))) {
      if (d.kind === 'marker') sortChildren(tl.model.cue);
      renderList(); renderInspector();
    }
    requestDraw();
  }
  function onLeave() { tl.mouseT = null; tl.hover = null; requestDraw(); }
  function onDbl(e) {
    const m = tl.model; if (!m || !editable()) return;
    const [x, y] = localXY(e);
    if (y < RULER_H) return;
    const h = hitTest(x, y);
    if (h) return;
    addCueAt(Math.max(0, snap(tOf(x) - m.offset, e)));
  }
  // right-click: a marker's menu, or add / play / zoom at that point
  function onContext(e) {
    e.preventDefault(); e.stopPropagation();
    const m = tl.model; if (!m) return;
    const [x, y] = localXY(e);
    const t = Math.max(0, snap(tOf(x) - m.offset, e));
    const h = y >= RULER_H ? hitTest(x, y) : null;
    const inst = liveInst(), now = instTime(inst);
    const items = [];
    if (h && h.kind === 'marker') {
      const c = h.cue, timed = !c.atAudioEnd && !h.locked;
      if (editable()) select(c.id, { fromTimeline: true });
      const move = (to) => { c.preWait = Math.max(0, Math.round(to * 100) / 100); markDirty(); sortChildren(m.cue); renderList(); renderInspector(); requestDraw(); log(`Moved ${markerLabel(c)} to ${fmtT(c.preWait, true)}`); };
      items.push({ header: `${markerLabel(c)}${c.atAudioEnd ? ' · song end' : ' · ' + fmtT(Number(c.preWait) || 0, true)}` });
      items.push({ label: 'Fire now', action: () => { if (!controlBlocked('Fire')) { fireCue(c, { now: true }); log(`Fire ${markerLabel(c)}`, 'in'); } } });
      if (editable() && timed) {
        items.push('-');
        items.push({ label: `Move here (${fmtT(t, true)})`, action: () => move(t) });
        if (tl.cursor !== null) items.push({ label: `Move to cursor (${fmtT(tl.cursor, true)})`, action: () => move(tl.cursor) });
        if (now !== null) items.push({ label: `Move to playhead (${fmtT(now, true)})`, action: () => move(now) });
      }
      if (editable() && !h.locked) {
        items.push('-');
        items.push({ label: 'Duplicate', action: () => duplicateCue() });
        items.push({ label: 'Delete', danger: true, action: () => deleteCue() });
      }
    } else {
      items.push({ header: fmtT(t, true) });
      if (editable()) {
        items.push({ label: 'Add cue here', shortcut: 'M', action: () => addCueAt(t) });
        items.push({ label: 'Play from here', action: () => { setCursor(t); playFromCursor(); } });
        items.push({ label: 'Put the cursor here', action: () => setCursor(t) });
        items.push('-');
      }
      items.push({ label: 'Zoom in here', action: () => zoomAt(2, x) });
      items.push({ label: 'Fit the whole song', action: fit });
      items.push({ label: 'Hide timeline', action: () => toggle(false) });
    }
    ContextMenu.show(e.clientX, e.clientY, items);
  }
  function onWheel(e) {
    if (!tl.model) return;
    e.preventDefault();
    const [x] = localXY(e);
    if (e.ctrlKey || e.metaKey) { zoomAt(Math.exp(-e.deltaY * 0.0025), x); return; }
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    tl.view.t0 += dx / tl.view.pps;
    if (Math.abs(dx) > 0) tl.followPausedUntil = performance.now() + 3000;
    clampView(); syncScroll(); requestDraw();
  }

  function setCursor(t) { tl.cursor = t; requestDraw(); }
  function syncInspectorTime(t) { const f = document.getElementById('insTime'); if (f && document.activeElement !== f) f.value = t; }
  function sortChildren(group) {
    if (!group || group.type !== 'group') return;
    const master = ShowEngine.findMasterCue(group, resolvePath);
    const key = (c) => (c === master ? -1 : c.atAudioEnd ? 1e9 : Number(c.preWait) || 0);
    group.children = group.children.map((c, i) => [c, i]).sort((a, b) => key(a[0]) - key(b[0]) || a[1] - b[1]).map((x) => x[0]);
  }

  // Add a cue at time t: copies the selected (or previous) lighting cue in this group.
  function addCueAt(t, template) {
    let m = tl.model; if (!m) return;
    let group = m.cue;
    if (group.type !== 'group') {
      group = wrapInGroup(group);
      if (!group) return;
      tl.ownerId = group.id; tl.model = m = buildModel();
    }
    const kids = group.children || [];
    const prevAny = kids.filter((c) => c.type !== 'audio' && c.type !== 'video' && !c.atAudioEnd && (Number(c.preWait) || 0) <= t).sort((a, b) => (Number(a.preWait) || 0) - (Number(b.preWait) || 0)).pop();
    if (!template && ((prevAny && prevAny.type === 'light') || (!kids.some((c) => c.type === 'osc') && lighting.L.fixtures.length))) {
      const lc = makeCue('light', { name: 'New look', preWait: Math.max(0, Math.round(t * 100) / 100) });
      if (prevAny && prevAny.light) lc.light.fade = prevAny.light.fade;
      kids.push(lc); group.children = kids; sortChildren(group); state.collapsed.delete(group.id); markDirty(); select(lc.id, { fromTimeline: true });
      log(`Added a light cue at ${fmtT(lc.preWait, true)} – set the look in the Programmer, then Update it`);
      return;
    }
    const oscs = kids.filter((c) => c.type === 'osc');
    const timeOf = (c) => (c.atAudioEnd ? 1e9 : Number(c.preWait) || 0);
    const prev = oscs.filter((c) => !c.atAudioEnd && timeOf(c) <= t).sort((a, b) => timeOf(a) - timeOf(b)).pop();
    const next = oscs.filter((c) => timeOf(c) > t).sort((a, b) => timeOf(a) - timeOf(b))[0];
    const tpl = template || prev || next || oscs[0];
    const fields = { name: 'New cue' };
    if (tpl) Object.assign(fields, { destination: tpl.destination, address: tpl.address, args: tpl.args });
    // Hog-style "list.cue": suggest a point cue between the cues either side (e.g. 501.604.5)
    const parse = (c) => { const mm = c && /^\s*"?(\d+)\.(\d+(?:\.\d+)?)"?\s*$/.exec(c.args || ''); return mm ? { list: mm[1], cue: Number(mm[2]) } : null; };
    const pp = parse(prev) || parse(tpl), np = parse(next);
    if (pp) {
      let n = pp.cue + 0.5;
      if (np && np.list === pp.list && n >= np.cue) n = Math.round(((pp.cue + np.cue) / 2) * 10000) / 10000;
      if (!np || n < np.cue || np.list !== pp.list) { fields.args = `"${pp.list}.${n}"`; fields.name = `${pp.list}.${n} New look`; }
    }
    const cue = makeCue('osc', fields);
    cue.preWait = Math.max(0, Math.round(t * 100) / 100);
    kids.push(cue);
    group.children = kids;
    sortChildren(group);
    state.collapsed.delete(group.id);
    markDirty();
    select(cue.id, { fromTimeline: true });
    log(`Added cue at ${fmtT(cue.preWait, true)} – set its message in the inspector`);
  }

  // ---------- keyboard (called from app.js) ----------
  function handleKey(e) {
    if (!tl.model || panel.classList.contains('hidden')) return false;
    const k = e.key;
    const selF = state.selectedId && findCue(state.selectedId);
    const child = selF && selF.parent && selF.parent.id === tl.model.cue.id ? selF.cue : null;
    const inst = liveInst();
    const now = instTime(inst);
    if ((k === ',' || k === '.' || k === '<' || k === '>') && child && !child.atAudioEnd && editable()) {
      const dir = k === ',' || k === '<' ? -1 : 1;
      const stepS = e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1;
      child.preWait = Math.max(0, Math.round(((Number(child.preWait) || 0) + dir * stepS) * 100) / 100);
      markDirty(); sortChildren(tl.model.cue); renderList(); renderInspector(); requestDraw();
      return true;
    }
    if ((k === 't' || k === 'T') && !e.metaKey && !e.ctrlKey && editable()) {
      if (child && !child.atAudioEnd && now !== null) {
        child.preWait = Math.round(now * 100) / 100;
        markDirty(); sortChildren(tl.model.cue); renderList(); renderInspector(); requestDraw();
        log(`Moved ${markerLabel(child)} to ${fmtT(child.preWait, true)}`);
      } else if (now === null) log('Tap (T) works while the song is playing – press ▶ in the timeline first');
      return true;
    }
    if ((k === 'm' || k === 'M') && !e.metaKey && !e.ctrlKey && editable()) {
      const t = now !== null ? now : tl.cursor !== null ? tl.cursor : 0;
      addCueAt(t);
      return true;
    }
    if (k === 'Enter' && editable() && (e.target === canvas)) { playFromCursor(); return true; }
    return false;
  }

  function playFromCursor() {
    const m = tl.model; if (!m) return;
    const live = liveInst();
    if (live) { live.cancelled = true; live.stop(0); }
    const t = tl.cursor || 0;
    engine.playFrom(m.cue, t, tl.chase);
    if (window.LinkCtl) LinkCtl.emit({ type: 'playFrom', cueId: m.cue.id, T: t, chase: tl.chase });
    log(`Rehearse ${m.cue.number || ''} from ${fmtT(t, true)}${tl.chase && t > 0 ? ' (lighting chased)' : ''}`, 'in');
    requestDraw();
  }

  // ---------- owner selection ----------
  function setOwnerFromSelection() {
    if (tl.pinned) return;
    const f = state.selectedId && findCue(state.selectedId);
    let owner = null;
    if (f) {
      const top = f.parent || f.cue;
      if (top.type === 'group' || (top.type === 'audio' && !top.playlist) || (top.type === 'video' && kindOfFile(top.file) === 'video')) owner = top;
    }
    setOwner(owner ? owner.id : null);
  }
  function setOwner(id) {
    if (id === tl.ownerId) { requestDraw(); return; }
    tl.ownerId = id; tl.cursor = null;
    tl.model = buildModel();
    updateTitle();
    fit();
  }
  function updateTitle() {
    const c = ownerCue();
    titleEl.textContent = c ? `${c.number ? c.number + ' · ' : ''}${c.name}` : '';
    const wrapBtn = document.getElementById('tlWrap');
    if (wrapBtn) wrapBtn.classList.toggle('hidden', !c || c.type === 'group');
  }
  // The timeline follows the group that's running (in show mode, any song too), in show and edit mode: when one starts
  // it jumps to it, even though GO has moved standby on to the next cue. Clicking another cue while it
  // runs still shows that one (we only jump when a new one starts); when the followed one ends, the
  // timeline goes back to the selected cue. In show mode it always shows what's running.
  let followed = null; // instance id we last jumped to
  function followRunning() {
    if (panel.classList.contains('hidden') || tl.pinned) return;
    const run = engine.instances.filter((i) => i.live && !i.parent && i.state === 'running' && ((i.kind === 'group' && (i.cue.children || []).length) || (state.mode === 'show' && (i.kind === 'audio' || i.kind === 'video') && masterOf(i.cue)))).pop();
    if (run) {
      if (state.mode === 'show' ? run.cue.id !== tl.ownerId : run.id !== followed) { followed = run.id; setOwner(run.cue.id); }
      requestDraw();
    } else if (followed !== null) {
      followed = null;
      if (state.mode === 'edit') setOwnerFromSelection();
    }
  }

  function toggle(show) {
    const on = show === undefined ? panel.classList.contains('hidden') : show;
    panel.classList.toggle('hidden', !on);
    try { localStorage.setItem('showcue.timeline', on ? '1' : '0'); } catch (e) {}
    document.getElementById('btnTimeline').classList.toggle('on', on);
    if (on) { tl.lastW = 0; fit(); }
  }

  function init() {
    panel = document.getElementById('timeline');
    canvas = document.getElementById('tlCanvas');
    wrapEl = document.getElementById('tlCanvasWrap');
    titleEl = document.getElementById('tlTitle');
    timeEl = document.getElementById('tlTime');
    scrollEl = document.getElementById('tlScroll');
    hintEl = document.getElementById('tlHint');
    ctx = canvas.getContext('2d');
    canvas.tabIndex = 0;
    canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', (e) => { if (tl.drag || e.target === canvas) onMove(e); });
    window.addEventListener('mouseup', onUp);
    canvas.addEventListener('mouseleave', onLeave);
    canvas.addEventListener('dblclick', onDbl);
    canvas.addEventListener('contextmenu', onContext);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    scrollEl.addEventListener('input', () => { tl.view.t0 = Number(scrollEl.value) / 1000; tl.followPausedUntil = performance.now() + 3000; requestDraw(); });
    document.getElementById('tlPlay').onclick = playFromCursor;
    document.getElementById('tlStop').onclick = () => { const i = liveInst(); if (i) stopCueUser(i.cue.id, 0.3); };
    document.getElementById('tlAdd').onclick = () => { const now = instTime(liveInst()); addCueAt(now !== null ? now : tl.cursor || 0); };
    document.getElementById('tlZoomIn').onclick = () => zoomAt(1.5, width() / 2);
    document.getElementById('tlZoomOut').onclick = () => zoomAt(1 / 1.5, width() / 2);
    document.getElementById('tlFit').onclick = fit;
    const fol = document.getElementById('tlFollow'); fol.checked = tl.follow; fol.onchange = () => { tl.follow = fol.checked; };
    const ch = document.getElementById('tlChase'); ch.checked = tl.chase; ch.onchange = () => { tl.chase = ch.checked; };
    document.getElementById('tlWrap').onclick = () => { const c = ownerCue(); if (c && c.type !== 'group') { const g = wrapInGroup(c); if (g) setOwner(g.id); } };
    document.getElementById('btnTimeline').onclick = () => toggle();
    new ResizeObserver(() => { tl.lastW = 0; requestDraw(); }).observe(wrapEl);
    let saved = '1';
    try { saved = localStorage.getItem('showcue.timeline') ?? '1'; } catch (e) {}
    toggle(saved === '1');
    setInterval(followRunning, 250);
  }

  window.Timeline = { init, setOwnerFromSelection, setOwner, requestDraw, handleKey, toggle, fit, playFromCursor, get ownerId() { return tl.ownerId; }, _tl: tl };
})();

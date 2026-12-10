'use strict';
// Video / slide output window. Driven entirely by commands from the main window.
const stage = document.getElementById('stage');
const ident = document.getElementById('ident');
const layers = new Map(); // id -> {el, kind, fade, end, start, loop}
let z = 1;
let sinkId = 'default';
const router = new AudioRouter();
// tell the main window when this screen's video sound device stops or comes back
router.onState = (st) => send({ type: 'audio', state: st });
router.onChange = (change) => send({ type: 'audio', change });
router.isBusy = (ctx) => [...layers.values()].some((l) => l.kind === 'video' && l.src && l.src.context === ctx && !l.el.paused && !l.el.ended);
router.kick = (ctx) => {
  for (const l of layers.values()) {
    if (l.kind !== 'video' || !l.src || l.src.context !== ctx || l.el.paused || l.el.ended) continue;
    try { l.el.pause(); l.el.play().catch(() => {}); } catch (e) {}
  }
};
// volume goes through a Web Audio gain when the sound is routed to an output
const getVol = (l) => (l.gain ? l.gain.gain.value : l.el.volume);
const setVol = (l, v) => { if (l.gain) l.gain.gain.value = v; else l.el.volume = v; };

const SCREEN = Number(new URLSearchParams(location.search).get('screen')) || 1;
const send = (ev) => window.api.outputEvent({ ...ev, screen: SCREEN });

function animate(layer, prop, to, duration, done) {
  const el = layer.el;
  const from = prop === 'opacity' ? parseFloat(el.style.opacity || '0') : getVol(layer);
  if (layer.anim && layer.anim[prop]) clearInterval(layer.anim[prop]);
  layer.anim = layer.anim || {};
  if (!duration || duration <= 0) {
    if (prop === 'opacity') el.style.opacity = String(to); else setVol(layer, clamp(to));
    if (done) done();
    return;
  }
  const t0 = performance.now();
  layer.anim[prop] = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / (duration * 1000));
    const v = from + (to - from) * k;
    if (prop === 'opacity') el.style.opacity = String(v); else setVol(layer, clamp(v));
    if (k >= 1) { clearInterval(layer.anim[prop]); layer.anim[prop] = null; if (done) done(); }
  }, 16);
}
const clamp = (v) => Math.max(0, Math.min(1, v));

function removeLayer(id) {
  const layer = layers.get(id);
  if (!layer) return;
  if (layer.anim) Object.values(layer.anim).forEach((t) => t && clearInterval(t));
  if (layer.timer) clearInterval(layer.timer);
  if (layer.kind === 'video') { try { layer.el.pause(); layer.el.removeAttribute('src'); layer.el.load(); } catch (e) {} }
  if (layer.gain) { try { layer.gain.disconnect(); layer.src.disconnect(); } catch (e) {} }
  layer.el.remove();
  layers.delete(id);
  send({ type: 'ended', id });
}

function play(cmd) {
  if (layers.has(cmd.id)) removeLayer(cmd.id);
  const kind = cmd.kind;
  const el = document.createElement(kind === 'image' ? 'img' : 'video');
  el.className = 'layer' + (cmd.fit === 'cover' ? ' cover' : cmd.fit === 'stretch' ? ' stretch' : '');
  el.style.zIndex = String(++z);
  el.style.opacity = '0';
  const layer = { el, kind, start: cmd.start || 0, end: cmd.end || 0, loop: !!cmd.loop };
  layers.set(cmd.id, layer);
  stage.appendChild(el);

  if (kind === 'image') {
    el.onload = () => { send({ type: 'started', id: cmd.id, duration: 0 }); animate(layer, 'opacity', cmd.opacity ?? 1, cmd.fadeIn); };
    el.onerror = () => { send({ type: 'error', id: cmd.id, message: 'Could not load image' }); removeLayer(cmd.id); };
    el.src = cmd.src;
    return;
  }
  el.preload = 'auto';
  el.playsInline = true;
  layer.audio = !cmd.audioScreen || cmd.audioScreen === SCREEN;
  el.muted = !layer.audio; // only one screen plays a video's sound
  if (layer.audio && cmd.audio) {
    // route the video's sound to its audio output (device + channels)
    try {
      el.crossOrigin = 'anonymous';
      const bus = router.busFor(cmd.audio);
      layer.src = bus.ctx.createMediaElementSource(el);
      layer.gain = bus.ctx.createGain();
      layer.src.connect(layer.gain); layer.gain.connect(bus.node);
      router.resumeAll();
    } catch (e) { layer.gain = null; }
  }
  setVol(layer, cmd.fadeIn > 0 ? 0 : clamp(cmd.volume ?? 1));
  if (!layer.gain && el.setSinkId && sinkId && sinkId !== 'default') el.setSinkId(sinkId).catch(() => {});
  el.onerror = () => { send({ type: 'error', id: cmd.id, message: 'Could not play video' }); removeLayer(cmd.id); };
  el.onloadedmetadata = () => {
    if (layer.start || cmd.offset) el.currentTime = layer.start + (cmd.offset || 0);
    el.play().then(() => {
      const dur = (layer.end || el.duration) - layer.start;
      send({ type: 'started', id: cmd.id, duration: dur });
      animate(layer, 'opacity', cmd.opacity ?? 1, cmd.fadeIn);
      if (cmd.fadeIn > 0) animate(layer, 'volume', clamp(cmd.volume ?? 1), cmd.fadeIn);
    }).catch((err) => { send({ type: 'error', id: cmd.id, message: String(err) }); removeLayer(cmd.id); });
  };
  el.onended = () => {
    if (layer.loop) { el.currentTime = layer.start; el.play(); return; }
    if (cmd.holdLastFrame) { send({ type: 'held', id: cmd.id }); return; }
    removeLayer(cmd.id);
  };
  layer.timer = setInterval(() => {
    if (layer.end && el.currentTime >= layer.end) {
      if (layer.loop) el.currentTime = layer.start;
      else if (cmd.holdLastFrame) { el.pause(); }
      else { removeLayer(cmd.id); return; }
    }
    send({ type: 'time', id: cmd.id, t: el.currentTime - layer.start, paused: el.paused });
  }, 100);
  el.src = cmd.src;
}

// ---------- sync test: a looping countdown with a full-screen white flash at zero ----------
// The main window sends the moment of the first flash (a wall-clock time shared by every window on
// this computer) and the period; it schedules the beep for the same instants. Each second has a sweep
// hand, so you can see how far apart the flash and the beep are.
const sync = { on: false, canvas: null, t0: 0, period: 3, label: '', raf: 0 };
function syncDraw() {
  if (!sync.on) return;
  const cv = sync.canvas, g = cv.getContext('2d');
  const W = cv.width = Math.round(window.innerWidth * (window.devicePixelRatio || 1));
  const H = cv.height = Math.round(window.innerHeight * (window.devicePixelRatio || 1));
  const now = performance.timeOrigin + performance.now();
  const P = sync.period * 1000;
  const phase = (((now - sync.t0) % P) + P) % P;
  if (phase < 100) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); sync.raf = requestAnimationFrame(syncDraw); return; }
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.36;
  // film-leader style: circles, cross-hair, and a hand sweeping once a second
  g.strokeStyle = '#555'; g.lineWidth = Math.max(2, R * 0.012);
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(cx, cy, R * 0.82, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(cx - R * 1.1, cy); g.lineTo(cx + R * 1.1, cy); g.moveTo(cx, cy - R * 1.1); g.lineTo(cx, cy + R * 1.1); g.stroke();
  const frac = (phase % 1000) / 1000;
  g.fillStyle = 'rgba(120,120,120,0.35)';
  g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); g.closePath(); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = Math.max(3, R * 0.02);
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(frac * Math.PI * 2) * R, cy - Math.cos(frac * Math.PI * 2) * R); g.stroke();
  const n = Math.ceil((P - phase) / 1000);
  g.fillStyle = '#fff'; g.font = `700 ${Math.round(R * 1.05)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), cx, cy + R * 0.04);
  // milliseconds to the flash, and which screen this is
  g.font = `600 ${Math.round(H * 0.035)}px ui-monospace, Menlo, Consolas, monospace`; g.fillStyle = '#bbb';
  g.fillText(`${String(Math.round(P - phase)).padStart(4, ' ')} ms`, cx, H * 0.07);
  g.font = `500 ${Math.round(H * 0.028)}px system-ui, sans-serif`; g.fillStyle = '#888';
  g.fillText(`ShowCue sync test · ${sync.label} · flash + beep at 0`, cx, H - H * 0.05);
  sync.raf = requestAnimationFrame(syncDraw);
}
function syncTest(cmd) {
  cancelAnimationFrame(sync.raf);
  sync.on = !!cmd.on;
  if (!sync.on) { if (sync.canvas) sync.canvas.style.display = 'none'; return; }
  if (!sync.canvas) {
    sync.canvas = document.createElement('canvas');
    Object.assign(sync.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', zIndex: 50, background: '#000' });
    document.body.appendChild(sync.canvas);
  }
  sync.canvas.style.display = 'block';
  sync.t0 = cmd.t0; sync.period = Math.max(1, cmd.period || 3);
  const nm = cmd.names && cmd.names[SCREEN - 1];
  sync.label = `Screen ${SCREEN}${nm && nm !== 'Screen ' + SCREEN ? ' – ' + nm : ''}`;
  sync.raf = requestAnimationFrame(syncDraw);
}

window.api.onOutputCmd((cmd) => {
  const layer = layers.get(cmd.id);
  switch (cmd.op) {
    case 'play': play(cmd); break;
    case 'fade':
      if (!layer) break;
      if (cmd.opacity !== undefined) animate(layer, 'opacity', cmd.opacity, cmd.duration, () => { if (cmd.stopAfter) removeLayer(cmd.id); });
      if (cmd.volume !== undefined && layer.kind === 'video') animate(layer, 'volume', cmd.volume, cmd.duration, () => { if (cmd.stopAfter && cmd.opacity === undefined) removeLayer(cmd.id); });
      break;
    case 'stop':
      if (!layer) break;
      if (cmd.fade > 0) { animate(layer, 'opacity', 0, cmd.fade, () => removeLayer(cmd.id)); if (layer.kind === 'video') animate(layer, 'volume', 0, cmd.fade); }
      else removeLayer(cmd.id);
      break;
    case 'seek':
      if (layer && layer.kind === 'video') { try { layer.el.currentTime = layer.start + Math.max(0, cmd.t || 0); } catch (e) {} }
      break;
    case 'pause': if (layer && layer.kind === 'video') layer.el.pause(); break;
    case 'resume': if (layer && layer.kind === 'video') layer.el.play().catch(() => {}); break;
    case 'stopAll':
      for (const id of [...layers.keys()]) {
        const l = layers.get(id);
        if (cmd.fade > 0) { animate(l, 'opacity', 0, cmd.fade, () => removeLayer(id)); if (l.kind === 'video') animate(l, 'volume', 0, cmd.fade); }
        else removeLayer(id);
      }
      break;
    case 'audioFallback': router.fallback = cmd.value === 'default' ? 'default' : 'silent'; break;
    case 'sink':
      sinkId = cmd.sinkId || 'default';
      for (const l of layers.values()) if (l.kind === 'video' && l.el.setSinkId) l.el.setSinkId(sinkId === 'default' ? '' : sinkId).catch(() => {});
      break;
    case 'syncTest': if (!cmd.screen || cmd.screen === SCREEN) syncTest(cmd); break;
    case 'ident':
      if (cmd.screen && cmd.screen !== SCREEN) break;
      ident.textContent = `Screen ${SCREEN}${cmd.names && cmd.names[SCREEN - 1] ? ' – ' + cmd.names[SCREEN - 1] : ''}`;
      ident.style.display = cmd.on ? 'flex' : 'none';
      break;
  }
});

send({ type: 'ready' });

'use strict';
/* Monitor beside the active cues: a small picture of each video screen and level meters for every
   audio output (and for the sound of the video on each screen). Light on the computer: it only runs
   while you can see it (Cues tab, window visible, panel open). Meters ~15 times a second; pictures
   about 3 times a second, scaled down by the main process. Right-click it to turn the pictures off. */
const Monitor = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const FLOOR = -60; // dB at the left end of a meter
  const st = { timer: null, tick: 0, busy: false, meters: new Map(), screens: new Map(), shape: '' };
  let pictures = true; try { pictures = localStorage.getItem('showcue.monitorPictures') !== '0'; } catch (e) {}

  const toDb = (v) => (v > 0.000001 ? 20 * Math.log10(v) : -120);
  const pct = (db) => Math.max(0, Math.min(100, ((db - FLOOR) / -FLOOR) * 100));
  const visible = () => {
    const m = $('#monitor');
    return m && !m.classList.contains('hidden') && !document.hidden && window.LightUI && LightUI.tab === 'cues';
  };

  // ---------- drawing ----------
  function build() {
    const outs = showAudioOutputs(), screens = videoOutputs().map((o, i) => ({ n: i + 1, name: o.name || 'Screen ' + (i + 1), off: o.enabled === false })).filter((s) => !s.off);
    const shape = JSON.stringify([outs.map((o) => [o.id, o.name]), screens.map((s) => [s.n, s.name]), pictures]);
    if (shape === st.shape) return;
    st.shape = shape;
    const root = $('#monitor');
    root.innerHTML = `${screens.length ? `<div class="mon-screens">${screens.map((s) => `<div class="mon-scr" data-n="${s.n}"><div class="mon-pic ${pictures ? '' : 'nopic'}"><img alt=""><span class="mon-off">closed</span></div>
        <div class="mon-cap"><span>${s.n} ${escH(s.name)}</span></div><div class="mon-bars">${meterHtml('v' + s.n, 2, true)}</div></div>`).join('')}</div>` : ''}
      <div class="mon-meters">${outs.map((o) => `<div class="mon-out"><span class="mon-name" title="${escH(o.name)}">${escH(o.name)}</span><div class="mon-bars">${meterHtml('a:' + o.id, 2)}</div></div>`).join('')}
      <div class="mon-scale">${[-60, -24, -12, -6, 0].map((d) => `<span style="left:${pct(d)}%">${d}</span>`).join('')}</div></div>`;
    st.meters.clear();
    root.querySelectorAll('.mbar').forEach((b) => st.meters.set(b.dataset.k, { el: b, mask: b.querySelector('.mmask'), pk: b.querySelector('.mpk'), v: FLOOR, hold: FLOOR, holdT: 0 }));
  }
  function meterHtml(key, n, thin) { return Array.from({ length: n }, (_, i) => `<div class="mbar ${thin ? 'thin' : ''}" data-k="${key}|${i}"><div class="mmask"></div><div class="mpk"></div></div>`).join(''); }
  function setMeter(key, peak) {
    const m = st.meters.get(key); if (!m) return;
    const now = performance.now(), db = toDb(peak);
    // fast up, steady fall (about 26 dB a second), peak marker held for 1.5 s
    m.v = db > m.v ? db : Math.max(db, m.v - 1.7);
    if (db >= m.hold || now - m.holdT > 1500) { m.hold = db; m.holdT = now; }
    m.mask.style.width = (100 - pct(m.v)) + '%';
    const hp = pct(m.hold);
    m.pk.style.left = `calc(${hp}% - 1px)`; m.pk.style.display = hp > 0 ? '' : 'none';
    m.pk.classList.toggle('clip', m.hold > -0.5);
  }

  // ---------- reading levels ----------
  async function tick() {
    if (!visible()) return;
    build();
    st.tick++;
    try {
      const ids = showAudioOutputs().map((o) => o.id);
      const lv = engine.router.levels(ids);
      for (const id of ids) (lv[id] || []).forEach(([pk], ch) => setMeter(`a:${id}|${ch}`, pk));
    } catch (e) {}
    if (st.busy || st.tick % 4) return; // screens: about 4 times a second for levels, pictures every other time
    st.busy = true;
    try {
      const wantPics = pictures && st.tick % 8 === 0;
      const res = await window.api.monitorGrab({ video: wantPics, width: 240 });
      const open = new Set(res.map((r) => r.n));
      for (const scr of document.querySelectorAll('#monitor .mon-scr')) {
        const n = Number(scr.dataset.n), r = res.find((x) => x.n === n);
        scr.classList.toggle('closed', !open.has(n));
        if (r && r.img) { const img = scr.querySelector('img'); img.src = 'data:image/jpeg;base64,' + r.img; }
        // the loudest of that screen's audio routes, per channel
        const chans = [0, 0];
        if (r && r.levels) for (const per of Object.values(r.levels)) per.forEach(([pk], ch) => { chans[Math.min(1, ch)] = Math.max(chans[Math.min(1, ch)], pk); });
        chans.forEach((pk, ch) => setMeter(`v${n}|${ch}`, pk));
      }
    } catch (e) {} finally { st.busy = false; }
  }

  function setOpen(on) {
    const m = $('#monitor'); if (!m) return;
    m.classList.toggle('hidden', !on);
    const b = $('#monToggle'); if (b) b.classList.toggle('on', !!on);
    try { localStorage.setItem('showcue.monitorOpen', on ? '1' : '0'); } catch (e) {}
    st.shape = '';
    if (on) build();
  }
  function setPictures(on) {
    pictures = !!on; try { localStorage.setItem('showcue.monitorPictures', on ? '1' : '0'); } catch (e) {}
    st.shape = ''; build();
  }
  function init() {
    let open = true; try { open = localStorage.getItem('showcue.monitorOpen') !== '0'; } catch (e) {}
    setOpen(open);
    $('#monToggle').onclick = () => setOpen($('#monitor').classList.contains('hidden'));
    $('#monitor').addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      ContextMenu.show(e.clientX, e.clientY, [
        { label: 'Show screen pictures', checked: pictures, action: () => setPictures(!pictures) },
        { label: 'Hide monitor', action: () => setOpen(false) }
      ]);
    });
    st.timer = setInterval(tick, 66);
  }
  return { init, setOpen, setPictures, rebuild: () => { st.shape = ''; }, get pictures() { return pictures; } };
})();
window.Monitor = Monitor;

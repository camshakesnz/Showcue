'use strict';
/* Feeds the stage display (see src/stagedisplay.js): what's running with its timers, what's next with
   its notes, the screens, and the operator's message. Sent a few times a second; the page keeps the
   timers counting in between. Also the Stage message window and the stage display settings. */
const StageFeed = (() => {
  const st = { message: '', flash: false };
  const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PRESETS = ['Standby', 'Hold please', '5 minutes', '2 minutes', 'Places please', 'Speed up', 'Stretch', 'Wrap up'];

  function build() {
    const list = engine.instances.filter((i) => i.live && !['osc', 'memo', 'stop'].includes(i.cue.type) && !(i.parent && i.cue.type !== 'audio' && i.cue.type !== 'video'));
    const running = list.map((i) => {
      const pre = i.state === 'prewait';
      const pos = pre ? i.clock.now() : i.position();
      const dur = pre ? i.preWait : i.duration;
      const [kind, dest] = activeKind(i);
      return {
        id: i.id, number: i.parent ? i.parent.cue.number : i.cue.number,
        name: (i.parent ? (i.parent.cue.name ? i.parent.cue.name + ' › ' : '') : '') + (i.cue.name || ''),
        type: i.cue.type, kind, dest, elapsed: Math.max(0, pos || 0), duration: Number.isFinite(dur) && dur > 0 && !i.cue.loop ? dur : null,
        paused: !!(i.paused || engine.paused), prewait: pre, loop: !!i.cue.loop
      };
    });
    // the big "Now" timer: the newest audio or video with a known length (same as the RUNNING box)
    const main = engine.instances.filter((i) => i.live && i.state === 'running' && (i.kind === 'audio' || i.kind === 'video') && Number.isFinite(i.duration) && !i.cue.loop && !i.cue.playlist).pop()
      || engine.instances.filter((i) => i.live && !i.parent && i.cue.type !== 'osc').pop();
    const c = state.show.cues[state.playhead];
    const outs = videoOutputs();
    return {
      show: state.show.title || '', list: state.show.lists.length > 1 ? activeList().name : '', clock: Date.now(),
      running, main: main ? main.id : null,
      next: c ? { number: c.number || '', name: c.name || '', notes: c.notes || '', type: c.type } : null,
      screens: outs.map((o, i) => ({ n: i + 1, name: o.name || 'Screen ' + (i + 1), open: openScreens.has(i + 1) })).filter((s, i) => outs[i].enabled !== false),
      message: st.message, flash: st.flash
    };
  }
  let openScreens = new Set();
  async function refreshOpen() { try { openScreens = new Set(await window.api.openOutputs()); } catch (e) {} }
  setInterval(refreshOpen, 2000); refreshOpen();
  // ~4 times a second; elapsed times are rounded so an idle show doesn't send anything new
  setInterval(() => {
    try {
      const s = build();
      s.running.forEach((r) => { r.elapsed = Math.round(r.elapsed * 4) / 4; });
      s.clock = Math.floor(s.clock / 1000) * 1000;
      window.api.stageState(s);
    } catch (e) {}
  }, 250);

  function setMessage(text, flash) {
    st.message = String(text || '').trim(); st.flash = !!(st.message && flash);
    log(st.message ? `Stage message: “${st.message}”${st.flash ? ' (flashing)' : ''}` : 'Stage message cleared');
    const b = document.getElementById('stageBtn'); if (b) b.classList.toggle('on', !!st.message);
  }

  // the Stage window: message, presets, and how to open the display
  async function openDialog() {
    const s = await window.api.stageStatus();
    const urls = s.ok ? s.urls.map((u) => `<a data-url="${escH(u.url)}">${escH(u.url)}</a> <span class="help">${escH(u.name)}</span>`).join('<br>') : '';
    openModal(`<h2>Stage display</h2>
      ${s.ok ? `<div class="help">Open on any phone, tablet or computer on the show network:<br>${urls || '<i>no network</i>'}<br>${s.clients} open now. Set it up in Settings › Control &amp; OSC.</div>` : `<div class="help">The stage display is off. Turn it on in <a id="sdSettings">Settings › Control &amp; OSC</a>.</div>`}
      <div class="field" style="margin-top:12px"><label>Message to stage</label><textarea id="sdMsg" rows="2" placeholder="e.g. Hold please">${escH(st.message)}</textarea></div>
      <div class="btnrow wrap">${PRESETS.map((p) => `<button class="mini sd-pre">${escH(p)}</button>`).join('')}</div>
      <div class="check"><input type="checkbox" id="sdFlash" ${st.flash ? 'checked' : ''}><label for="sdFlash">Flash it</label></div>
      <div class="modal-actions"><button id="sdClear">Clear message</button><button id="sdClose">Close</button><button id="sdSend" class="primary">Show message</button></div>`, (root) => {
      root.querySelectorAll('a[data-url]').forEach((a) => (a.onclick = () => window.api.openUrl(a.dataset.url)));
      const set = root.querySelector('#sdSettings'); if (set) set.onclick = () => { closeModal(); openSettings.lastTab = 'control'; openSettings(); };
      root.querySelectorAll('.sd-pre').forEach((b) => (b.onclick = () => { root.querySelector('#sdMsg').value = b.textContent; }));
      root.querySelector('#sdSend').onclick = () => { setMessage(root.querySelector('#sdMsg').value, root.querySelector('#sdFlash').checked); closeModal(); };
      root.querySelector('#sdClear').onclick = () => { setMessage(''); closeModal(); };
      root.querySelector('#sdClose').onclick = closeModal;
      const ta = root.querySelector('#sdMsg'); ta.focus(); ta.select();
      ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); root.querySelector('#sdSend').click(); } };
    });
  }

  // Settings › Control & OSC
  async function settingsSection(root) {
    if (!root) return;
    const ms = await window.api.getSettings();
    const draw = async () => {
      const s = await window.api.stageStatus();
      let displays = []; try { displays = await window.api.listDisplays(); } catch (e) {}
      root.innerHTML = `<h4>Stage display</h4>
        <div class="help">A screen for backstage: clock, what’s running with count-up and count-down timers, what’s next with its notes, pictures of the video screens, and your messages (the <b>Stage</b> button by Active cues, or OSC <code>/stage/message</code>). It’s a web page, so any phone, tablet or computer on the show network can open it, and it can’t control anything. Add <code>?screens=0</code> to the address to leave the pictures out.</div>
        <div class="row2">
          <div class="field"><div class="check"><input type="checkbox" id="sdOn" ${ms.stageEnabled ? 'checked' : ''}><label for="sdOn">Turn on the stage display</label></div></div>
          <div class="field"><label>Port</label><input id="sdPort" type="number" value="${Number(ms.stagePort) || 53080}"></div>
        </div>
        <div class="check"><input type="checkbox" id="sdPics" ${ms.stagePictures !== false ? 'checked' : ''}><label for="sdPics">Include pictures of the video screens (only while someone has it open)</label></div>
        <div class="help">${s.ok ? `Running · ${s.clients} open · ${s.urls.map((u) => `<a data-url="${escH(u.url)}">${escH(u.url)}</a>`).join(' · ') || 'no network'}` : s.error && s.error !== 'disabled' ? `<span style="color:#fca5a5">Can’t start: ${escH(s.error)}${s.error === 'EADDRINUSE' ? ' (port in use – pick another)' : ''}</span>` : 'Off.'}</div>
        <div class="row2" style="margin-top:8px">
          <div class="field"><label>Also show it full screen on a display attached to this computer</label><select id="sdDisp"><option value="">None</option>${displays.map((d) => `<option value="${escH(d.id)}" ${String(ms.stageWindowDisplay) === String(d.id) && s.window ? 'selected' : ''}>${escH(d.label)}</option>`).join('')}</select></div>
          <div class="field"><label>&nbsp;</label><div class="btnrow"><button id="sdOpen" ${ms.stageEnabled ? '' : 'disabled'}>Open in browser</button></div></div>
        </div>`;
      root.querySelectorAll('a[data-url]').forEach((a) => (a.onclick = () => window.api.openUrl(a.dataset.url)));
      const upd = async (patch) => { await applySettings(patch); Object.assign(ms, state.settings); setTimeout(draw, 400); };
      root.querySelector('#sdOn').onchange = (e) => upd({ stageEnabled: e.target.checked });
      root.querySelector('#sdPort').onchange = (e) => upd({ stagePort: Math.max(1024, Math.min(65535, Number(e.target.value) || 53080)) });
      root.querySelector('#sdPics').onchange = (e) => upd({ stagePictures: e.target.checked });
      root.querySelector('#sdDisp').onchange = async (e) => { if (e.target.value && !ms.stageEnabled) await upd({ stageEnabled: true }); await window.api.stageWindow(e.target.value || null); ms.stageWindowDisplay = e.target.value || null; setTimeout(draw, 600); };
      root.querySelector('#sdOpen').onclick = () => { const u = s.ok ? `http://127.0.0.1:${s.port}/` : null; if (u) window.api.openUrl(u); };
    };
    draw();
  }
  return { build, setMessage, openDialog, settingsSection, get message() { return st.message; } };
})();
window.StageFeed = StageFeed;

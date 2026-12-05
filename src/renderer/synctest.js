'use strict';
/* Audio / video sync test (Settings › Video). The chosen screens show a looping countdown with a
   sweep hand and a full-screen white flash at zero; the chosen audio outputs beep at exactly the
   same moment (short pips on each count, a long beep on the flash). Both are timed from the same
   clock, and the beep allows for the audio interface's own reported delay, so any gap you see
   and hear is the projector / screen / speaker chain. Runs until you stop it (pill in the top bar,
   Stop all or PANIC). */
const SyncTest = (() => {
  const st = { on: false, t0: 0, period: 3, screens: [], outputs: [], level: -18, pips: true, timer: null, last: new Map(), nodes: new Set() };
  const epoch = () => performance.timeOrigin + performance.now();
  const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let saved = {}; try { saved = JSON.parse(localStorage.getItem('showcue.syncTest') || '{}'); } catch (e) {}
  const keep = () => { try { localStorage.setItem('showcue.syncTest', JSON.stringify({ screens: st.screens, outputs: st.outputs, period: st.period, level: st.level, pips: st.pips })); } catch (e) {} };

  // the audio-context time at which a sound reaches the speakers at wall-clock time `ep`
  function ctxTimeAt(ctx, ep) {
    const perf = ep - performance.timeOrigin;
    let ts = null; try { ts = ctx.getOutputTimestamp(); } catch (e) {}
    if (ts && ts.performanceTime > 0) return ts.contextTime + (perf - ts.performanceTime) / 1000;
    return ctx.currentTime + (perf - performance.now()) / 1000 - (ctx.outputLatency || ctx.baseLatency || 0);
  }
  function tone(bus, at, freq, len, db) {
    const ctx = bus.ctx, t = ctxTimeAt(ctx, at);
    if (t < ctx.currentTime + 0.005) return; // too late for this one
    const lvl = Math.pow(10, db / 20);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 0.002);
    g.gain.setValueAtTime(lvl, t + len); g.gain.linearRampToValueAtTime(0, t + len + 0.004);
    o.connect(g); g.connect(bus.node);
    o.start(t); o.stop(t + len + 0.01);
    st.nodes.add(o);
    o.onended = () => { st.nodes.delete(o); try { g.disconnect(); } catch (e) {} };
  }
  // keep about a second and a half of beeps queued on each output
  function schedule() {
    if (!st.on) return;
    const now = epoch(), ahead = now + 1500;
    for (const id of st.outputs) {
      let bus; try { bus = engine.router.bus(id); } catch (e) { continue; }
      let from = Math.max(st.last.get(id) || 0, now);
      // every whole second from t0: the flash (long beep) on each period, a pip on the counts
      let k = Math.ceil((from - st.t0) / 1000);
      for (; st.t0 + k * 1000 <= ahead; k++) {
        const at = st.t0 + k * 1000;
        if (at <= (st.last.get(id) || 0)) continue;
        const flash = ((k % st.period) + st.period) % st.period === 0;
        if (flash) tone(bus, at, 1000, 0.1, st.level);
        else if (st.pips) tone(bus, at, 1000, 0.025, st.level - 10);
        st.last.set(id, at);
      }
    }
  }
  function start(opts = {}) {
    stop(true);
    Object.assign(st, { screens: opts.screens ?? st.screens, outputs: opts.outputs ?? st.outputs, period: Number(opts.period ?? st.period) || 3, level: Number(opts.level ?? st.level), pips: opts.pips ?? st.pips });
    keep();
    st.on = true; st.last.clear();
    st.t0 = Math.ceil(epoch() / 1000) * 1000 + 1000; // first flash a second or two from now
    engine.router.resumeAll();
    const names = videoOutputs().map((o) => o.name || '');
    if (st.screens.length) window.api.outputCmd({ op: 'syncTest', on: true, t0: st.t0, period: st.period, names, screens: st.screens });
    schedule();
    st.timer = setInterval(schedule, 200);
    log(`Sync test on: screens ${st.screens.join(', ') || 'none'}, outputs ${st.outputs.map(outputName).join(', ') || 'none'}, every ${st.period} s`);
    pill();
  }
  function stop(quiet) {
    const was = st.on;
    st.on = false; clearInterval(st.timer); st.timer = null;
    for (const o of st.nodes) { try { o.stop(); } catch (e) {} }
    st.nodes.clear();
    window.api.outputCmd({ op: 'syncTest', on: false });
    if (was && !quiet) log('Sync test off');
    pill();
    const b = document.getElementById('syncGo'); if (b) b.textContent = 'Start sync test';
  }
  function pill() {
    let p = document.getElementById('pillSync');
    if (!p) {
      const ref = document.getElementById('pillCheck'); if (!ref) return;
      p = document.createElement('span'); p.id = 'pillSync'; p.className = 'pill bad'; p.title = 'Click to stop the sync test';
      p.onclick = () => stop();
      ref.parentNode.insertBefore(p, ref);
    }
    p.textContent = '■ Sync test running';
    p.style.display = st.on ? '' : 'none';
  }

  // Settings › Video
  async function settingsSection(root) {
    if (!root) return;
    const outs = videoOutputs(), auds = showAudioOutputs();
    let open = []; try { open = await window.api.openOutputs(); } catch (e) {}
    const scrSel = st.on ? st.screens : saved.screens || open;
    const audSel = st.on ? st.outputs : saved.outputs || ['main'];
    const per = st.on ? st.period : saved.period || 3, lvl = st.on ? st.level : saved.level ?? -18, pips = st.on ? st.pips : saved.pips ?? true;
    root.innerHTML = `<h4>Audio / video sync test</h4>
      <div class="help">The screens show a countdown with a sweep hand and flash white at zero; the audio outputs beep at the same instant (a short pip on each count). Both run from the same clock, and the beep already allows for the audio interface’s own delay, so any gap you see and hear comes from the projector, screen or speaker system. Runs until you stop it here, with the red pill at the top, Stop all or PANIC. Screens must be open (above) to show it.</div>
      <div class="sync-grid">
        <div><label class="sublabel">Screens</label>${outs.map((o, i) => `<label class="check"><input type="checkbox" data-scr="${i + 1}" ${scrSel.includes(i + 1) ? 'checked' : ''}> ${i + 1}: ${escH(o.name || 'Screen ' + (i + 1))}${open.includes(i + 1) ? '' : ' <span class="help">· closed</span>'}</label>`).join('') || '<div class="help">No screens set up.</div>'}</div>
        <div><label class="sublabel">Audio outputs</label>${auds.map((o) => `<label class="check"><input type="checkbox" data-aud="${escH(o.id)}" ${audSel.includes(o.id) ? 'checked' : ''}> ${escH(o.name)}</label>`).join('')}</div>
        <div><label class="sublabel">Settings</label>
          <label class="check">Flash every <select id="syncPer">${[2, 3, 4, 5, 10].map((n) => `<option value="${n}" ${n === Number(per) ? 'selected' : ''}>${n} s</option>`).join('')}</select></label>
          <label class="check">Beep level <input id="syncLvl" type="number" min="-60" max="0" step="1" value="${lvl}" style="width:64px"> dB</label>
          <label class="check"><input type="checkbox" id="syncPips" ${pips ? 'checked' : ''}> Pip on each count</label>
        </div>
      </div>
      <div class="btnrow"><button id="syncGo" class="primary">${st.on ? 'Stop sync test' : 'Start sync test'}</button></div>`;
    const read = () => ({
      screens: [...root.querySelectorAll('[data-scr]')].filter((c) => c.checked).map((c) => Number(c.dataset.scr)),
      outputs: [...root.querySelectorAll('[data-aud]')].filter((c) => c.checked).map((c) => c.dataset.aud),
      period: Number(root.querySelector('#syncPer').value), level: Math.max(-60, Math.min(0, Number(root.querySelector('#syncLvl').value) || -18)), pips: root.querySelector('#syncPips').checked
    });
    root.querySelector('#syncGo').onclick = () => {
      if (st.on) { stop(); return; }
      const o = read();
      if (!o.screens.length && !o.outputs.length) { alert('Pick at least one screen or audio output.'); return; }
      if (o.outputs.length && o.level > -6 && !confirm(`Beep at ${o.level} dB is loud. Start anyway?`)) return;
      start(o);
      root.querySelector('#syncGo').textContent = 'Stop sync test';
    };
    // changing a setting while it runs restarts it with the new settings
    root.querySelectorAll('input, select').forEach((x) => x.addEventListener('change', () => { saved = read(); if (st.on) start(saved); else { Object.assign(st, saved); keep(); } }));
  }
  return { start, stop, settingsSection, get on() { return st.on; }, get t0() { return st.t0; }, get period() { return st.period; } };
})();
window.SyncTest = SyncTest;

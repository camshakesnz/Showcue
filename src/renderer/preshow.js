'use strict';
/* Pre-show check: one screen that confirms everything is ready before doors open.
   Uses globals from app.js at call time. */
const Preshow = {
  async run() {
    const out = [];
    const add = (status, title, detail = '', fix = null) => out.push({ status, title, detail, fix });
    const s = state.settings, show = state.show;
    const cues = allCues();
    const used = (t) => cues.filter((c) => c.type === t && !c.disabled);

    // ---- show file ----
    if (!state.showPath) add('bad', 'Show has never been saved', 'Save it so it can be reopened, backed up and copied to the backup machine.', { label: 'Save…', fn: () => save(true) });
    else if (state.dirty) add('warn', 'Unsaved changes', baseName(state.showPath), { label: 'Save', fn: () => save(false) });
    else add('ok', 'Show saved', baseName(state.showPath));

    // ---- media ----
    if (state.missing.size) add('bad', `${state.missing.size} cue${state.missing.size === 1 ? '' : 's'} with missing media`, cues.filter((c) => state.missing.has(c.id)).slice(0, 6).map((c) => c.number || c.name).join(', '), { label: 'Find…', fn: () => { closeModal(); relinkMedia(); } });
    else add('ok', 'All media files found');
    await MediaCheck.checkCues();
    const bad = cues.filter((c) => cueProblem(c));
    if (bad.length) add('bad', `${bad.length} cue${bad.length === 1 ? '' : 's'} with media ShowCue can’t play`, bad.slice(0, 6).map((c) => c.number || c.name).join(', '), { label: 'Convert…', fn: () => MediaCheck.open() });
    else add('ok', 'All media plays on this computer');

    // ---- lighting park ----
    if (lighting.park.size) add('bad', `${lighting.park.size} lighting fixture${lighting.park.size === 1 ? ' is' : 's are'} parked`, 'Cues can’t change parked fixtures on the rig. Release them before the show.', { label: 'Release', fn: () => { lighting.parkRelease(); log('Released all parked fixtures'); closeModal(); Preshow.open(); } });

    // ---- audio ----
    let devices = [];
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch (e) {}
    const map = audioMap();
    const outsUsed = new Set(cues.filter((c) => (c.type === 'audio' || c.type === 'video') && !c.disabled).map((c) => c.output || 'main'));
    for (const o of showAudioOutputs()) {
      const cfg = map[o.id] || map.main;
      const present = cfg.deviceId === 'default' || devices.some((d) => d.deviceId === cfg.deviceId);
      const ch = Number(cfg.ch) || 1;
      let max = 2;
      if (present) { try { max = await AudioRouter.channelCount(cfg.deviceId); } catch (e) {} }
      const chText = cfg.mono ? `ch ${ch}` : `ch ${ch}–${ch + 1}`;
      const need = cfg.mono ? ch : ch + 1;
      const label = `${o.name} → ${cfg.label || cfg.deviceId} (${chText})`;
      if (!present) add(outsUsed.has(o.id) ? 'bad' : 'warn', `Audio output “${o.name}”: interface not connected`, `${cfg.label || cfg.deviceId} isn’t connected – sound for this output goes nowhere.`, { label: 'Settings', fn: openSettings });
      else if (need > max) add('bad', `Audio output “${o.name}”: channels ${chText} don’t exist`, `The interface has ${max} output channels.`, { label: 'Settings', fn: openSettings });
      else if (cfg.deviceId === 'default' && outsUsed.has(o.id)) add('warn', `Audio output “${o.name}” uses the system default`, 'If macOS/Windows switches its default (e.g. headphones plugged in), the sound follows. Pick the interface by name.', { label: 'Settings', fn: openSettings });
      else add('ok', `Audio: ${label}`);
    }

    // ---- video ----
    const displays = await window.api.listDisplays();
    const open = await window.api.openOutputs();
    const screensUsed = new Set();
    used('video').forEach((c) => (c.screens || [1]).forEach((n) => screensUsed.add(n)));
    const dli = await window.api.decklinkInfo();
    const dls = await window.api.decklinkStatus();
    videoOutputs().forEach((o, i) => {
      const n = i + 1;
      o = { ...o, name: o.name && o.name !== `Screen ${n}` ? o.name : 'video' };
      if (!screensUsed.has(n) && o.enabled === false) return;
      if (o.decklink) {
        const used = screensUsed.has(n);
        const dev = dli.available && dli.devices.find((d) => d.id === o.decklink.id);
        const st = dls[n];
        if (o.enabled === false) add(used ? 'bad' : 'info', `Screen ${n} (${o.name}) is a DeckLink output but switched off`, '', { label: 'Settings', fn: openSettings });
        else if (!dli.available) add(used ? 'bad' : 'warn', `Screen ${n} (${o.name}): DeckLink not available`, dli.reason);
        else if (!dev) add(used ? 'bad' : 'warn', `Screen ${n} (${o.name}): ${o.decklink.name || 'DeckLink device'} isn’t connected`, 'Check the Thunderbolt/PCIe connection and Blackmagic Desktop Video Setup.');
        else if (!open.includes(n) || !st) add(used ? 'warn' : 'info', `Screen ${n} (${o.name}) isn’t open`, `${dev.name} – ${o.decklink.modeName || o.decklink.mode}`, { label: 'Open', fn: () => openOutput(n) });
        else if (st.dropped > 0 || st.late > 0) add('warn', `Screen ${n} (${o.name}): ${st.dropped} dropped / ${st.late} late frames on the DeckLink`, 'The computer may be struggling – close other apps, or pick a lower frame rate.');
        else add('ok', `Screen ${n} (${o.name}) running on ${dev.name}`, `${o.decklink.modeName || o.decklink.mode} · ${st.pixelFormat} · ${st.frames} frames out`);
        return;
      }
      const d = o.displayId && displays.find((x) => String(x.id) === String(o.displayId));
      if (screensUsed.has(n) && o.enabled === false) add('bad', `Screen ${n} (${o.name}) is used by cues but switched off`, '', { label: 'Settings', fn: openSettings });
      else if (!d || d.primary) add(screensUsed.has(n) ? 'bad' : 'warn', `Screen ${n} (${o.name}): ${o.displayId ? 'its display isn’t connected' : 'no display chosen'}`, 'Video would open as a window on the main screen.', { label: 'Settings', fn: openSettings });
      else if (!open.includes(n)) add(screensUsed.has(n) ? 'warn' : 'info', `Screen ${n} (${o.name}) isn’t open`, d.label, { label: 'Open', fn: () => openOutput(n) });
      else add('ok', `Screen ${n} (${o.name}) open`, d.label);
    });

    // ---- lighting ----
    const L = show.lighting || {};
    const lightCues = used('light').length;
    if ((L.fixtures || []).length || lightCues) {
      const ds = await window.api.dmxStatus();
      const ifs = await window.api.dmxInterfaces();
      if (s.backupMode) add('info', 'Lighting: backup machine – DMX is not sent from here', '');
      else if (!s.dmxEnabled) add('bad', 'Lighting: DMX output is off', `${(L.fixtures || []).length} fixtures patched, ${lightCues} light cues.`, { label: 'Turn on', fn: () => applySettings({ dmxEnabled: true }) });
      else if (s.dmxIface && !ifs.some((i) => i.address === s.dmxIface)) add('bad', `Lighting: network interface ${s.dmxIface} isn’t connected`, 'Plug in the lighting network or choose another interface.', { label: 'Settings', fn: openSettings });
      else if (!ifs.length) add('bad', 'Lighting: no network connection', 'Art-Net/sACN needs a wired or Wi-Fi network.');
      else if (ds.netBlocked) add('bad', 'Lighting: macOS is blocking DMX output', 'ShowCue needs Local Network permission. Turn ShowCue on in System Settings › Privacy & Security › Local Network.', { label: 'Open settings', fn: () => window.api.dmxPrivacy() })
      else if (ds.errors && ds.lastError) add('warn', `Lighting: send errors (${ds.lastError})`, `${ds.errors} errors, ${ds.packets} packets sent.`);
      else add('ok', `Lighting: DMX on, ${(L.outputs || []).filter((o) => o.enabled !== false).length} universe output(s)`, `${(L.fixtures || []).length} fixtures`);
    }

    const offFix = (L.fixtures || []).filter((f) => f.disabled);
    if (offFix.length) add('warn', `Lighting: ${offFix.length} fixture${offFix.length === 1 ? ' is' : 's are'} turned off in Patch`, offFix.map((f) => `${f.fid} ${f.name || ''}`.trim()).join(', '));

    // ---- OSC ----
    const oscCues = used('osc');
    const dests = (show.settings.oscDestinations || []).filter((d) => oscCues.some((c) => (c.destination || (show.settings.oscDestinations[0] || {}).id) === d.id));
    if (s.backupMode && dests.length) add('info', 'OSC: backup machine – OSC is not sent from here');
    else {
      const results = await Promise.all(dests.map(async (d) => ({ d, ok: d.host ? await window.api.ping(d.host) : false })));
      for (const { d, ok } of results) {
        if (!d.host) add('bad', `OSC destination “${d.name}” has no IP address`, `${oscCues.filter((c) => c.destination === d.id).length} cues send to it.`, { label: 'Settings', fn: openSettings });
        else if (!ok) add('warn', `OSC destination “${d.name}” (${d.host}) doesn’t answer a ping`, 'Check the network and that the device is on. (Some devices don’t answer pings even when working.)');
        else add('ok', `OSC destination “${d.name}” (${d.host}) is reachable`);
      }
    }
    if (state.oscIn && state.oscIn.ok) add('ok', `Listening for Companion on port ${state.oscIn.port}`);
    else if (state.oscIn && state.oscIn.error !== 'disabled') add('warn', `OSC input not working (${state.oscIn.error})`, 'Another app may be using the port.', { label: 'Settings', fn: openSettings });

    // ---- cue list sanity ----
    const nums = new Map();
    cues.forEach((c) => { const n = String(c.number || '').trim().toLowerCase(); if (n) nums.set(n, (nums.get(n) || 0) + 1); });
    const dup = [...nums].filter(([, k]) => k > 1).map(([n]) => n);
    if (dup.length) add('warn', `Duplicate cue numbers: ${dup.slice(0, 8).join(', ')}`, 'Companion, buttons and fade/stop cues find cues by number – only the first one with that number is used.');
    const targets = cues.filter((c) => (c.type === 'fade' || (c.type === 'stop' && !c.scope)) && c.target && !nums.has(String(c.target).trim().toLowerCase()));
    if (targets.length) add('warn', 'Fade/stop cues pointing at cue numbers that don’t exist', targets.map((c) => `${c.number || c.name} → ${c.target}`).join(', '));
    const btnBad = showButtons().items.filter((b) => ACTION_NEEDS_CUE.has(b.action) && !nums.has(String(b.cue || '').trim().toLowerCase()));
    if (btnBad.length) add('warn', 'Buttons pointing at cues that don’t exist', btnBad.map((b) => `${b.label} → ${b.cue || '(none)'}`).join(', '), { label: 'Edit buttons', fn: () => editButtons() });
    const empty = cues.filter((c) => (c.type === 'audio' || c.type === 'video') && !c.file && !c.disabled);
    if (empty.length) add('warn', `${empty.length} media cue${empty.length === 1 ? '' : 's'} with no file chosen`, empty.slice(0, 6).map((c) => c.number || c.name).join(', '));

    // ---- main / backup ----
    for (const item of LinkCtl.checkItems()) add(...item);

    // ---- computer ----
    const pw = await window.api.power(state.showPath);
    if (pw.onBattery) add('warn', 'Running on battery', 'Plug in the power supply – laptops slow down to save battery.');
    else add('ok', 'On mains power');
    add(pw.sleepBlocked ? 'ok' : 'warn', pw.sleepBlocked ? 'Computer and displays won’t sleep while ShowCue is open' : 'Sleep prevention isn’t active');
    if (Number.isFinite(pw.freeBytes)) add(pw.freeBytes < 2e9 ? 'warn' : 'ok', `${(pw.freeBytes / 1e9).toFixed(1)} GB free on the show drive`);
    add('info', 'Also check by hand', 'Notifications/Focus off (Do Not Disturb), automatic updates paused, Wi-Fi off if not needed, screen savers off, other apps closed.');
    return out;
  },

  async open() {
    openModal(`<h2>Pre-show check</h2><div class="help">Checking…</div>`);
    const items = await this.run();
    const order = { bad: 0, warn: 1, info: 2, ok: 3 };
    items.sort((a, b) => order[a.status] - order[b.status]);
    const nBad = items.filter((i) => i.status === 'bad').length, nWarn = items.filter((i) => i.status === 'warn').length;
    const icon = { ok: '✓', warn: '!', bad: '✕', info: 'i' };
    openModal(`<h2>Pre-show check</h2>
      <div class="ps-summary ${nBad ? 'bad' : nWarn ? 'warn' : 'ok'}">${nBad ? `${nBad} problem${nBad === 1 ? '' : 's'} to fix` : nWarn ? `Ready, with ${nWarn} thing${nWarn === 1 ? '' : 's'} to check` : 'Ready to go ✓'}</div>
      <div class="ps-list">${items.map((it, i) => `<div class="ps-item ${it.status}"><span class="ps-ic">${icon[it.status]}</span><div class="ps-t"><b>${esc(it.title)}</b>${it.detail ? `<div class="dim">${esc(it.detail)}</div>` : ''}</div>${it.fix ? `<button data-fix="${i}">${esc(it.fix.label)}</button>` : ''}</div>`).join('')}</div>
      <div class="modal-actions"><button id="psAgain">Check again</button><button class="primary" id="psClose">Close</button></div>`, (root) => {
      $('#psClose', root).onclick = closeModal;
      $('#psAgain', root).onclick = () => this.open();
      root.querySelectorAll('[data-fix]').forEach((b) => (b.onclick = async () => { const it = items[Number(b.dataset.fix)]; b.disabled = true; await it.fix.fn(); if (modalOpen() && $('#psAgain')) this.open(); }));
    });
    log(`Pre-show check: ${nBad} problem${nBad === 1 ? '' : 's'}, ${nWarn} warning${nWarn === 1 ? '' : 's'}`);
  }
};
window.Preshow = Preshow;

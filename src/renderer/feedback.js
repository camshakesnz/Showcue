'use strict';
/* Feedback: sends ShowCue's state to Companion (as custom variables) or any OSC receiver,
   so Stream Deck keys can show the standby cue, countdowns and which buttons are on.
   Uses globals from app.js at call time. */
const Feedback = {
  sent: new Map(),   // "dest|name" -> value last sent
  lastFull: 0,

  dests() { return (state.settings.feedback || []).filter((d) => d.enabled !== false && d.host && Number(d.port)); },
  init() {
    setInterval(() => { try { this.tick(); } catch (e) {} }, 250);
    setInterval(() => { try { this.moduleTick(); } catch (e) {} }, 100);
    setInterval(() => { try { this.pushCatalog(); } catch (e) {} }, 1000);
  },

  // ---- ShowCue Companion module (control connection) ----
  modSent: {},
  catalogJson: '',
  moduleTick() {
    if (!state.show) return;
    const v = this.values();
    v.running = [...new Set(engine.instances.filter((i) => i.live && !i.parent).map((i) => String(i.cue.number || '')).filter(Boolean))].join('|');
    v.running_ids = [...new Set(engine.instances.filter((i) => i.live).map((i) => i.cue.id))].join('|');
    v.list_id = activeList().id;
    v.role = state.settings.backupMode ? 'backup' : 'main';
    v.show_mode = state.mode === 'show' ? '1' : '0';
    // lighting programming and cue enable state, for two-way Stream Deck buttons
    const disabled = [];
    state.show.lists.forEach((l) => walk(l.cues, (c) => { if (c.disabled && c.number) disabled.push(String(c.number)); }));
    v.disabled = disabled.join('|');
    const selSet = new Set(lighting.selection);
    const g = lighting.selection.length ? lighting.L.groups.find((x) => x.fixtures.length === selSet.size && x.fixtures.every((f) => selSet.has(f))) : null;
    v.sel_group = g ? g.id : '';
    v.parked_ids = [...lighting.park.keys()].join('|');
    v.standby_list_ids = state.show.lists.map((l) => { const c = l.cues[playheadOf(l)]; return l.id + ':' + (c ? c.id : ''); }).join('|');
    const diff = {};
    for (const [k, val] of Object.entries(v)) if (this.modSent[k] !== val) { diff[k] = val; this.modSent[k] = val; }
    if (Object.keys(diff).length) window.api.cmodState(diff);
  },
  pushCatalog() {
    if (!state.show) return;
    const cues = [];
    state.show.lists.forEach((l) => walk(l.cues, (c, parent) => {
      if (!c.number && parent) return;
      cues.push({ id: c.id, number: String(c.number || ''), name: String(c.name || ''), type: c.type, list: l.id, top: !parent, manual: !!c.manualOnly, color: c.color || '', disabled: !!c.disabled });
    }));
    const show = {
      title: String(state.show.title || ''),
      lists: state.show.lists.map((l, i) => ({ id: l.id, name: l.name, index: i + 1 })),
      cues,
      buttons: showButtons().items.map((b, i) => ({ index: i + 1, label: b.label || '', color: b.color || '', action: b.action, cue: b.cue || '' })),
      groups: (lighting.L.groups || []).map((g, i) => ({ id: g.id, name: g.name || 'Group', index: i + 1 })),
      palettes: (lighting.L.palettes || []).map((p) => ({ id: p.id, kind: p.kind, name: p.name || 'Palette', number: p.number ?? '' })),
      fx: (lighting.L.fx || []).map((x) => ({ id: x.id, name: x.name || 'FX', kind: x.kind }))
    };
    const j = JSON.stringify(show);
    if (j !== this.catalogJson) { this.catalogJson = j; window.api.cmodShow(show); }
  },
  refreshAll() { this.sent.clear(); },

  values() {
    const v = {};
    const L = activeList();
    const ph = L.cues[state.playhead];
    v.standby_number = ph ? String(ph.number || '') : '';
    v.standby_name = ph ? String(ph.name || '') : 'end of list';
    v.standby_notes = ph ? String(ph.notes || '') : '';
    const live = engine.instances.filter((i) => i.live && !i.parent);
    const main = engine.instances.filter((i) => i.live && i.state === 'running' && (i.kind === 'audio' || i.kind === 'video') && Number.isFinite(i.duration) && !i.cue.loop && !i.cue.playlist).pop();
    const top = main ? (main.parent ? main.parent : main) : live.filter((i) => i.cue.type !== 'osc').pop();
    v.running_number = top ? String(top.cue.number || '') : '';
    v.running_name = top ? String(top.cue.name || '') : '';
    if (main) {
      const pos = main.position(), rem = Math.max(0, main.duration - pos);
      v.remaining = '-' + fmt(rem);
      v.remaining_s = String(Math.ceil(rem));
      v.elapsed = fmt(pos);
      v.progress = String(Math.round(Math.min(100, (pos / main.duration) * 100)));
    } else { v.remaining = ''; v.remaining_s = '0'; v.elapsed = ''; v.progress = '0'; }
    v.running_count = String(live.length);
    v.list = L.name;
    v.paused = engine.paused ? '1' : '0';
    v.blackout = lighting.blackout ? '1' : '0';
    v.dmx = state.settings.dmxEnabled && !state.settings.backupMode ? '1' : '0';
    v.mode = state.mode;
    v.show = String(state.show.title || '');
    v.link = window.LinkCtl ? LinkCtl.statusText() : '';
    v.last_number = state.lastFired ? state.lastFired.number : '';
    v.last_name = state.lastFired ? state.lastFired.name : '';
    v.programmer_count = String(lighting.prog.size);
    v.parked_count = String(lighting.park.size);
    v.blind = lighting.blind ? '1' : '0';
    v.gm = String(Math.round(lighting.gm * 100));
    v.selection_count = String(lighting.selection.length);
    v.selection = window.LightUI && LightUI.selectionText ? LightUI.selectionText() : '';
    const ec = window.LightUI && LightUI.editCue;
    v.editing_cue = ec ? `${ec.number ? ec.number + ' ' : ''}${ec.name || ''}`.trim() : '';
    showButtons().items.forEach((b, i) => { v[`button_${i + 1}`] = buttonActive(b) ? '1' : '0'; });
    state.show.lists.forEach((l, i) => { const c = l.cues[playheadOf(l)]; v[`list_${i + 1}_standby`] = c ? String(c.number || c.name || '') : ''; });
    return v;
  },

  tick() {
    const dests = this.dests();
    if (!dests.length || !state.show) return;
    const v = this.values();
    const full = Date.now() - this.lastFull > 5000;
    if (full) this.lastFull = Date.now();
    const msgs = [];
    dests.forEach((d, di) => {
      const prefix = d.prefix ?? 'showcue_';
      for (const [k, val] of Object.entries(v)) {
        const key = `${di}|${k}`;
        if (!full && this.sent.get(key) === val) continue;
        this.sent.set(key, val);
        if (d.mode === 'osc') msgs.push({ host: d.host, port: d.port, address: `/${(prefix || 'showcue_').replace(/_+$/, '')}/${k}`, args: [{ type: 's', value: val }] });
        else msgs.push({ host: d.host, port: d.port, address: `/custom-variable/${prefix}${k}/value`, args: [{ type: 's', value: val }] });
      }
    });
    if (msgs.length) window.api.feedbackSend(msgs);
  },

  names() { return Object.keys(this.values()); },

  settingsSection(box) {
    const render = () => {
      const list = state.settings.feedback || [];
      box.innerHTML = `<h4>Feedback to Companion (this computer)</h4>
        <div class="help">Sends the standby cue, what’s running, the countdown, and which buttons are on, so Stream Deck keys can show them. <b>Companion</b> mode sets Companion custom variables through its OSC listener (Settings › Protocols › OSC, port 12321) – create the custom variables you want in Companion first (Variables › Custom variables), then use them as <code>$(custom:showcue_remaining)</code>. <b>Plain OSC</b> sends <code>/showcue/remaining</code> etc. to anything else. Turn this on for the main machine only, or give the backup a different prefix.</div>
        <div id="fbRows"></div>
        <div class="btnrow"><button id="fbAdd">+ Add feedback destination</button><button id="fbCopy">Copy variable names</button></div>`;
      const rows = $('#fbRows', box);
      list.forEach((d, i) => {
        const r = el(`<div class="fb-row"><input type="checkbox" title="On"><input placeholder="Companion IP" class="fh"><input type="number" class="fp"><select><option value="companion">Companion variables</option><option value="osc">Plain OSC</option></select><input class="fx" placeholder="prefix"><button>✕</button></div>`);
        const [on, host, port, mode, prefix, del] = r.children;
        on.checked = d.enabled !== false; host.value = d.host || ''; port.value = d.port || 12321; mode.value = d.mode || 'companion'; prefix.value = d.prefix ?? 'showcue_';
        const saveRow = () => { list[i] = { enabled: on.checked, host: host.value.trim(), port: Number(port.value) || 12321, mode: mode.value, prefix: prefix.value }; applySettings({ feedback: list }); };
        [host, port, prefix].forEach((x) => (x.onchange = saveRow)); on.onchange = saveRow; mode.onchange = saveRow;
        del.onclick = () => { list.splice(i, 1); applySettings({ feedback: list }).then(render); };
        rows.appendChild(r);
      });
      $('#fbAdd', box).onclick = () => { const l = [...list, { enabled: true, host: '127.0.0.1', port: 12321, mode: 'companion', prefix: 'showcue_' }]; applySettings({ feedback: l }).then(render); };
      $('#fbCopy', box).onclick = () => {
        const p = (list[0] && list[0].prefix) ?? 'showcue_';
        navigator.clipboard.writeText(this.names().map((n) => p + n).join('\n')).then(() => log('Copied the feedback variable names'));
      };
    };
    render();
  }
};
window.Feedback = Feedback;

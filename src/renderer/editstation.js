'use strict';
/* Edit station (multi-machine editing).
   A second computer runs ShowCue as an EDIT STATION: it gets the show (and, if wanted, the media) from
   the main over a wired network, builds and changes cues, and sends its changes back as a change set.
   New media is copied into the main's show folder first. Nothing changes on the main until the
   operator opens "Pull changes" and applies them: one Undo reverts what was applied, a field both
   machines changed keeps the main's value unless the operator picks the station's, and a change to a
   cue that is running (or on standby in show mode) waits until that cue has finished.
   The station never sends OSC or DMX. Uses globals from app.js at call time. */
(function () {
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const J = (v) => JSON.stringify(v === undefined ? null : v);
  const LX_COLLS = ['fixtures', 'groups', 'palettes', 'fx', 'looks'];
  const LX_NAME = { fixtures: 'fixture', groups: 'group', palettes: 'palette', fx: 'FX', looks: 'look' };
  const SKIP_TOP = new Set(['lists', 'lighting', 'cues', 'format', 'version']);

  // ---------- diff: what changed between two serialized shows ----------
  function flat(show) {
    const cues = new Map(), boxes = new Map();
    for (const L of show.lists || []) {
      const go = (arr, parent) => {
        const key = L.id + '|' + (parent || '');
        boxes.set(key, arr.map((c) => c.id));
        arr.forEach((c, i) => {
          const f = { ...c }; delete f.children;
          cues.set(c.id, { fields: f, list: L.id, parent: parent || null, prev: i ? arr[i - 1].id : null, box: key, type: c.type });
          if (c.type === 'group') go(c.children || [], c.id);
        });
      };
      go(L.cues || [], null);
    }
    return { cues, boxes };
  }
  function walkOrder(show) { const out = []; for (const L of show.lists || []) { const go = (arr) => arr.forEach((c) => { out.push(c.id); if (c.type === 'group') go(c.children || []); }); go(L.cues || []); } return out; }
  // longest common subsequence: the cues that kept their order
  function lcs(a, b) {
    const n = a.length, m = b.length;
    if (n * m > 4e6) return new Set(a.filter((x, i) => b[i] === x));
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const keep = new Set();
    for (let i = 0, j = 0; i < n && j < m;) { if (a[i] === b[j]) { keep.add(a[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++; }
    return keep;
  }
  function diff(base, cur) {
    const ops = [];
    const B = flat(base), C = flat(cur);
    // cue lists
    const bl = new Map((base.lists || []).map((l) => [l.id, l])), cl = new Map((cur.lists || []).map((l) => [l.id, l]));
    for (const [id, l] of cl) if (!bl.has(id)) ops.push({ op: 'list', id, from: null, to: { name: l.name } });
    else if (bl.get(id).name !== l.name) ops.push({ op: 'list', id, from: { name: bl.get(id).name }, to: { name: l.name } });
    // lighting: patch, groups, palettes, FX, looks, profiles
    const bL = base.lighting || {}, cL = cur.lighting || {};
    for (const coll of LX_COLLS) {
      const bm = new Map((bL[coll] || []).map((x) => [x.id, x])), cm = new Map((cL[coll] || []).map((x) => [x.id, x]));
      for (const [id, x] of cm) if (!bm.has(id) || J(bm.get(id)) !== J(x)) ops.push({ op: 'lx', coll, id, from: bm.has(id) ? bm.get(id) : null, to: x });
      for (const [id, x] of bm) if (!cm.has(id)) ops.push({ op: 'lx', coll, id, from: x, to: null });
    }
    for (const [k, p] of Object.entries(cL.profiles || {})) if (J((bL.profiles || {})[k]) !== J(p)) ops.push({ op: 'lxProfile', key: k, from: (bL.profiles || {})[k] || null, to: p });
    // show-wide things: title, settings (key by key), buttons, library…
    for (const k of new Set([...Object.keys(base), ...Object.keys(cur)])) {
      if (SKIP_TOP.has(k)) continue;
      if (k === 'settings') { for (const sk of new Set([...Object.keys(base.settings || {}), ...Object.keys(cur.settings || {})])) if (J((base.settings || {})[sk]) !== J((cur.settings || {})[sk])) ops.push({ op: 'showSet', key: 'settings.' + sk, from: (base.settings || {})[sk], to: (cur.settings || {})[sk] }); continue; }
      if (J(base[k]) !== J(cur[k])) ops.push({ op: 'showSet', key: k, from: base[k], to: cur[k] });
    }
    // cues: adds and moves in the station's running order, so each one's neighbour is already in place
    const moved = new Set();
    for (const [key, ids] of C.boxes) {
      const stay = ids.filter((id) => B.cues.has(id) && B.cues.get(id).box === key);
      const before = (B.boxes.get(key) || []).filter((id) => stay.includes(id));
      const keep = lcs(before, stay);
      for (const id of stay) if (!keep.has(id)) moved.add(id);
    }
    for (const [id, c] of C.cues) if (B.cues.has(id) && B.cues.get(id).box !== c.box) moved.add(id);
    for (const id of walkOrder(cur)) {
      const c = C.cues.get(id);
      if (!B.cues.has(id)) ops.push({ op: 'addCue', id, cue: { ...c.fields, ...(c.type === 'group' ? { children: [] } : {}) }, list: c.list, parent: c.parent, after: c.prev });
      else if (moved.has(id)) { const b = B.cues.get(id); ops.push({ op: 'moveCue', id, list: c.list, parent: c.parent, after: c.prev, was: { list: b.list, parent: b.parent, after: b.prev }, label: lbl(c.fields) }); }
    }
    // field changes
    for (const [id, c] of C.cues) {
      const b = B.cues.get(id); if (!b) continue;
      for (const k of new Set([...Object.keys(b.fields), ...Object.keys(c.fields)])) {
        if (k === 'id') continue;
        if (J(b.fields[k]) !== J(c.fields[k])) ops.push({ op: 'setCue', id, key: k, from: b.fields[k], to: c.fields[k], label: lbl(c.fields) });
      }
    }
    // deletions (a group's children go with it)
    for (const [id, b] of B.cues) if (!C.cues.has(id) && !(b.parent && !C.cues.has(b.parent))) ops.push({ op: 'removeCue', id, label: lbl(b.fields), was: b.fields });
    for (const [id, l] of bl) if (!cl.has(id)) ops.push({ op: 'list', id, from: { name: l.name }, to: null });
    return ops;
  }
  const lbl = (f) => `${f.number ? f.number + ' ' : ''}“${f.name || TYPE_LABEL[f.type] || 'cue'}”`;

  // ---------- describing a change ----------
  const short = (v) => { if (v === undefined || v === null || v === '') return '(none)'; const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > 48 ? s.slice(0, 48) + '…' : s; };
  function where(o) {
    const L = listById(o.list), p = o.parent && findCue(o.parent), a = o.after && findCue(o.after);
    if (a) return `after ${cueLabel(a.cue)}`;
    if (o.after) return 'after a cue added in this set';
    if (p) return `at the top of group ${cueLabel(p.cue)}`;
    return `at the top of ${L ? L.name : 'its list'}`;
  }
  function describe(o) {
    switch (o.op) {
      case 'addCue': return `Add ${o.cue.type} cue ${lbl(o.cue)} ${where(o)}`;
      case 'removeCue': return `Delete cue ${o.label}`;
      case 'moveCue': return `Move cue ${o.label} ${where(o)}`;
      case 'setCue': return `Cue ${o.label}: ${o.key} ${short(o.from)} → ${short(o.to)}`;
      case 'lx': { const nm = (o.to || o.from).name || (o.to || o.from).fid || o.id; return `${o.from ? (o.to ? 'Change' : 'Remove') : 'Add'} lighting ${LX_NAME[o.coll]} “${nm}”`; }
      case 'lxProfile': return `${o.from ? 'Update' : 'Add'} fixture type “${(o.to && o.to.name) || o.key}”`;
      case 'list': return o.from && o.to ? `Rename cue list “${o.from.name}” → “${o.to.name}”` : o.to ? `Add cue list “${o.to.name}”` : `Remove cue list “${o.from.name}” (if empty)`;
      case 'showSet': return `Show ${o.key}: ${short(o.from)} → ${short(o.to)}`;
    }
    return o.op;
  }

  // ---------- applying on the main ----------
  const relOf = (p) => (p ? toRel(resolvePath(p), state.showPath) : p);
  const absOf = (p) => (p ? toAbs(p, state.showPath) : p);
  function liveIds() {
    const s = new Set();
    for (const i of engine.instances) if (i.live) { s.add(i.cue.id); let p = i.parent; while (p) { s.add(p.cue.id); p = p.parent; } }
    if (state.mode === 'show') { const sb = activeList().cues[state.playhead]; if (sb) s.add(sb.id); }
    return s;
  }
  // the cue ids a change touches (and their groups): changes wait while any is running
  function touches(o) {
    const ids = [];
    if (o.op === 'setCue' || o.op === 'removeCue' || o.op === 'moveCue') ids.push(o.id);
    if ((o.op === 'addCue' || o.op === 'moveCue') && o.parent) ids.push(o.parent);
    const out = [];
    for (const id of ids) { let f = findCue(id); out.push(id); while (f && f.parent) { out.push(f.parent.id); f = findCue(f.parent.id); } }
    return out;
  }
  // what the main has now for the thing a change replaces (to spot a conflict)
  function mainValue(o) {
    if (o.op === 'setCue') { const f = findCue(o.id); if (!f) return { missing: true }; return { v: o.key === 'file' ? relOf(f.cue.file) : f.cue[o.key] }; }
    if (o.op === 'lx') { const x = (lighting.L[o.coll] || []).find((y) => y.id === o.id); return { v: x || null }; }
    if (o.op === 'lxProfile') return { v: lighting.L.profiles[o.key] || null };
    if (o.op === 'showSet') { const [a, b] = o.key.split('.'); return { v: b !== undefined ? (state.show[a] || {})[b] : state.show[a] }; }
    if (o.op === 'list') { const l = listById(o.id); return { v: l ? { name: l.name } : null }; }
    return { v: undefined };
  }
  // checks one change: 'ok', 'same' (already like that), 'conflict', 'held', 'missing'
  function check(o, live) {
    if (['setCue', 'lx', 'lxProfile', 'showSet', 'list'].includes(o.op)) {
      const m = mainValue(o);
      if (m.missing) return { st: 'missing' };
      if (J(m.v) === J(o.to)) return { st: 'same' };
      if (J(m.v) !== J(o.from)) return { st: 'conflict', main: m.v };
    }
    if (o.op === 'addCue' && findCue(o.id)) return { st: 'same' };
    if ((o.op === 'removeCue' || o.op === 'moveCue') && !findCue(o.id)) return { st: o.op === 'removeCue' ? 'same' : 'missing' };
    if (touches(o).some((id) => live.has(id))) return { st: 'held' };
    return { st: 'ok' };
  }
  function place(o, cue) {
    let arr;
    if (o.parent) { const p = findCue(o.parent); arr = p && p.cue.type === 'group' ? (p.cue.children = p.cue.children || []) : null; }
    if (!arr) { const L = listById(o.list) || activeList(); arr = L.cues; }
    let at = 0;
    if (o.after) { const i = arr.findIndex((c) => c.id === o.after); at = i >= 0 ? i + 1 : arr.length; }
    arr.splice(at, 0, cue);
  }
  function applyOne(o) {
    switch (o.op) {
      case 'addCue': { const c = clone(o.cue); if (c.file) c.file = absOf(c.file); place(o, c); return; }
      case 'removeCue': { const f = findCue(o.id); if (f) f.list.splice(f.index, 1); return; }
      case 'moveCue': { const f = findCue(o.id); if (!f) return; f.list.splice(f.index, 1); place(o, f.cue); return; }
      case 'setCue': { const f = findCue(o.id); if (!f) return; if (o.to === undefined) delete f.cue[o.key]; else f.cue[o.key] = o.key === 'file' ? absOf(o.to) : clone(o.to); return; }
      case 'lx': { const arr = lighting.L[o.coll] = lighting.L[o.coll] || []; const i = arr.findIndex((x) => x.id === o.id); if (!o.to) { if (i >= 0) arr.splice(i, 1); } else if (i >= 0) arr[i] = clone(o.to); else arr.push(clone(o.to)); return; }
      case 'lxProfile': if (o.to) lighting.L.profiles[o.key] = clone(o.to); else delete lighting.L.profiles[o.key]; return;
      case 'showSet': { const [a, b] = o.key.split('.'); if (b !== undefined) { state.show[a] = state.show[a] || {}; if (o.to === undefined) delete state.show[a][b]; else state.show[a][b] = clone(o.to); } else if (o.to === undefined) delete state.show[a]; else state.show[a] = clone(o.to); return; }
      case 'list': {
        const l = listById(o.id);
        if (!o.to) { if (l && !l.cues.length && state.show.lists.length > 1) { state.show.lists.splice(state.show.lists.indexOf(l), 1); if (state.listId === l.id) state.listId = state.show.lists[0].id; } return; }
        if (l) l.name = o.to.name; else state.show.lists.push({ id: o.id, name: o.to.name, cues: [] });
      }
    }
  }
  // apply changes as one undo step; returns how many went in
  function applyOps(ops, why) {
    if (!ops.length) return 0;
    const before = JSON.stringify(state.show);
    try { for (const o of ops) applyOne(o); }
    catch (e) { state.show = ensureLists(JSON.parse(before)); LightingEngine.ensureLighting(state.show); lighting.rebuild(); renderAll(); log(`Edit station: couldn’t apply the changes (${e.message}) – nothing changed`, 'err'); return 0; }
    if (ops.some((o) => o.op === 'lx' || o.op === 'lxProfile')) { lighting.rebuild(); lighting.refresh && lighting.refresh(); }
    if (state.selectedId && !findCue(state.selectedId)) state.selectedId = state.show.cues[0] ? state.show.cues[0].id : null;
    state.playhead = Math.min(state.playhead, state.show.cues.length);
    markDirty(); snapshotNow();
    renderListTabs(); renderAll();
    log(`${why}: applied ${ops.length} change${ops.length === 1 ? '' : 's'}`, 'in');
    return ops.length;
  }

  // ---------- state ----------
  const S = {
    status: { role: 'off' }, sets: [], held: [], unsent: 0, base: null, busy: false
  };
  const role = () => (state.settings.editStation ? 'station' : state.settings.editHostEnabled ? 'main' : 'off');

  // ---------- main side ----------
  window.api.onEditAsk(({ id, what }) => {
    let data = {};
    if (what === 'hello') data = { title: state.show.title, saved: !!state.showPath };
    if (what === 'show') {
      if (role() !== 'main') data = { error: 'not accepting edit stations' };
      else { const d = serialize(); data = { data: d, title: state.show.title, file: state.showPath ? baseName(state.showPath) : null }; }
    }
    window.api.editReply({ id, data });
  });
  window.api.onEditEvent(({ type, data }) => {
    if (type === 'status') { S.status = data; render(); return; }
    if (type === 'changes' && role() === 'main') {
      const set = data.set || {};
      if (!Array.isArray(set.ops) || !set.ops.length) return;
      S.sets.push({ ...set, from: data.from, got: Date.now() });
      log(`Edit station ${data.from}: ${set.ops.length} change${set.ops.length === 1 ? '' : 's'} waiting – press Pull changes`, 'err');
      render();
      return;
    }
    if (type === 'applied' && role() === 'station') {
      log(`The main applied ${data.applied} of your ${data.total} change${data.total === 1 ? '' : 's'}${data.held ? ` (${data.held} wait for a running cue)` : ''}${data.skipped ? `, kept its own value for ${data.skipped}` : ''}`, data.skipped ? 'err' : 'in');
    }
  });
  // held changes go in as soon as their cue has finished
  setInterval(() => {
    if (!S.held.length) return;
    const live = liveIds();
    const ready = S.held.filter((h) => !touches(h.op).some((id) => live.has(id)));
    if (!ready.length) return;
    S.held = S.held.filter((h) => !ready.includes(h));
    applyOps(ready.map((h) => h.op), 'Edit station (held until its cue finished)');
    render();
  }, 500);

  function pendingCount() { return S.sets.reduce((n, s) => n + s.ops.length, 0); }
  function openPull() {
    if (!S.sets.length) { toast('No changes waiting from an edit station'); return; }
    const live = liveIds();
    const rows = [];
    S.sets.forEach((set, si) => set.ops.forEach((o, oi) => { const c = check(o, live); rows.push({ si, oi, o, c }); }));
    const badge = { ok: '', same: '<span class="es-b same">already done</span>', conflict: '<span class="es-b conflict">CONFLICT</span>', held: '<span class="es-b held">waits for its cue to finish</span>', missing: '<span class="es-b same">cue no longer on the main</span>' };
    const html = `<div class="espull"><h3>Changes from the edit station</h3>
      <div class="help">${S.sets.map((s) => `${esc(s.from)} · ${s.ops.length} change${s.ops.length === 1 ? '' : 's'} · sent ${new Date(s.at || s.got).toTimeString().slice(0, 5)}`).join('<br>')}</div>
      <div class="es-list">${rows.map((r, i) => `<label class="es-row ${r.c.st}"><input type="checkbox" data-i="${i}" ${r.c.st === 'ok' || r.c.st === 'held' ? 'checked' : ''} ${r.c.st === 'same' || r.c.st === 'missing' ? 'disabled' : ''}>
        <span class="es-d">${esc(describe(r.o))}${r.c.st === 'conflict' ? `<br><span class="es-c">The main changed this too: main has <b>${esc(short(r.c.main))}</b>, station has <b>${esc(short(r.o.to))}</b>. Ticked = use the station’s.</span>` : ''}</span>${badge[r.c.st]}</label>`).join('')}</div>
      <div class="help">Applying is one Undo. Changes to a running cue${state.mode === 'show' ? ' (or the standby cue)' : ''} go in when it has finished. Unticked changes are dropped.</div>
      <div class="row-btns"><button id="esDiscard" class="danger">Discard all</button><span class="sp"></span><button id="esLater">Later</button><button id="esApply" class="primary">Apply ticked changes</button></div></div>`;
    openModal(html, (root) => {
      $('#esLater', root).onclick = closeModal;
      $('#esDiscard', root).onclick = () => { if (!confirm('Drop every change from the edit station?')) return; finish(rows, new Set()); closeModal(); };
      $('#esApply', root).onclick = () => { const pick = new Set([...root.querySelectorAll('input[data-i]:checked')].map((x) => Number(x.dataset.i))); finish(rows, pick); closeModal(); };
    });
  }
  function finish(rows, pick) {
    const now = [], held = [];
    let skipped = 0;
    const live = liveIds();
    rows.forEach((r, i) => {
      if (!pick.has(i)) { if (r.c.st === 'conflict' || r.c.st === 'ok' || r.c.st === 'held') skipped++; return; }
      const c = check(r.o, live); // again: things may have moved on while the dialog was open
      if (c.st === 'held') held.push({ op: r.o });
      else if (c.st !== 'same' && c.st !== 'missing') now.push(r.o);
    });
    const done = applyOps(now, 'Edit station');
    S.held.push(...held);
    if (held.length) log(`Edit station: ${held.length} change${held.length === 1 ? '' : 's'} wait for a running cue to finish`, 'err');
    for (const set of S.sets) window.api.editNotify({ t: 'applied', setId: set.id, total: set.ops.length, applied: done, held: held.length, skipped });
    S.sets = [];
    render();
  }

  // ---------- station side ----------
  const baseKey = () => 'showcue.editBase:' + (state.showPath || '(unsaved)');
  function normalized() { const d = serialize(); mapFiles(d, (c) => { delete c.fileAbs; }); return d; }
  function setBase(json) { S.base = json; try { localStorage.setItem(baseKey(), json); } catch (e) { log('Edit station: couldn’t store the copy from the main (show too large) – changes are tracked until ShowCue closes', 'err'); } countSoon(); }
  function loadBase() { try { S.base = localStorage.getItem(baseKey()); } catch (e) { S.base = null; } }
  let countTimer = null;
  function countSoon() { clearTimeout(countTimer); countTimer = setTimeout(() => { S.unsent = role() === 'station' && S.base ? diff(JSON.parse(S.base), normalized()).length : 0; render(); }, 400); }

  async function getShow() {
    if (role() !== 'station') return;
    if (S.unsent && !confirm(`You have ${S.unsent} change${S.unsent === 1 ? '' : 's'} not sent to the main. Get the main’s show anyway and lose them?`)) return;
    if (Safety.busy && Safety.busy()) { alert('Stop everything first – loading a show stops what’s playing.'); return; }
    log('Edit station: getting the show from the main…');
    const r = await window.api.editReq({ t: 'getShow' });
    if (!r || r.error || !r.data) { log(`Edit station: couldn’t get the show (${r ? r.error : 'no reply'})`, 'err'); return; }
    // media paths follow the station's copy of the show (never the main's own disks)
    mapFiles(r.data, (c) => { delete c.fileAbs; });
    await loadShow(r.data, state.showPath);
    if (state.showPath) await save(false); else { markDirty(); log('Edit station: save this copy of the show (File › Save As) next to where its media should go', 'err'); }
    setBase(JSON.stringify(normalized()));
    log(`Edit station: loaded “${r.title}” from the main${state.missing.size ? ` – ${state.missing.size} media files aren’t on this computer (Copy media from main)` : ''}`);
  }
  async function copyMedia() {
    if (!state.showPath) { alert('Save the show on this computer first – media goes next to it.'); return; }
    const want = [];
    mapFiles(state.show, (c) => { if (c.file) { const rel = toRel(resolvePath(c.file), state.showPath); if (!isAbs(rel) && !rel.startsWith('..')) want.push([rel, resolvePath(c.file)]); } });
    const uniq = [...new Map(want).entries()];
    const have = await window.api.exists(uniq.map((x) => x[1]));
    const todo = uniq.filter((x, i) => !have[i]);
    if (!todo.length) { toast('All the show’s media is already here'); return; }
    let ok = 0;
    for (const [i, [rel, abs]] of todo.entries()) {
      S.busy = `Copying media ${i + 1}/${todo.length}: ${baseName(rel)}`; render();
      const r = await window.api.editGetFile(rel, abs);
      if (r && r.ok) ok++; else log(`Edit station: couldn’t copy ${rel} (${r ? r.error : 'no reply'})`, 'err');
    }
    S.busy = false; render();
    log(`Edit station: copied ${ok} of ${todo.length} media file${todo.length === 1 ? '' : 's'} from the main`);
    refreshMedia();
  }
  async function sendChanges() {
    if (role() !== 'station') return;
    if (!S.base) { alert('Get the show from the main first – the station sends what changed since then.'); return; }
    const ops = diff(JSON.parse(S.base), normalized());
    if (!ops.length) { toast('Nothing has changed since the last send'); return; }
    // media first: every file a change uses is copied into the main's show folder (Media/ if it lives elsewhere)
    const files = [];
    const fix = (holder, key) => {
      const v = holder[key]; if (!v) return;
      const abs = toAbs(v, state.showPath);
      const rel = isAbs(v) || v.startsWith('..') ? 'Media/' + baseName(abs) : v.replace(/\\/g, '/');
      holder[key] = rel; files.push([abs, rel]);
    };
    for (const o of ops) { if (o.op === 'addCue') fix(o.cue, 'file'); if (o.op === 'setCue' && o.key === 'file') { fix(o, 'to'); if (o.from) o.from = String(o.from).replace(/\\/g, '/'); } }
    const uniq = [...new Map(files.map(([a, r]) => [r, a])).entries()];
    for (const [i, [rel, abs]] of uniq.entries()) {
      S.busy = `Copying media to the main ${i + 1}/${uniq.length}: ${baseName(rel)}`; render();
      const r = await window.api.editPutFile(abs, rel);
      if (!r || r.error || !r.ok) { S.busy = false; render(); log(`Edit station: couldn’t copy ${baseName(abs)} to the main (${r ? r.error : 'no reply'}) – nothing was sent`, 'err'); return; }
    }
    S.busy = false;
    const set = { id: newId(), at: Date.now(), title: state.show.title, ops };
    const r = await window.api.editReq({ t: 'changes', set });
    if (!r || r.error) { render(); log(`Edit station: couldn’t send the changes (${r ? r.error : 'no reply'})`, 'err'); return; }
    setBase(JSON.stringify(normalized()));
    log(`Edit station: sent ${ops.length} change${ops.length === 1 ? '' : 's'} to the main${uniq.length ? ` (with ${uniq.length} media file${uniq.length === 1 ? '' : 's'})` : ''} – the operator there applies them`);
    render();
  }
  function openStation() {
    const st = S.status;
    const ops = S.base ? diff(JSON.parse(S.base), normalized()) : [];
    openModal(`<div class="espull"><h3>Edit station</h3>
      <div class="help">${st.connected ? `Connected to the main ${esc(st.mainHost)}${st.mainInfo && st.mainInfo.title ? ' – “' + esc(st.mainInfo.title) + '”' : ''}` : `Not connected to the main${st.mainHost ? ' (' + esc(st.mainHost) + ')' : ' – set its address in Settings › Main / backup'}${st.error ? ' · ' + esc(st.error) : ''}`}. This computer sends no OSC or DMX.</div>
      <div class="es-list">${ops.length ? ops.map((o) => `<div class="es-row">${esc(describe(o))}</div>`).join('') : `<div class="help">${S.base ? 'No changes since the last send.' : 'Get the show from the main to start.'}</div>`}</div>
      <div class="row-btns"><button id="esGet">Get show from main</button><button id="esMedia">Copy media from main</button><span class="sp"></span><button id="esClose">Close</button><button id="esSend" class="primary" ${ops.length && st.connected ? '' : 'disabled'}>Send ${ops.length || ''} change${ops.length === 1 ? '' : 's'} to the main</button></div></div>`, (root) => {
      $('#esClose', root).onclick = closeModal;
      $('#esGet', root).onclick = () => { closeModal(); getShow(); };
      $('#esMedia', root).onclick = () => { closeModal(); copyMedia(); };
      $('#esSend', root).onclick = () => { closeModal(); sendChanges(); };
    });
  }

  // ---------- display ----------
  function render() {
    const p = document.getElementById('pillEdit'); if (!p) return;
    const r = role();
    p.classList.toggle('hidden', r === 'off' || (r === 'main' && !pendingCount() && !S.held.length && !(S.status.stations || []).length));
    let text = '', cls = 'pill';
    if (r === 'main') {
      const n = pendingCount();
      const wifi = (S.status.stations || []).some((s) => s.wifi);
      text = n ? `Pull changes (${n})` : S.held.length ? `${S.held.length} change${S.held.length === 1 ? '' : 's'} waiting for cues` : `Edit station${(S.status.stations || []).length > 1 ? 's' : ''} linked${wifi ? ' (Wi-Fi!)' : ''}`;
      cls += n ? ' warn' : wifi ? ' warnsoft' : ' ok';
      p.title = (S.status.stations || []).map((s) => `${s.name} (${s.addr})${s.wifi ? ' – on Wi-Fi: use a wired network' : ''}`).join('\n') || 'Edit station';
    } else if (r === 'station') {
      text = S.busy || `EDIT STATION · ${S.status.connected ? 'main linked' : 'main not connected'}${S.unsent ? ` · ${S.unsent} to send` : ''}`;
      cls += S.status.connected ? (S.unsent ? ' warn' : ' ok') : ' bad';
      p.title = 'Edit station – click to get the show, copy media or send your changes';
    }
    p.textContent = text; p.className = cls + (p.classList.contains('hidden') ? ' hidden' : '');
  }
  document.addEventListener('click', (e) => { if (e.target.closest('#pillEdit')) { if (role() === 'main') openPull(); else if (role() === 'station') openStation(); } });

  async function settingsSection(box) {
    const s = state.settings;
    const info = await window.api.appInfo();
    const ips = info.ips.map((i) => i.address).join(', ') || 'no network';
    box.innerHTML = `<h4>Edit station (second computer for building cues)</h4>
      <div class="check"><input type="checkbox" id="esHost" ${s.editHostEnabled ? 'checked' : ''} ${s.editStation ? 'disabled' : ''}><label for="esHost"><b>Accept changes from an edit station</b> (on the main) – they wait until you press Pull changes</label></div>
      <div class="check"><input type="checkbox" id="esSt" ${s.editStation ? 'checked' : ''}><label for="esSt"><b>This is an edit station</b> – build cues here and send them to the main; sends no OSC or DMX</label></div>
      <div class="row2">
        <div class="field"><label>${s.editStation ? 'The main’s IP address' : 'On the main: edit station IP addresses (blank = any)'}</label><input id="esAddr" value="${esc(s.editStation ? s.editMainHost || '' : s.editAllow || '')}" placeholder="e.g. 192.168.1.30"></div>
        <div class="field"><label>Edit station port (same on both)</label><input id="esPort" type="number" value="${Number(s.editPort) || 53030}"></div>
      </div>
      <div class="help">Use a wired network – media files are copied between the computers. This computer: ${esc(ips)}.</div>`;
    const again = () => setTimeout(() => settingsSection(box), 200);
    $('#esHost', box).onchange = (e) => applySettings({ editHostEnabled: e.target.checked }).then(again);
    $('#esSt', box).onchange = (e) => applySettings({ editStation: e.target.checked, ...(e.target.checked ? { editHostEnabled: false } : {}) }).then(() => { log(e.target.checked ? 'Edit station ON – this computer sends no OSC or DMX' : 'Edit station off'); loadBase(); countSoon(); again(); });
    $('#esAddr', box).onchange = (e) => applySettings(s.editStation ? { editMainHost: e.target.value.trim() } : { editAllow: e.target.value.trim() });
    $('#esPort', box).onchange = (e) => applySettings({ editPort: Number(e.target.value) || 53030 });
  }

  window.EditStation = {
    diff, describe, check, applyOps, settingsSection, render, openPull, openStation, getShow, copyMedia, sendChanges,
    showChanged() { if (role() === 'station') countSoon(); },
    showOpened() { if (role() === 'station') { loadBase(); countSoon(); } },
    sets: () => S.sets, held: () => S.held, unsent: () => S.unsent, hasBase: () => !!S.base,
    // tests: tick or untick rows in the Pull changes dialog
    pullFinish(pickFn) { const live = liveIds(); const rows = []; S.sets.forEach((set, si) => set.ops.forEach((o, oi) => rows.push({ si, oi, o, c: check(o, live) }))); finish(rows, new Set(rows.map((r, i) => (pickFn(r) ? i : -1)).filter((i) => i >= 0))); return rows.map((r) => ({ d: describe(r.o), st: r.c.st })); }
  };
  window.api.editStatus().then((st) => { S.status = st; loadBase(); countSoon(); render(); }).catch(() => {});
})();

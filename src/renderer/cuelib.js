'use strict';
/* Cue library: linked cues.
   A library entry ({ id, num, cue }) holds the shared content of a cue: file, levels, fades, outputs,
   lighting, OSC, a group's timeline… Cues in any list can be linked instances of it (cue.link = entry id).
   Each instance keeps its own id, number, pre-wait, continue mode, notes, colour, disabled and button-only.
   Editing the content of one instance (from the inspector, timeline, programmer, media tools – anything
   that calls markDirty) is copied to the library and every other instance. Each instance is a full cue
   object, so the engine, timeline and lighting code need nothing special.
   Uses app.js globals at call time (state, allCues, findCue, select, markDirty, renderList…). */
const CueLib = (() => {
  const OWN = new Set(['id', 'number', 'preWait', 'continueMode', 'notes', 'color', 'disabled', 'manualOnly', 'atAudioEnd', 'endOffset', 'link']);
  const CHILD_OWN = new Set(['id', 'number', 'link']);
  const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  let toastAt = {}, renderTimer = null;

  const lib = () => { const s = state.show; if (!Array.isArray(s.library)) s.library = []; return s.library; };
  const entry = (id) => lib().find((e) => e.id === id) || null;
  const tag = (e) => 'L' + e.num;

  // the shared part of a cue (what every linked instance has in common)
  function sharedOf(c) {
    const out = {};
    for (const [k, v] of Object.entries(c)) {
      if (OWN.has(k) || k.startsWith('_')) continue;
      if (k === 'children' && Array.isArray(v)) {
        out.children = v.map((ch) => { const o = {}; for (const [ck, cv] of Object.entries(ch)) if (!CHILD_OWN.has(ck) && !ck.startsWith('_')) o[ck] = clone(cv); return o; });
      } else out[k] = clone(v);
    }
    return out;
  }
  // write shared content into an instance in place (running cues keep their object)
  function applyTo(c, shared) {
    for (const k of Object.keys(c)) if (!OWN.has(k) && !k.startsWith('_') && !(k in shared)) delete c[k];
    for (const [k, v] of Object.entries(shared)) {
      if (k !== 'children') { c[k] = clone(v); continue; }
      const old = Array.isArray(c.children) ? c.children : [];
      c.children = v.map((sc, i) => {
        const ch = old[i] || { id: newId(), number: '' };
        for (const ck of Object.keys(ch)) if (!CHILD_OWN.has(ck) && !ck.startsWith('_') && !(ck in sc)) delete ch[ck];
        Object.assign(ch, clone(sc));
        delete ch.link;
        return ch;
      });
    }
  }
  // key order can differ between copies, so compare with sorted keys
  const sig = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((r, x) => { r[x] = v[x]; return r; }, {}) : v));

  function uses(id) { const out = []; for (const L of state.show.lists) walk(L.cues, (c) => { if (c.link === id) out.push({ cue: c, list: L }); }); return out; }
  function usesText(id) {
    const by = new Map();
    for (const u of uses(id)) { if (!by.has(u.list)) by.set(u.list, []); by.get(u.list).push(u.cue.number || '(no number)'); }
    if (!by.size) return 'not in any cue list';
    const many = state.show.lists.length > 1;
    return [...by].map(([L, nums]) => (many ? L.name + ' ' : '') + nums.join(', ')).join(' · ');
  }
  function inLinkedGroup(id) { const f = findCue(id); return !!(f && f.parent && f.parent.link); }

  // ---- keep instances in step ----
  // Called from markDirty. Finds the instance whose content no longer matches the library, copies it to
  // the library and the other instances. Returns the number of other cues changed.
  function sync() {
    const L = state.show && state.show.library;
    if (!Array.isArray(L) || !L.length) return 0;
    const all = new Map();
    for (const Ls of state.show.lists) walk(Ls.cues, (c, parent) => { if (c.link && !(parent && parent.link)) { if (!all.has(c.link)) all.set(c.link, []); all.get(c.link).push(c); } });
    let total = 0;
    const sel = state.selectedId;
    for (const e of L) {
      const inst = all.get(e.id);
      if (!inst || !inst.length) continue;
      const master = sig(e.cue);
      const changed = inst.filter((c) => sig(sharedOf(c)) !== master);
      if (!changed.length) continue;
      const editing = window.LightUI && LightUI.editCue;
      const src = changed.find((c) => c.id === sel || (c.children || []).some((k) => k.id === sel)) || changed.find((c) => c === editing) || changed[0];
      e.cue = sharedOf(src);
      const ns = sig(e.cue);
      let n = 0;
      for (const c of inst) if (c !== src && sig(sharedOf(c)) !== ns) { applyTo(c, e.cue); n++; }
      if (n) {
        total += n;
        const now = Date.now();
        if (!toastAt[e.id] || now - toastAt[e.id] > 4000) toast(`🔗 ${tag(e)}: changed ${n === 1 ? 'the other use' : `all ${n + 1} uses`} too`);
        toastAt[e.id] = now;
      }
    }
    if (total) { clearTimeout(renderTimer); renderTimer = setTimeout(() => renderList(), 120); }
    return total;
  }

  // On load: the cues in the lists are the truth (their media paths were just resolved).
  // Make sure every link has a library entry and every instance matches.
  function repair(show) {
    if (!Array.isArray(show.library)) show.library = [];
    const byId = new Map(show.library.map((e) => [e.id, e]));
    let max = show.library.reduce((m, e) => Math.max(m, Number(e.num) || 0), 0);
    const seen = new Set();
    for (const Ls of show.lists) walk(Ls.cues, (c, parent) => {
      if (!c.link) return;
      if (parent && parent.link) { delete c.link; return; }
      let e = byId.get(c.link);
      if (!e) { e = { id: c.link, num: ++max, cue: sharedOf(c) }; show.library.push(e); byId.set(e.id, e); }
      if (!seen.has(e.id)) { seen.add(e.id); e.cue = sharedOf(c); }
      else if (sig(sharedOf(c)) !== sig(e.cue)) applyTo(c, e.cue);
    });
    for (const e of show.library) if (!(Number(e.num) > 0)) e.num = ++max;
  }

  function nextNum() { return lib().reduce((m, e) => Math.max(m, Number(e.num) || 0), 0) + 1; }
  function canLink(c, id) { return c && c.type && !c.link && !inLinkedGroup(id); }

  // make a normal cue the first use of a new library entry
  function makeLinked(c) {
    if (!c || c.link) return c && entry(c.link);
    const e = { id: 'lib' + newId(), num: nextNum(), cue: sharedOf(c) };
    lib().push(e);
    c.link = e.id;
    walk(c.children || [], (k) => { delete k.link; });
    markDirty(); renderList(); renderInspector();
    log(`Added ${c.number || ''} “${c.name}” to the cue library as ${tag(e)}`);
    return e;
  }
  // a new instance of an entry (not yet placed)
  function instance(e) {
    const c = { id: newId(), number: '', preWait: 0, continueMode: 'none', notes: '', color: '', disabled: false };
    applyTo(c, e.cue);
    c.link = e.id;
    return c;
  }
  function addInstance(e) {
    if (state.mode === 'show') return;
    let sel = selected();
    const c = instance(e);
    if (sel && sel.parent && c.type === 'group') { state.selectedId = sel.parent.id; sel = selected(); }
    if (sel && sel.parent && (c.type !== 'audio' && c.type !== 'video')) c.preWait = Number(sel.cue.preWait) || 0;
    insertCue(c);
    refreshMedia();
    log(`Added ${tag(e)} “${c.name}”`);
    return c;
  }
  function duplicateLinked() {
    const sel = selected();
    if (!sel || state.mode === 'show' || !(sel.cue.link || canLink(sel.cue, sel.cue.id))) return;
    const e = sel.cue.link ? entry(sel.cue.link) : makeLinked(sel.cue);
    if (!e) return;
    const c = instance(e);
    if (sel.parent) { c.preWait = sel.cue.preWait; if (sel.cue.atAudioEnd) { c.atAudioEnd = true; c.endOffset = sel.cue.endOffset; } }
    sel.list.splice(sel.index + 1, 0, c);
    markDirty(); select(c.id);
  }
  function unlink(c) {
    if (!c || !c.link) return;
    const e = entry(c.link);
    delete c.link;
    markDirty(); renderList(); renderInspector();
    log(`Unlinked ${c.number || ''} “${c.name}”${e ? ' from ' + tag(e) : ''} – it’s now its own cue`);
  }
  function nextUse(c) {
    const u = uses(c.link);
    if (u.length < 2) return;
    const i = u.findIndex((x) => x.cue === c);
    select(u[(i + 1) % u.length].cue.id, { movePlayhead: false });
  }
  function removeEntry(e) {
    const u = uses(e.id);
    if (u.length && !confirm(`Remove ${tag(e)} “${e.cue.name}” from the library?\n\nIts ${u.length} cue${u.length === 1 ? '' : 's'} in the lists stay, as separate unlinked cues.`)) return;
    for (const x of u) delete x.cue.link;
    lib().splice(lib().indexOf(e), 1);
    markDirty(); renderAll();
  }

  // ---- clipboard helpers (app.js copy / paste) ----
  // the library entry travels with a copied linked cue, so “Paste as linked” works in another show too
  function clipEntry(c) { const e = c && c.link && entry(c.link); return e ? clone(e) : null; }
  function adoptEntry(e) {
    if (!e) return null;
    let mine = entry(e.id);
    if (!mine) { mine = { id: e.id, num: lib().some((x) => Number(x.num) === Number(e.num)) ? nextNum() : e.num, cue: clone(e.cue) }; lib().push(mine); }
    return mine;
  }

  // ---- inspector banner ----
  function banner(ins, c) {
    const e = c.link && entry(c.link);
    if (!e) return;
    const n = uses(e.id).length;
    const b = document.createElement('div');
    b.className = 'linkbanner';
    b.innerHTML = `<div><b>🔗 Linked cue ${tag(e)}</b> · used ${n === 1 ? 'once' : n + ' times'}: ${escH(usesText(e.id))}</div>
      <div class="help">Changes to this cue’s content change every use. Number, pre-wait, after-this-cue, notes, colour and disabled are this cue’s own.</div>
      <div class="btnrow"><button data-a="next" ${n < 2 ? 'disabled' : ''}>Go to next use</button><button data-a="lib">Cue library…</button><button data-a="unlink">Unlink this cue</button></div>`;
    b.querySelector('[data-a=next]').onclick = () => nextUse(c);
    b.querySelector('[data-a=lib]').onclick = () => open(e.id);
    b.querySelector('[data-a=unlink]').onclick = () => unlink(c);
    if (state.mode === 'show') b.querySelector('[data-a=unlink]').disabled = true;
    ins.appendChild(b);
  }
  function badge(c) {
    const e = c.link && entry(c.link);
    return e ? `<span class="link-badge" title="Linked cue ${tag(e)} – used ${uses(e.id).length} times. Editing it changes every use.">🔗 ${tag(e)}</span>` : '';
  }

  // ---- library window ----
  function open(focusId) {
    const edit = state.mode === 'edit';
    const sel = selected();
    const canAddSel = edit && sel && canLink(sel.cue, sel.cue.id);
    const rows = [...lib()].sort((a, b) => a.num - b.num).map((e) => {
      const n = uses(e.id).length;
      return `<tr data-id="${escH(e.id)}" class="${e.id === focusId ? 'focus' : ''}">
        <td class="tnum">${tag(e)}</td>
        <td><span class="ttype t-${escH(e.cue.type)}">${escH(TYPE_LABEL[e.cue.type] || e.cue.type)}</span></td>
        <td>${escH(e.cue.name || '')}</td>
        <td class="dim">${n ? escH(usesText(e.id)) : '<i>not used</i>'}</td>
        <td class="libacts">
          ${edit ? '<button data-a="add">Add after selected</button>' : ''}
          <button data-a="sel" ${n ? '' : 'disabled'}>${n > 1 ? 'Select next use' : 'Select'}</button>
          ${edit ? '<button data-a="del" class="danger-text" title="Remove from the library (its cues stay, unlinked)">✕</button>' : ''}
        </td></tr>`;
    }).join('');
    openModal(`<h2>Cue library</h2>
      <div class="help">Linked cues share their content – media, levels, fades, outputs, lighting, a group’s timeline. Edit any use and every use changes. Each use keeps its own number, pre-wait, after-this-cue, notes and colour. Right-click a cue for <b>Add to cue library</b>, <b>Duplicate as linked</b> and <b>Paste as linked</b>.</div>
      ${rows ? `<table class="libtable"><thead><tr><th>ID</th><th>Type</th><th>Name</th><th>Used at</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="help" style="padding:18px 0">The library is empty.</div>'}
      <div class="modal-actions">
        ${edit ? `<button id="libAddSel" ${canAddSel ? '' : 'disabled'} title="${canAddSel ? '' : 'Select a cue that isn’t linked yet'}">Add selected cue to the library</button>` : ''}
        <span style="flex:1"></span><button class="primary" id="libClose">Close</button></div>`, (root) => {
      root.querySelector('#libClose').onclick = closeModal;
      const addSel = root.querySelector('#libAddSel');
      if (addSel) addSel.onclick = () => { const s = selected(); if (s && canLink(s.cue, s.cue.id)) { const e = makeLinked(s.cue); open(e && e.id); } };
      for (const tr of root.querySelectorAll('tr[data-id]')) {
        const e = entry(tr.dataset.id);
        tr.querySelectorAll('button[data-a]').forEach((b) => (b.onclick = () => {
          if (b.dataset.a === 'add') { closeModal(); addInstance(e); }
          if (b.dataset.a === 'sel') {
            const u = uses(e.id); const cur = selected();
            const i = cur ? u.findIndex((x) => x.cue.id === cur.cue.id) : -1;
            closeModal(); select(u[(i + 1) % u.length].cue.id, { movePlayhead: false });
          }
          if (b.dataset.a === 'del') { removeEntry(e); open(); }
        }));
        tr.ondblclick = (ev) => { if (!ev.target.closest('button') && uses(e.id).length) { closeModal(); select(uses(e.id)[0].cue.id, { movePlayhead: false }); } };
      }
      const f = root.querySelector('tr.focus'); if (f) f.scrollIntoView({ block: 'nearest' });
    });
  }

  // ---- right-click items for a cue ----
  function menuItems(c, id) {
    const edit = state.mode === 'edit';
    const e = c.link && entry(c.link);
    const items = [];
    if (e) {
      const n = uses(e.id).length;
      items.push({ label: `Linked cue ${tag(e)} (${n === 1 ? 'used once' : 'used ' + n + ' times'})`, submenu: [
        { label: 'Go to next use', disabled: n < 2, action: () => nextUse(c) },
        { label: 'Show in cue library…', action: () => open(e.id) },
        edit && '-',
        edit && { label: 'Unlink this cue', action: () => unlink(c) }
      ].filter(Boolean) });
    } else if (edit) items.push({ label: 'Add to cue library (make linked)', disabled: !canLink(c, id), action: () => makeLinked(c) });
    if (edit) items.push({ label: 'Duplicate as linked', shortcut: (navigator.platform.startsWith('Mac') ? '⌘⇧' : 'Ctrl+Shift+') + 'D', disabled: !(c.link || canLink(c, id)), action: () => { select(c.id, { movePlayhead: false }); duplicateLinked(); } });
    return items;
  }

  return { sync, repair, sharedOf, applyTo, entry, tag, uses, usesText, makeLinked, instance, addInstance, duplicateLinked, unlink, nextUse, removeEntry, clipEntry, adoptEntry, banner, badge, open, menuItems, canLink };
})();
window.CueLib = CueLib;

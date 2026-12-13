'use strict';
/* Claude connection, window side. The main process runs a local MCP server (src/mcpserver.js) and
   hands each tool call here. Reads answer straight away. Edits are proposals: they only run in edit
   mode with "Allow Claude to edit" switched on (off every time ShowCue starts or opens a show), and
   the operator presses Commit or Reject first. A committed change is one Undo step, logged as "Claude: …". */
(function () {
  const F = window.Fixtures;
  const ASK_SECONDS = 120;
  const C = { allowEdits: false, status: { ok: false, connected: false, error: 'disabled' }, queue: [], asking: null };

  // ---------- helpers ----------
  const fail = (text) => { const e = new Error(text); e.user = true; throw e; };
  const txt = (o) => JSON.stringify(o, null, 1);
  const num = (c) => String(c.number ?? '').trim();
  const title = (c) => `${num(c) ? 'cue ' + num(c) + ' ' : ''}“${c.name || TYPE_LABEL[c.type] || 'cue'}”`;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const pct = (v) => Math.round(v * 100);

  function listFor(key) {
    if (key === undefined || key === null || key === '') return null;
    const L = findList(key);
    if (!L) fail(`No cue list called “${key}”. Lists: ${state.show.lists.map((l, i) => `${i + 1} ${l.name}`).join(', ')}`);
    return L;
  }
  // a cue by number or id, in one list or all of them
  function cueRef(ref, listKey, opts = {}) {
    if (ref === undefined || ref === null || String(ref).trim() === '') fail('Say which cue (its number or id)');
    const L = listFor(listKey);
    const k = String(ref).trim();
    const hits = [];
    for (const l of L ? [L] : state.show.lists) walk(l.cues, (c) => { if (c.id === k || (num(c) && num(c).toLowerCase() === k.toLowerCase())) hits.push(c); });
    if (!hits.length) fail(`No cue ${k}${L ? ' in ' + L.name : ''}`);
    const byId = hits.find((c) => c.id === k);
    if (!byId && hits.length > 1) fail(`More than one cue is numbered ${k}${L ? '' : ' (in ' + [...new Set(hits.map((c) => listOfCue(c).name))].join(', ') + ')'} – give its id${L ? '' : ' or the list'}`);
    const r = findCue((byId || hits[0]).id);
    if (opts.notLive && isLive(r.cue)) fail(`${title(r.cue)} is running – try again when it has finished`);
    if (opts.type && r.cue.type !== opts.type) fail(`${title(r.cue)} is a ${r.cue.type} cue, not a ${opts.type} cue`);
    return r;
  }

  function isLive(c) { return engine.instances.some((i) => { if (!i.live) return false; for (let x = i; x; x = x.parent) if (x.cue.id === c.id) return true; return false; }); }
  // the fields a cue of this type can have, with the kind of value each takes
  const LOCKED = new Set(['id', 'type', 'children']);
  function fieldsFor(type, cue) {
    const base = makeCue(type);
    const out = {};
    for (const [k, v] of Object.entries({ ...base, ...(cue || {}) })) if (!LOCKED.has(k)) out[k] = v;
    return out;
  }
  function coerce(key, val, like) {
    if (key === 'continueMode') {
      const v = String(val).toLowerCase().replace(/[\s_]+/g, '-');
      const m = { none: 'none', 'do-not-continue': 'none', 'auto-continue': 'auto-continue', continue: 'auto-continue', 'auto-follow': 'auto-follow', follow: 'auto-follow' }[v];
      if (!m) fail(`continueMode must be "none", "auto-continue" or "auto-follow"`);
      return m;
    }
    if (typeof like === 'number') { const n = Number(val); if (!Number.isFinite(n)) fail(`${key} must be a number`); return n; }
    if (typeof like === 'boolean') { if (typeof val === 'boolean') return val; if (val === 'true' || val === 1) return true; if (val === 'false' || val === 0) return false; fail(`${key} must be true or false`); }
    if (Array.isArray(like)) { if (!Array.isArray(val)) fail(`${key} must be a list`); return clone(val); }
    if (like && typeof like === 'object') { if (!val || typeof val !== 'object') fail(`${key} must be an object`); return clone(val); }
    if (val !== null && typeof val === 'object') fail(`${key} must be text`);
    return val === null || val === undefined ? '' : String(val);
  }
  function cleanFields(type, cue, given) {
    const allowed = fieldsFor(type, cue);
    const out = {};
    for (const [k, v] of Object.entries(given || {})) {
      if (LOCKED.has(k)) fail(`${k} can’t be changed${k === 'children' ? ' – use move_cue' : ''}`);
      if (type === 'light' && k === 'fade') { out.__fade = coerce('fade', v, 0); continue; }
      if (!(k in allowed)) fail(`A ${type} cue has no field “${k}”. Fields: ${Object.keys(allowed).join(', ')}`);
      out[k] = coerce(k, v, allowed[k]);
    }
    return out;
  }
  const show = (v) => (v === undefined || v === null || v === '' ? '(none)' : typeof v === 'string' ? `“${v.length > 40 ? v.slice(0, 40) + '…' : v}”` : Array.isArray(v) || (v && typeof v === 'object') ? JSON.stringify(v).slice(0, 60) : String(v));

  // ---------- looks ----------
  function lookLines(lines) {
    if (!Array.isArray(lines) || !lines.length) fail('look needs at least one line ({fixtures or group, intensity, colour, palettes, attributes})');
    const L = lighting.L;
    const light = { groups: {}, fixtures: {}, fx: [] };
    const words = [];
    const warn = [];
    for (const [i, ln] of lines.entries()) {
      if (!ln || typeof ln !== 'object') fail(`look line ${i + 1} isn’t an object`);
      let fids, group = null, who;
      if (ln.group !== undefined && ln.group !== '') {
        group = findLightThing(L.groups, ln.group, 'index');
        if (!group) fail(`No lighting group “${ln.group}”. Groups: ${L.groups.map((g) => g.name).join(', ') || 'none'}`);
        fids = group.fixtures.slice(); who = `group ${group.name}`;
      } else if (ln.fixtures !== undefined && String(ln.fixtures).trim() !== '') {
        fids = fixturesByNumbers(ln.fixtures);
        if (!fids.length) fail(`No fixtures numbered ${ln.fixtures}`);
        who = `fixture${fids.length === 1 ? '' : 's'} ${ln.fixtures}`;
      } else fail(`look line ${i + 1} needs fixtures or group`);
      const spec = {}, said = [];
      if (ln.intensity !== undefined) { const v = Number(ln.intensity); if (!Number.isFinite(v)) fail('intensity is 0–100'); spec.dimmer = Math.max(0, Math.min(100, v)) / 100; said.push(`${pct(spec.dimmer)}%`); }
      for (const pk of [].concat(ln.palettes || [])) {
        const pal = findLightThing(L.palettes, pk, 'number');
        if (!pal) fail(`No palette “${pk}”. Palettes: ${L.palettes.map((p) => p.name).join(', ') || 'none'}`);
        const feat = LightingEngine.KIND_FEATURE[pal.kind];
        if (feat) for (const a of F.FEATURES[feat]) delete spec[a];
        spec['@' + pal.kind] = { p: pal.id };
        said.push(`${pal.kind} palette ${pal.name}`);
      }
      for (const [a, v] of Object.entries(ln.attributes || {})) {
        if (!F.ALL_ATTRS.includes(a)) fail(`No attribute “${a}”. Attributes: ${F.ALL_ATTRS.join(', ')}`);
        const n = Number(v); if (!Number.isFinite(n)) fail(`${a} is 0–1`);
        spec[a] = Math.max(0, Math.min(1, n));
        delete spec['@' + (F.ATTR_FEATURE[a] || '')];
        said.push(`${a} ${n}`);
      }
      // colour is mixed per fixture type, so it is stored on each fixture
      const per = {};
      if (ln.colour !== undefined && ln.colour !== '') {
        const hex = String(ln.colour).startsWith('#') ? String(ln.colour) : '#' + ln.colour;
        const rgb = F.hexToRgb(hex); if (!rgb) fail(`colour “${ln.colour}” isn’t #rrggbb`);
        let none = 0;
        for (const fid of fids) {
          const inf = lighting.info.get(fid); const v = inf ? F.colourToAttrs(inf, rgb) : null;
          if (v && Object.keys(v).length) per[fid] = v; else none++;
        }
        if (none) warn.push(`${none} of ${who} can’t mix colour`);
        said.push(hex);
      }
      if (!said.length) fail(`look line ${i + 1} sets nothing (give intensity, colour, palettes or attributes)`);
      if (group && Object.keys(spec).length) light.groups[group.id] = { ...(light.groups[group.id] || {}), ...spec };
      for (const fid of fids) {
        const s = { ...(group ? {} : spec), ...(per[fid] || {}) };
        if (per[fid]) delete s['@colour'];
        if (Object.keys(s).length) light.fixtures[fid] = { ...(light.fixtures[fid] || {}), ...s };
      }
      words.push(`${who} ${said.join(', ')}`);
    }
    return { light, text: words.join('; '), warn };
  }
  // a light cue as people read it
  function readableLook(lt) {
    const L = lighting.L;
    const fixNo = (id) => { const f = L.fixtures.find((x) => x.id === id); return f ? f.fid : id; };
    const spec = (s) => {
      const o = {};
      for (const [k, v] of Object.entries(s || {})) {
        if (k[0] === '@' && v && v.p) { const p = lighting.palette(v.p); o[k.slice(1) + ' palette'] = p ? p.name : v.p; }
        else if (k === 'dimmer' && typeof v === 'number') o.intensity = pct(v) + '%';
        else o[k] = v;
      }
      return o;
    };
    return {
      fade: lt.fade,
      groups: Object.entries(lt.groups || {}).map(([g, s]) => ({ group: (lighting.group(g) || {}).name || g, ...spec(s) })),
      fixtures: Object.entries(lt.fixtures || {}).map(([f, s]) => ({ fixture: fixNo(f), ...spec(s) })),
      fx: (lt.fx || []).map((x) => (lighting.fxDef(x) || {}).name || x.fx)
    };
  }

  // ---------- reads ----------
  function rowOf(c, depth) {
    const r = { id: c.id, number: num(c), name: c.name || '', type: c.type, depth };
    const t = targetText(c); if (t) r.target = t;
    if (c.preWait) r.preWait = c.preWait;
    if (c.continueMode && c.continueMode !== 'none') r.continue = c.continueMode;
    const d = cueDuration(c); if (Number.isFinite(d) && d > 0) r.duration = Math.round(d * 10) / 10;
    if (c.disabled) r.disabled = true;
    if (c.notes) r.notes = c.notes.slice(0, 120);
    return r;
  }
  const READ = {
    get_show() {
      const L = lighting.L;
      return {
        title: state.show.title, file: state.showPath || null, unsavedChanges: !!state.dirty, mode: state.mode,
        claudeEditsAllowed: canEdit() === true, editsBlockedBecause: canEdit() === true ? undefined : canEdit(),
        activeList: activeList().name,
        lists: state.show.lists.map((l, i) => { let n = 0; walk(l.cues, () => n++); return { number: i + 1, id: l.id, name: l.name, cues: n }; }),
        lighting: { fixtures: L.fixtures.length, groups: L.groups.length, palettes: L.palettes.length },
        settings: { goGuard: state.show.settings.goGuard, panicFade: state.show.settings.panicFade, oscDestinations: (state.show.settings.oscDestinations || []).map((d) => ({ id: d.id, name: d.name, host: d.host, port: d.port })) },
        cueTypes: Object.keys(TYPE_LABEL)
      };
    },
    list_cues(a) {
      const L = listFor(a.list) || activeList();
      const rows = [];
      const go = (cues, depth) => cues.forEach((c) => { rows.push(rowOf(c, depth)); if (c.type === 'group') go(c.children || [], depth + 1); });
      go(L.cues, 0);
      const sb = L === activeList() ? L.cues[state.playhead] : L.cues[playheadOf(L)];
      return { list: L.name, standby: sb ? num(sb) || sb.id : null, cues: rows };
    },
    get_cue(a) {
      const r = cueRef(a.cue, a.list);
      const out = { list: r.owner.name, inGroup: r.parent ? (num(r.parent) || r.parent.id) : null, cue: clone(r.cue) };
      if (r.cue.type === 'light') out.look = readableLook(r.cue.light || {});
      return out;
    },
    get_state() {
      const L = activeList(); const sb = L.cues[state.playhead];
      const running = engine.instances.filter((i) => i.live).map((i) => ({
        number: num(i.cue), name: i.cue.name, type: i.cue.type, inGroup: i.parent ? num(i.parent.cue) : undefined, state: i.state,
        position: Math.round((i.state === 'prewait' ? i.clock.now() : i.position()) * 10) / 10,
        remaining: Number.isFinite(i.duration) && i.state !== 'prewait' ? Math.round(Math.max(0, i.duration - i.position()) * 10) / 10 : undefined
      }));
      const lf = state.lastFired;
      return {
        mode: state.mode, list: L.name, standby: sb ? { number: num(sb), name: sb.name, type: sb.type } : null,
        selected: state.selectedId && findCue(state.selectedId) ? num(findCue(state.selectedId).cue) || state.selectedId : null,
        running, paused: !!engine.paused,
        lastFired: lf ? { number: lf.number, name: lf.name, secondsAgo: Math.round((Date.now() - lf.at) / 1000) } : null,
        lightsLive: lighting.liveLook ? lighting.liveLook.label : null,
        programmerFixtures: lighting.prog.size, parkedFixtures: lighting.park.size,
        unsavedChanges: !!state.dirty, claudeEditsAllowed: canEdit() === true
      };
    },
    get_lighting() {
      const L = lighting.L;
      return {
        fixtures: L.fixtures.map((f) => { const inf = lighting.info.get(f.id); const p = L.profiles[f.profile] || (F.GENERIC.find((g) => g.key === f.profile) || {});
          return { number: f.fid, name: f.name, type: p.name || f.profile, mode: f.mode, universe: f.universe, address: f.address, off: !!f.disabled || undefined, attributes: inf ? F.attrsOf(inf) : [] }; }),
        groups: L.groups.map((g, i) => ({ number: i + 1, name: g.name, fixtures: g.fixtures.map((id) => (L.fixtures.find((f) => f.id === id) || {}).fid).filter((x) => x !== undefined) })),
        palettes: L.palettes.map((p) => ({ number: p.number, name: p.name, kind: p.kind, colour: p.hex || undefined })),
        fx: L.fx.map((x) => ({ name: x.name, kind: x.kind }))
      };
    },
    async find_media(a) {
      const folder = a.folder || (state.showPath ? dirOf(state.showPath) : '');
      if (!folder) fail('The show isn’t saved yet, so it has no folder – give `folder`');
      const files = await window.api.scanMedia(folder);
      const q = tokens(a.query || '');
      const hits = files.filter((f) => { const n = baseName(f).toLowerCase(); return q.every((t) => n.includes(t)); });
      const used = new Set(allCues().filter((c) => c.file).map((c) => resolvePath(c.file)));
      return { folder, found: hits.length, files: hits.slice(0, 200).map((f) => ({ path: f, usedInShow: used.has(f) || undefined })) };
    },
    get_log(a) { return logText().split('\n').reverse().slice(0, Math.max(1, Math.min(300, Number(a.lines) || 40))); }
  };

  // ---------- edits ----------
  // Each op checks its arguments and changes state.show. plan() runs them on a copy of the show
  // to describe and validate; commit runs them for real.
  const OPS = {
    add_cue(a, ctx) {
      const type = String(a.type || '').toLowerCase();
      if (!TYPE_LABEL[type]) fail(`type must be one of ${Object.keys(TYPE_LABEL).join(', ')}`);
      const L = listFor(a.list) || activeList();
      const f = cleanFields(type, null, a.fields);
      const fade = f.__fade; delete f.__fade;
      const extra = { ...f };
      if (a.number !== undefined) extra.number = String(a.number);
      if (a.name !== undefined) extra.name = String(a.name);
      if (extra.file) extra.file = toAbs(extra.file, state.showPath);
      const cue = makeCue(type, extra);
      let look = null;
      if (a.look !== undefined) {
        if (type !== 'light') fail('look is for light cues');
        look = lookLines(a.look); cue.light = { ...LightingEngine.emptyLight(), ...look.light };
      }
      if (type === 'light' && (a.fade !== undefined || fade !== undefined)) cue.light.fade = coerce('fade', a.fade ?? fade, 0);
      let arr = L.cues, at = arr.length, where = `at the end of ${L.name}`;
      if (a.into_group) {
        const g = cueRef(a.into_group, a.list, { type: 'group' }).cue;
        g.children = g.children || []; arr = g.children; at = arr.length; where = `inside group ${title(g)}`;
      } else if (a.after !== undefined && a.after !== '') {
        if (String(a.after).toLowerCase() === 'top') { at = 0; where = `at the top of ${L.name}`; }
        else { const r = cueRef(a.after, a.list || L.id); arr = r.list; at = r.index + 1; where = `after ${title(r.cue)}`; }
      }
      if (cue.number && ctx.numbers(L).has(cue.number.toLowerCase())) ctx.warn.push(`another cue in ${L.name} is already numbered ${cue.number}`);
      arr.splice(at, 0, cue);
      if (cue.file) ctx.files.push(cue.file);
      ctx.added.push(cue);
      const bits = [];
      if (cue.file) bits.push(baseName(cue.file));
      if (cue.target) bits.push('target ' + cue.target);
      if (look) { bits.push(look.text); ctx.warn.push(...look.warn); }
      if (type === 'light') bits.push(`fade ${cue.light.fade} s`);
      return `Add ${type} ${title(cue)} ${where}${bits.length ? ' – ' + bits.join(', ') : ''}`;
    },
    update_cue(a, ctx) {
      const r = cueRef(a.cue, a.list, { notLive: true });
      const c = r.cue;
      if (!a.changes || typeof a.changes !== 'object' || !Object.keys(a.changes).length) fail('changes is empty');
      const f = cleanFields(c.type, c, a.changes);
      const said = [];
      if (f.__fade !== undefined) { c.light = c.light || LightingEngine.emptyLight(); said.push(`fade ${c.light.fade} → ${f.__fade} s`); c.light.fade = f.__fade; delete f.__fade; }
      const name = title(c);
      for (const [k, v] of Object.entries(f)) {
        if (JSON.stringify(c[k]) === JSON.stringify(v)) continue;
        said.push(`${k} ${show(c[k])} → ${show(v)}`);
        c[k] = k === 'file' && v ? toAbs(v, state.showPath) : v;
        if (k === 'file' && v) ctx.files.push(v);
      }
      if (!said.length) fail(`Nothing would change on ${name}`);
      return `Change ${name}: ${said.join(', ')}`;
    },
    move_cue(a) {
      const r = cueRef(a.cue, a.list, { notLive: true });
      const c = r.cue;
      const name = title(c);
      const inside = (g) => { let hit = false; walk([c], (x) => { if (x === g) hit = true; }); return hit; };
      let dest, at, where;
      if (a.into_group) {
        const g = cueRef(a.into_group, a.to_list || a.list, { type: 'group' }).cue;
        if (inside(g)) fail('A group can’t go inside itself');
        dest = g.children = g.children || []; at = dest.length; where = `into group ${title(g)}`;
      } else if (a.after !== undefined && String(a.after).toLowerCase() !== 'top') {
        const t = cueRef(a.after, a.to_list || a.list);
        if (t.cue === c) fail('A cue can’t go after itself');
        if (inside(t.cue)) fail('A group can’t go inside itself');
        dest = t.list; at = t.index + 1; where = `after ${title(t.cue)}`;
      } else {
        const L = listFor(a.to_list) || r.owner;
        dest = L.cues; at = a.after !== undefined ? 0 : dest.length;
        if (a.after === undefined && !a.to_list) fail('Say where: after (a cue or "top"), into_group or to_list');
        where = at === 0 ? `to the top of ${L.name}` : `to the end of ${L.name}`;
      }
      r.list.splice(r.index, 1);
      if (dest === r.list && at > r.index) at--;
      dest.splice(at, 0, c);
      return `Move ${name} ${where}`;
    },
    delete_cue(a) {
      const r = cueRef(a.cue, a.list, { notLive: true });
      let n = -1; walk([r.cue], () => n++);
      r.list.splice(r.index, 1);
      return `Delete ${title(r.cue)}${n > 0 ? ` and the ${n} cue${n === 1 ? '' : 's'} inside it` : ''}`;
    },
    set_cue_enabled(a) {
      const r = cueRef(a.cue, a.list);
      const on = coerce('enabled', a.enabled, true);
      if (!r.cue.disabled === on) fail(`${title(r.cue)} is already ${on ? 'on' : 'off'}`);
      r.cue.disabled = !on;
      return `Turn ${title(r.cue)} ${on ? 'on' : 'off (GO skips it)'}`;
    },
    set_light_look(a, ctx) {
      const r = cueRef(a.cue, a.list, { type: 'light', notLive: true });
      const look = lookLines(a.look);
      const lt = r.cue.light = r.cue.light || LightingEngine.emptyLight();
      const replace = a.replace !== false;
      if (replace) { lt.groups = look.light.groups; lt.fixtures = look.light.fixtures; }
      else lighting.mergeLight(lt, { groups: look.light.groups, fixtures: look.light.fixtures, fx: [] });
      if (a.fade !== undefined) lt.fade = coerce('fade', a.fade, 0);
      ctx.warn.push(...look.warn);
      return `${replace ? 'Set' : 'Add to'} the look of ${title(r.cue)}: ${look.text}${a.fade !== undefined ? ` (fade ${lt.fade} s)` : ''}`;
    }
  };

  function canEdit() {
    if (!C.allowEdits) return 'Claude edits are switched off in ShowCue (the operator can turn on “Allow Claude to edit”)';
    if (state.mode !== 'edit') return 'ShowCue is in show mode – Claude can only change the show in edit mode';
    return true;
  }
  function opsOf(tool, args) {
    if (tool !== 'batch_edit') return [{ tool, args }];
    const list = args.operations;
    if (!Array.isArray(list) || !list.length) fail('operations is empty');
    if (list.length > 200) fail('At most 200 operations in one batch');
    return list.map((o, i) => {
      if (!o || !OPS[o.tool]) fail(`operation ${i + 1}: tool must be one of ${Object.keys(OPS).join(', ')}`);
      return { tool: o.tool, args: o.args || {} };
    });
  }
  // run the ops against state.show; returns what each did
  function run(ops) {
    const ctx = { warn: [], files: [], added: [], numbers: (L) => { const s = new Set(); walk(L.cues, (c) => { if (num(c)) s.add(num(c).toLowerCase()); }); return s; } };
    const lines = ops.map((o, i) => {
      try { return OPS[o.tool](o.args, ctx); }
      catch (e) { if (e.user && ops.length > 1) fail(`operation ${i + 1} (${o.tool}): ${e.message}`); throw e; }
    });
    return { lines, ctx };
  }
  // dry run on a copy, so nothing changes until Commit
  function plan(ops) {
    const real = state.show, sel = state.selectedId;
    state.show = ensureLists(clone(real));
    try { return run(ops); }
    finally { state.show = real; state.selectedId = sel; }
  }

  async function edit(tool, args, client) {
    const why = canEdit(); if (why !== true) fail(why);
    const ops = opsOf(tool, args);
    const p = plan(ops);
    if (p.ctx.files.length) {
      const files = p.ctx.files.map((f) => toAbs(f, state.showPath));
      const ok = await window.api.exists(files);
      const missing = files.filter((f, i) => !ok[i]);
      if (missing.length) fail(`File not found: ${missing.join(', ')}`);
    }
    const summary = tool === 'batch_edit' && args.summary ? String(args.summary) : null;
    const ok = await ask({ client, summary, lines: p.lines, warn: p.ctx.warn });
    if (ok !== true) return { text: ok === 'timeout' ? `Nothing changed: the operator didn’t answer within ${ASK_SECONDS} s.` : ok === 'mode' ? 'Nothing changed: ShowCue left edit mode (or edits were switched off) before the operator answered.' : 'Nothing changed: the operator pressed Reject.', isError: true };
    const why2 = canEdit(); if (why2 !== true) fail(why2);
    // commit: check again against the show as it is now, then for real
    plan(ops);
    const before = JSON.stringify(state.show);
    let res;
    try { res = run(ops); }
    catch (e) {
      state.show = ensureLists(JSON.parse(before)); LightingEngine.ensureLighting(state.show); lighting.rebuild(); renderAll();
      throw e;
    }
    state.playhead = Math.min(state.playhead, state.show.cues.length);
    if (state.selectedId && !findCue(state.selectedId)) state.selectedId = state.show.cues[Math.min(state.playhead, state.show.cues.length - 1)] ? state.show.cues[Math.min(state.playhead, state.show.cues.length - 1)].id : null;
    if (res.ctx.added.length === 1) state.selectedId = res.ctx.added[0].id;
    markDirty(); snapshotNow(); // one Undo step
    renderListTabs(); renderAll();
    const what = summary || (res.lines.length === 1 ? res.lines[0] : `${res.lines.length} changes`);
    log(`Claude: ${what}`, 'in');
    toast(`Claude: ${what.length > 70 ? what.slice(0, 70) + '…' : what}`);
    return { text: txt({ committed: true, changes: res.lines, added: res.ctx.added.map((c) => ({ id: c.id, number: num(c), name: c.name })), warnings: res.ctx.warn.length ? res.ctx.warn : undefined, note: 'Not saved yet – the operator saves the show (Undo reverts this change).' }) };
  }

  // ---------- Commit / Reject ----------
  function ask(req) {
    return new Promise((resolve) => { C.queue.push({ ...req, resolve }); nextAsk(); });
  }
  function nextAsk() {
    if (C.asking || !C.queue.length) return;
    const q = C.asking = C.queue.shift();
    let left = ASK_SECONDS;
    const box = document.createElement('div');
    box.id = 'claudeAsk';
    box.innerHTML = `<div class="ca-card" role="dialog" aria-label="Claude wants to change the show">
      <div class="ca-h"><span class="ca-badge">CLAUDE</span> wants to change the show <span class="ca-who">${esc(q.client || '')}</span></div>
      ${q.summary ? `<div class="ca-sum">${esc(q.summary)}</div>` : ''}
      <ol class="ca-list">${q.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
      ${q.warn.length ? `<div class="ca-warn">${q.warn.map((w) => '⚠ ' + esc(w)).join('<br>')}</div>` : ''}
      <div class="ca-foot"><span class="ca-t"></span><span class="sp"></span><button class="ca-no">Reject</button><button class="ca-yes primary">Commit</button></div>
      <div class="ca-help">Nothing changes unless you press Commit. Undo reverts a committed change; it isn’t saved until you save.</div></div>`;
    document.body.appendChild(box);
    const t = box.querySelector('.ca-t');
    const tick = () => { t.textContent = `Rejects itself in ${left} s`; };
    tick();
    const timer = setInterval(() => { left--; tick(); if (left <= 0) done('timeout'); else if (canEdit() !== true) done('mode'); }, 1000);
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(false); } };
    document.addEventListener('keydown', key, true);
    function done(v) {
      if (C.asking !== q) return;
      clearInterval(timer); document.removeEventListener('keydown', key, true);
      box.remove(); C.asking = null;
      if (v !== true) log(`Claude: change ${v === 'timeout' ? 'not answered – rejected' : v === 'mode' ? 'dropped (left edit mode)' : 'rejected'}`);
      q.resolve(v);
      setTimeout(nextAsk, 0);
    }
    box.querySelector('.ca-no').onclick = () => done(false);
    box.querySelector('.ca-yes').onclick = () => done(canEdit() === true ? true : 'mode');
  }

  // ---------- tool calls from the main process ----------
  window.api.onClaudeCall(async ({ id, tool, args, client }) => {
    let r;
    try {
      if (READ[tool]) r = { text: txt(await READ[tool](args || {})) };
      else if (tool === 'batch_edit' || OPS[tool]) r = await edit(tool, args || {}, client);
      else r = { text: `Unknown tool ${tool}`, isError: true };
    } catch (e) {
      r = { text: e.user ? e.message : 'ShowCue error: ' + (e && e.message || e), isError: true };
      if (!e.user) log(`Claude tool ${tool} failed: ${e && e.message || e}`, 'err');
    }
    window.api.claudeResult({ id, ...r });
  });
  window.api.onClaudeStatus((st) => {
    const was = C.status.connected;
    C.status = st; renderPill();
    if (st.connected && !was) log(`Claude connected${st.client ? ' (' + st.client + ')' : ''}${C.allowEdits ? '' : ' – read only until you turn on “Allow Claude to edit”'}`);
  });

  // ---------- pill + switch ----------
  function setAllowEdits(on) {
    on = !!on;
    if (C.allowEdits === on) { renderPill(); return; }
    C.allowEdits = on;
    log(on ? 'Claude may now propose edits (you Commit or Reject each one)' : 'Claude edits switched off – read only');
    renderPill();
    const cb = document.getElementById('setClaudeEdits'); if (cb) cb.checked = on;
  }
  function renderPill() {
    const p = document.getElementById('pillClaude'); if (!p) return;
    const st = C.status;
    p.classList.toggle('hidden', !state.settings.claudeEnabled);
    p.textContent = !st.ok ? `Claude: ${st.error === 'disabled' ? 'off' : 'ERROR ' + (st.error || '')}` : `Claude: ${st.connected ? 'connected' : 'waiting'} · ${C.allowEdits ? 'edits ON' : 'read only'}`;
    p.classList.toggle('ok', !!(st.ok && st.connected && !C.allowEdits));
    p.classList.toggle('warn', !!(st.ok && C.allowEdits));
    p.classList.toggle('bad', !!(state.settings.claudeEnabled && !st.ok && st.error !== 'disabled'));
    p.title = 'Claude connection – click to ' + (C.allowEdits ? 'switch Claude back to read only' : 'allow Claude to propose edits');
  }
  document.addEventListener('click', (e) => { if (e.target.closest('#pillClaude')) setAllowEdits(!C.allowEdits); });

  // ---------- settings section ----------
  async function renderSettings(root) {
    const el = root.querySelector('#setClaude'); if (!el) return;
    const s = state.settings;
    const info = await window.api.claudeInfo();
    const url = `http://127.0.0.1:${info.port}/mcp`;
    const cli = `claude mcp add --transport http showcue ${url} --header "Authorization: Bearer ${info.token}"`;
    const desk = JSON.stringify({ mcpServers: { showcue: info.bridge } }, null, 2);
    const stTxt = !s.claudeEnabled ? 'off' : info.ok ? (info.connected ? `connected${info.client ? ' – ' + info.client : ''}` : 'waiting for Claude') : 'ERROR ' + (info.error || '');
    el.innerHTML = `<h4>Claude (this computer)</h4>
      <div class="row2">
        <div class="field"><label>&nbsp;</label><div class="check"><input type="checkbox" id="setClaudeOn" ${s.claudeEnabled ? 'checked' : ''}><label for="setClaudeOn">Let Claude connect (on this computer only)</label></div></div>
        <div class="field"><label>Port</label><input id="setClaudePort" type="number" value="${info.port}"></div>
      </div>
      <div class="field"><div class="check"><input type="checkbox" id="setClaudeEdits" ${C.allowEdits ? 'checked' : ''}><label for="setClaudeEdits"><b>Allow Claude to edit</b> – Claude proposes each change and you press Commit or Reject. Edit mode only. Switches itself off when ShowCue starts or opens a show.</label></div></div>
      <div class="help">Status: <b>${esc(stTxt)}</b>. Claude can read the show, the cues, what’s running and the lighting patch. It has no way to fire cues.</div>
      <div class="field"><label>Claude Code (Terminal)</label><div class="ca-copy"><code>${esc(cli.replace(info.token, '••••••'))}</code><button id="setClaudeCli">Copy command</button></div></div>
      <div class="field"><label>Claude Desktop (Settings › Developer › Edit Config – add to claude_desktop_config.json, then restart Claude)</label><div class="ca-copy"><code>${esc('"showcue": { "command": "' + info.bridge.command + '", … }')}</code><button id="setClaudeDesk">Copy config</button></div></div>
      <div class="field"><label>Access token</label><div class="ca-copy"><code>••••••${esc(info.token.slice(-4))}</code><button id="setClaudeTok">New token</button></div><div class="help">A new token disconnects Claude until you copy the command or config again.</div></div>`;
    el.querySelector('#setClaudeOn').onchange = async (e) => { await applySettings({ claudeEnabled: e.target.checked }); if (!e.target.checked) setAllowEdits(false); setTimeout(() => renderSettings(root), 300); };
    el.querySelector('#setClaudePort').onchange = async (e) => { await applySettings({ claudePort: Number(e.target.value) || 53020 }); setTimeout(() => renderSettings(root), 300); };
    el.querySelector('#setClaudeEdits').onchange = (e) => setAllowEdits(e.target.checked);
    el.querySelector('#setClaudeCli').onclick = () => { copyText(cli); toast('Copied – paste it in Terminal'); };
    el.querySelector('#setClaudeDesk').onclick = () => { copyText(desk); toast('Copied – paste it into claude_desktop_config.json'); };
    el.querySelector('#setClaudeTok').onclick = async () => { if (!confirm('Make a new access token? Claude disconnects until you copy the new command or config.')) return; await window.api.claudeNewToken(); renderSettings(root); };
  }

  window.Claude = {
    get allowEdits() { return C.allowEdits; }, setAllowEdits, renderPill, renderSettings, showOpened() { setAllowEdits(false); },
    status: () => C.status, pending: () => (C.asking ? 1 : 0) + C.queue.length,
    // tests: answer the Commit/Reject card
    answer(v) { const b = document.querySelector(v ? '#claudeAsk .ca-yes' : '#claudeAsk .ca-no'); if (b) b.click(); return !!b; }
  };
  window.api.claudeInfo().then((st) => { C.status = st; renderPill(); }).catch(() => {});
})();

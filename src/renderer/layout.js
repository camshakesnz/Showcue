'use strict';
/* ShowCue layout: drag bars to resize the panels (timeline, active cues, log, inspector, and the side
   panels on the lighting tabs) and the cue list columns. Sizes are kept per computer.
   Double-click a bar to put it back to its default size. */
const Layout = (() => {
  const KEY = 'showcue.layout';
  // panel: the element sized; dim: height (bar above it) or width (bar to its left);
  // keep: the flexible neighbour that must keep at least keepMin pixels.
  const PANELS = {
    // the GO / standby bar: its resize bar sits below it (after)
    gobar: { sel: '#gobar', dim: 'height', def: 120, min: 116, keep: '.tabpane:not(.hidden)', keepMin: 220, after: true },
    timeline: { sel: '#timeline', dim: 'height', def: 268, min: 110, keep: '#main', keepMin: 110 },
    active: { sel: '#active', dim: 'height', def: 120, min: 56, keep: '#main', keepMin: 110 },
    monitor: { sel: '#monitor', dim: 'width', def: 440, min: 220, keep: '.active-main', keepMin: 320 },
    log: { sel: '#logPanel', dim: 'height', def: 120, min: 60, keep: '#main', keepMin: 110 },
    inspector: { sel: '#inspector', dim: 'width', def: 380, min: 280, keep: '#listWrap', keepMin: 320 },
    programmer: { sel: '.prog-right', dim: 'width', def: 470, min: 360, keep: '.prog-left', keepMin: 320 },
    palette: { sel: '#palEditor', dim: 'width', def: 410, min: 300, keep: '#palCols', keepMin: 300 },
    patch: { sel: '#patchSide', dim: 'width', def: 400, min: 300, keep: '.patchlist', keepMin: 300 }
  };
  // cue list columns (Name takes what's left). Columns left of Name grow from their right edge,
  // columns right of Name from their left edge, so the border always follows the mouse.
  const COLS = { num: 70, type: 74, target: 210, pre: 74, dur: 74, cont: 60 };
  const LEFT_OF_NAME = new Set(['num', 'type']);

  let saved = { panels: {}, cols: {}, logOpen: false };
  try { Object.assign(saved, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  saved.panels = saved.panels || {}; saved.cols = saved.cols || {};
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) {} };

  const $ = (s) => document.querySelector(s);
  const visible = (el) => !!el && el.offsetParent !== null;

  function sizeOf(name) { const p = PANELS[name]; return Number(saved.panels[name]) || p.def; }
  function apply(name) {
    const p = PANELS[name], el = $(p.sel);
    if (!el) return;
    const v = sizeOf(name);
    if (!v) { el.style[p.dim] = ''; return; } // natural size
    el.style[p.dim] = v + 'px';
    el.style.flex = '0 0 auto';
    if (p.dim === 'height') { el.style.maxHeight = 'none'; }
  }
  function set(name, v, keep = true) {
    const p = PANELS[name];
    saved.panels[name] = Math.round(Math.max(p.min, v));
    apply(name);
    if (keep) persist();
    afterResize();
  }
  function reset(name) { delete saved.panels[name]; apply(name); persist(); afterResize(); }
  function resetAll() {
    saved.panels = {}; saved.cols = {};
    Object.keys(PANELS).forEach(apply); applyCols(); persist(); afterResize();
  }
  function afterResize() { if (window.Timeline) Timeline.requestDraw(); if (window.fitTopBar) fitTopBar(); }

  // the most a panel can grow before its flexible neighbour gets too small
  function maxFor(name, cur) {
    const p = PANELS[name], keep = $(p.keep);
    if (!visible(keep)) return cur;
    const room = (p.dim === 'height' ? keep.clientHeight : keep.clientWidth) - p.keepMin;
    return cur + Math.max(0, room);
  }

  function makeBar(name) {
    const p = PANELS[name], el = $(p.sel);
    if (!el) return;
    const bar = document.createElement('div');
    bar.className = 'splitter ' + (p.dim === 'height' ? 'split-y' : 'split-x');
    bar.dataset.split = name;
    bar.title = 'Drag to resize · double-click to reset';
    if (el.classList.contains('edit-only')) bar.classList.add('edit-only');
    el.parentNode.insertBefore(bar, p.after ? el.nextSibling : el);
    bar.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const start = p.dim === 'height' ? e.clientY : e.clientX;
      const cur = p.dim === 'height' ? el.getBoundingClientRect().height : el.getBoundingClientRect().width;
      const max = maxFor(name, cur);
      document.body.classList.add(p.dim === 'height' ? 'resizing-y' : 'resizing-x');
      bar.classList.add('dragging');
      const mv = (ev) => {
        const pos = p.dim === 'height' ? ev.clientY : ev.clientX;
        const v = Math.min(max, Math.max(p.min, p.after ? cur + (pos - start) : cur - (pos - start)));
        saved.panels[name] = Math.round(v); apply(name); afterResize();
      };
      const up = () => {
        window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
        document.body.classList.remove('resizing-y', 'resizing-x');
        bar.classList.remove('dragging');
        persist();
      };
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    });
    bar.addEventListener('dblclick', () => reset(name));
  }

  // ---------- cue list columns ----------
  function colWidth(k) { return Number(saved.cols[k]) || COLS[k]; }
  function applyCols() {
    for (const k of Object.keys(COLS)) { const th = $('#cueTable th.c-' + k); if (th) th.style.width = colWidth(k) + 'px'; }
  }
  function makeColGrips() {
    for (const k of Object.keys(COLS)) {
      const th = $('#cueTable th.c-' + k);
      if (!th) continue;
      const g = document.createElement('span');
      const left = LEFT_OF_NAME.has(k);
      g.className = 'col-grip ' + (left ? 'right' : 'left');
      g.title = 'Drag to resize · double-click to reset';
      th.appendChild(g);
      g.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const x0 = e.clientX, w0 = th.getBoundingClientRect().width;
        const name = $('#cueTable th.c-name');
        const room = name ? name.getBoundingClientRect().width - 120 : 400;
        document.body.classList.add('resizing-x');
        const mv = (ev) => {
          const d = (ev.clientX - x0) * (left ? 1 : -1);
          saved.cols[k] = Math.round(Math.max(36, Math.min(w0 + room, w0 + d)));
          th.style.width = saved.cols[k] + 'px';
        };
        const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); document.body.classList.remove('resizing-x'); persist(); };
        window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
      });
      g.addEventListener('dblclick', (e) => { e.stopPropagation(); delete saved.cols[k]; applyCols(); persist(); });
    }
  }

  // ---------- log panel ----------
  function setLogOpen(on) {
    saved.logOpen = !!on; persist();
    const lp = $('#logPanel'); if (lp) lp.classList.toggle('hidden', !on);
    const t = $('#logToggle'); if (t) t.classList.toggle('on', !!on);
    if (on && window.clearLogBadge) clearLogBadge();
    fit();
  }

  // when the window shrinks, give the cue list its room back (log first, then active, then timeline)
  function fit() {
    const tab = $('#tab-cues');
    if (tab && !tab.classList.contains('hidden')) {
      const main = $('#main');
      // how far the cue list is below its minimum, plus anything pushed off the bottom of the window
      let short = Math.max(0, PANELS.log.keepMin - main.clientHeight) + Math.max(0, tab.scrollHeight - tab.clientHeight);
      for (const name of ['log', 'active', 'timeline']) {
        if (short <= 0) break;
        const el = $(PANELS[name].sel);
        if (!visible(el)) continue;
        const cur = el.getBoundingClientRect().height, can = cur - PANELS[name].min;
        const take = Math.min(can, short);
        if (take > 0) { saved.panels[name] = Math.round(cur - take); apply(name); short -= take; }
      }
    }
    for (const name of ['inspector', 'programmer', 'palette', 'patch']) {
      const p = PANELS[name], el = $(p.sel), keep = $(p.keep);
      if (!visible(el) || !visible(keep)) continue;
      const short = p.keepMin - keep.clientWidth;
      if (short > 0) { const cur = el.getBoundingClientRect().width; saved.panels[name] = Math.round(Math.max(p.min, cur - short)); apply(name); }
    }
  }

  function init() {
    Object.keys(PANELS).forEach((n) => { makeBar(n); apply(n); });
    applyCols(); makeColGrips();
    setLogOpen(!!saved.logOpen);
    let t = null;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(fit, 60); });
    setTimeout(fit, 0);
  }

  return { init, reset, resetAll, set, sizeOf, setLogOpen, fit, get logOpen() { return !!saved.logOpen; }, PANELS };
})();
window.Layout = Layout;

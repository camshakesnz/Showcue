'use strict';
/* ShowCue context menus: a small in-app menu for right-click.
   ContextMenu.show(x, y, items) where each item is one of:
     '-'                                  separator
     { header: 'text' }                   greyed title line
     { label, action, shortcut, disabled, danger, checked, swatch, submenu: [items] }
   Keyboard: arrows move, Enter picks, Esc closes. Any other key closes the menu and carries on
   as normal, so Space still means GO while a menu happens to be open. */
const ContextMenu = (() => {
  const menus = []; // open menu elements: [root, submenu, ...]
  let openTimer = null;

  const clean = (items) => {
    const out = [];
    for (const it of (items || []).filter(Boolean)) {
      if (it === '-' && (!out.length || out[out.length - 1] === '-')) continue;
      out.push(it);
    }
    while (out[out.length - 1] === '-') out.pop();
    return out;
  };
  const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function closeFrom(level) {
    clearTimeout(openTimer);
    while (menus.length > level) menus.pop().remove();
  }
  function close() { closeFrom(0); }
  const isOpen = () => menus.length > 0;

  function build(items, x, y, level, alignRightOf) {
    closeFrom(level);
    const m = document.createElement('div');
    m.className = 'cmenu';
    m.setAttribute('role', 'menu');
    m._items = clean(items);
    m._active = -1;
    m._level = level;
    m._items.forEach((it, i) => {
      let d;
      if (it === '-') { d = document.createElement('div'); d.className = 'cm-sep'; }
      else if (it.header) { d = document.createElement('div'); d.className = 'cm-head'; d.textContent = it.header; }
      else {
        d = document.createElement('div');
        d.className = 'cm-item' + (it.disabled ? ' disabled' : '') + (it.danger ? ' danger' : '') + (it.submenu ? ' has-sub' : '');
        d.setAttribute('role', 'menuitem');
        d.innerHTML = `<span class="cm-check">${it.checked ? '✓' : ''}</span>`
          + (it.swatch !== undefined ? `<span class="cm-swatch" style="background:${escH(it.swatch || '#2e333d')}"></span>` : '')
          + `<span class="cm-label">${escH(it.label)}</span>`
          + `<span class="cm-key">${it.submenu ? '▸' : escH(it.shortcut || '')}</span>`;
        d.addEventListener('mouseenter', () => {
          setActive(m, i);
          clearTimeout(openTimer);
          if (it.submenu && !it.disabled) openTimer = setTimeout(() => openSub(m, i), 120);
          else openTimer = setTimeout(() => closeFrom(level + 1), 120);
        });
        d.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus where it was
        d.addEventListener('click', (e) => { e.stopPropagation(); pick(m, i); });
      }
      m.appendChild(d);
    });
    if (!m._items.length) return null;
    document.body.appendChild(m);
    // keep it on screen; submenus open to the right of their parent, or flip to the left
    const r = m.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
    let left = x, top = y;
    if (alignRightOf) {
      left = alignRightOf.right - 2;
      if (left + r.width > W - 4) left = alignRightOf.left - r.width + 2;
      top = alignRightOf.top - 5;
    } else if (left + r.width > W - 4) left = Math.max(4, x - r.width);
    if (top + r.height > H - 4) top = Math.max(4, H - r.height - 4);
    m.style.left = Math.max(4, left) + 'px';
    m.style.top = Math.max(4, top) + 'px';
    menus.push(m);
    return m;
  }
  function setActive(m, i) {
    m._active = i;
    [...m.children].forEach((d, j) => d.classList.toggle('active', j === i));
  }
  function openSub(m, i) {
    const it = m._items[i];
    if (!it || !it.submenu || it.disabled) return;
    const row = m.children[i];
    const sub = build(it.submenu, 0, 0, m._level + 1, row.getBoundingClientRect());
    return sub;
  }
  function pick(m, i) {
    const it = m._items[i];
    if (!it || it === '-' || it.header || it.disabled) return;
    if (it.submenu) { const s = openSub(m, i); if (s) move(s, 1); return; }
    close();
    if (typeof it.action === 'function') {
      try { it.action(); } catch (err) { console.error(err); if (window.log) window.log('Menu action failed: ' + err.message, 'err'); }
    }
  }
  function move(m, dir) {
    const n = m._items.length;
    let i = m._active;
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      const it = m._items[i];
      if (it !== '-' && !it.header && !it.disabled) { setActive(m, i); return; }
    }
  }

  function show(x, y, items) {
    close();
    return !!build(items, x, y, 0);
  }

  // keyboard while open (capture, so Esc never reaches the PANIC shortcut)
  window.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    const m = menus[menus.length - 1];
    const k = e.key;
    const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (k === 'Escape') { eat(); closeFrom(menus.length - 1); return; }
    if (k === 'ArrowDown') { eat(); move(m, 1); return; }
    if (k === 'ArrowUp') { eat(); move(m, -1); return; }
    if (k === 'ArrowRight') { eat(); if (m._active >= 0) { const s = openSub(m, m._active); if (s) move(s, 1); } return; }
    if (k === 'ArrowLeft') { eat(); if (menus.length > 1) closeFrom(menus.length - 1); return; }
    if (k === 'Enter') { eat(); if (m._active >= 0) pick(m, m._active); return; }
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(k)) return;
    close(); // anything else (Space = GO, shortcuts) works as normal
  }, true);
  window.addEventListener('mousedown', (e) => { if (isOpen() && !e.target.closest('.cmenu')) close(); }, true);
  window.addEventListener('wheel', (e) => { if (isOpen() && !e.target.closest('.cmenu')) close(); }, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);

  return { show, close, get isOpen() { return isOpen(); } };
})();
window.ContextMenu = ContextMenu;

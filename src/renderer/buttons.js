'use strict';
const grid = document.getElementById('grid');
let data = { cols: 4, items: [], active: [] };
function render() {
  grid.style.gridTemplateColumns = `repeat(${Math.max(1, data.cols || 4)}, 1fr)`;
  if (!data.items.length) { grid.innerHTML = '<div class="empty">No buttons yet – click Edit… to add some.</div>'; return; }
  grid.innerHTML = '';
  data.items.forEach((b, i) => {
    const d = document.createElement('div');
    d.className = 'b' + ((data.active || []).includes(i) ? ' active' : '');
    d.style.background = b.color || '#23272f';
    d.innerHTML = `<span></span><span class="sub"></span>`;
    d.firstChild.textContent = b.label || '?';
    d.lastChild.textContent = b.sub || '';
    d.onclick = () => { window.api.buttonsPress(i); d.classList.add('flash'); setTimeout(() => d.classList.remove('flash'), 150); };
    grid.appendChild(d);
  });
}
window.api.onButtonsData((d) => {
  const items = JSON.stringify(d.items) + d.cols;
  const changed = items !== JSON.stringify(data.items) + data.cols || JSON.stringify(d.active) !== JSON.stringify(data.active);
  data = d;
  document.getElementById('title').textContent = d.title || 'ShowCue buttons';
  document.getElementById('top').checked = d.onTop !== false;
  if (changed) render();
});
document.getElementById('edit').onclick = () => window.api.buttonsEdit();
document.getElementById('top').onchange = (e) => window.api.buttonsOnTop(e.target.checked);
document.addEventListener('keydown', (e) => { const n = parseInt(e.key, 10); if (n >= 1 && n <= 9 && data.items[n - 1]) window.api.buttonsPress(n - 1); });
window.api.buttonsHello();
render();

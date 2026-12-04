'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (cb) => { const h = (e, data) => cb(data); ipcRenderer.on(channel, h); return () => ipcRenderer.removeListener(channel, h); };

contextBridge.exposeInMainWorld('api', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  appInfo: () => ipcRenderer.invoke('app:info'),
  setDirty: (v) => ipcRenderer.send('app:dirty', v),
  setTitle: (t) => ipcRenderer.send('app:title', t),
  quitAfterSave: () => ipcRenderer.send('app:quit-after-save'),

  openShow: () => ipcRenderer.invoke('show:open'),
  openShowPath: (p) => ipcRenderer.invoke('show:openPath', p),
  pendingShow: () => ipcRenderer.invoke('show:pending'),
  saveShow: (args) => ipcRenderer.invoke('show:save', args),

  chooseMedia: (multi) => ipcRenderer.invoke('dialog:media', { multi }),
  chooseFolder: () => ipcRenderer.invoke('dialog:folder'),
  exists: (paths) => ipcRenderer.invoke('fs:exists', paths),
  scanMedia: (folder) => ipcRenderer.invoke('media:scan', folder),
  listAudioInFolder: (folder) => ipcRenderer.invoke('media:list-folder', folder),
  showInFolder: (p) => ipcRenderer.send('shell:show', p),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (e) { return file.path || ''; } },

  oscSend: (msg) => ipcRenderer.invoke('osc:send', msg),

  dmxFrame: (universe, data) => ipcRenderer.send('dmx:frame', { universe, data }),
  dmxOutputs: (outputs, sourceName) => ipcRenderer.invoke('dmx:outputs', { outputs, sourceName }),
  dmxStatus: () => ipcRenderer.invoke('dmx:status'),
  dmxInterfaces: () => ipcRenderer.invoke('dmx:interfaces'),
  fixtureIndex: () => ipcRenderer.invoke('fixtures:index'),
  fixtureRead: (rel) => ipcRenderer.invoke('fixtures:read', rel),
  fixtureImport: () => ipcRenderer.invoke('fixtures:import'),

  listDisplays: () => ipcRenderer.invoke('displays:list'),
  openOutput: (screen, displayId) => ipcRenderer.invoke('output:open', { screen, displayId }),
  closeOutput: (screen) => ipcRenderer.invoke('output:close', screen),
  openOutputs: () => ipcRenderer.invoke('output:open-list'),
  outputCmd: (cmd) => ipcRenderer.send('output:cmd', cmd),
  outputEvent: (ev) => ipcRenderer.send('output:event', ev),

  buttonsOpen: () => ipcRenderer.send('buttons:open'),
  buttonsPush: (data) => ipcRenderer.send('buttons:push', data),
  buttonsHello: () => ipcRenderer.send('buttons:hello'),
  buttonsPress: (i) => ipcRenderer.send('buttons:press', i),
  buttonsEdit: () => ipcRenderer.send('buttons:edit'),
  buttonsOnTop: (v) => ipcRenderer.send('buttons:ontop', v),
  onButtonsData: on('buttons:data'),
  onButtonsHello: on('buttons:hello'),
  onButtonsPress: on('buttons:press'),
  onMenu: on('menu'),
  onOscIn: on('osc:in'),
  onOscInStatus: on('status:oscIn'),
  onOpenPath: on('open-path'),
  onOutputEvent: on('output:event'),
  onOutputCmd: on('output:cmd'),
  onOutputClosed: on('output:closed'),
  onDisplaysChanged: on('displays:changed')
});

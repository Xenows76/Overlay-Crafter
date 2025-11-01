const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('backend', {
  // listes
  getAllLists: () => ipcRenderer.invoke('lists:get-all'),
  getList: (name) => ipcRenderer.invoke('lists:get', name),
  saveList: (name, payload) => ipcRenderer.invoke('lists:save', { name, payload }),
  deleteList: (name) => ipcRenderer.invoke('lists:delete', name),
  exportList: (suggestedName, payload) => ipcRenderer.invoke('lists:export', { suggestedName, payload }),
  // app
  getUserDataPath: () => ipcRenderer.invoke('app:getUserDataPath'),
  hideApp: () => ipcRenderer.invoke('app:hide'),
  autoReadBundled: () => ipcRenderer.invoke('bundled:auto'),
  // session autosave / autoload + quit
  autoSaveSession: (payload) => ipcRenderer.invoke('session:autosave', payload),
  autoLoadSession: () => ipcRenderer.invoke('session:autoload'),
  quitApp: () => ipcRenderer.invoke('app:quit'),

  // ---- Auto-update
  checkForUpdate: () => ipcRenderer.invoke('up:check'),
  downloadUpdate: () => ipcRenderer.invoke('up:download'),
  installUpdate: () => ipcRenderer.invoke('up:install'),
  onUpdateStatus: (cb) => ipcRenderer.on('up:status', (_e, payload) => cb(payload)),
  onUpdateProgress: (cb) => ipcRenderer.on('up:progress', (_e, payload) => cb(payload)),
});

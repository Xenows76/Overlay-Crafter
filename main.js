// main.js — hotkey + Dofus check + autoload CSV + listes + autosave + quit + auto-update
const { app, BrowserWindow, globalShortcut, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const { autoUpdater } = require('electron-updater'); // auto-update

let win = null;

const HOTKEY = process.platform === 'darwin' ? 'CommandOrControl+Shift+R' : 'Control+Shift+R';
const USER_DATA_PATH = () => app.getPath('userData');
const LISTS_FILE = () => path.join(USER_DATA_PATH(), 'saved_lists.json');
const AUTOSAVE_FILE = () => path.join(USER_DATA_PATH(), 'autosave.json');

function ensureFile(filePath, initialObj) {
  try {
    if (!fs.existsSync(filePath)) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(initialObj, null, 2), 'utf-8');
    }
  } catch {}
}
function ensureListsFile() { ensureFile(LISTS_FILE(), { lists: {} }); }
function ensureAutosaveFile() { ensureFile(AUTOSAVE_FILE(), { crafts: [], have: [] }); }

async function isDofusRunning() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      exec('tasklist /fo csv /nh', { windowsHide: true }, (err, out) => {
        resolve(Boolean(out && out.toLowerCase().includes('dofus.exe')));
      });
    } else if (process.platform === 'darwin') {
      exec('pgrep -ifl "Dofus"', (err, out) => resolve(Boolean(out && out.trim())));
    } else {
      exec('pgrep -ifl dofus', (err, out) => resolve(Boolean(out && out.trim())));
    }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 560,
    height: 780,
    minWidth: 460,
    minHeight: 360,
    show: false,
    alwaysOnTop: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    skipTaskbar: true,
    roundedCorners: true,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---------- Auto-update wiring ----------
function wireAutoUpdater() {
  if (!app.isPackaged) return; // éviter le bruit en dev

  try {
    const log = require('electron-log');
    autoUpdater.logger = log;
    autoUpdater.logger.transports.file.level = 'info';
  } catch {}

  const send = (channel, payload) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  autoUpdater.on('checking-for-update', () => send('up:status', { type: 'checking' }));
  autoUpdater.on('update-available', (info) => send('up:status', { type: 'available', info }));
  autoUpdater.on('update-not-available', (info) => send('up:status', { type: 'none', info }));
  autoUpdater.on('error', (err) => send('up:status', { type: 'error', message: String(err) }));
  autoUpdater.on('download-progress', (p) => send('up:progress', p));
  autoUpdater.on('update-downloaded', (info) => send('up:status', { type: 'downloaded', info }));

  // IPC
  ipcMain.handle('up:check', async () => { try { await autoUpdater.checkForUpdates(); return true; } catch { return false; } });
  ipcMain.handle('up:download', async () => { try { await autoUpdater.downloadUpdate(); return true; } catch { return false; } });
  ipcMain.handle('up:install', async () => { try { autoUpdater.quitAndInstall(); return true; } catch { return false; } });

  // check auto au démarrage
  setTimeout(() => { autoUpdater.checkForUpdatesAndNotify().catch(()=>{}); }, 2000);
}

app.whenReady().then(() => {
  ensureListsFile();
  ensureAutosaveFile();
  createWindow();
  wireAutoUpdater();

  // HOTKEY FIXE: n’ouvre que si Dofus tourne
  globalShortcut.register(HOTKEY, async () => {
    if (!win) return;
    const running = await isDofusRunning();
    if (!running) {
      dialog.showMessageBox(win, {
        type: 'info',
        title: 'Dofus non détecté',
        message: 'L’overlay ne peut s’ouvrir que si Dofus.exe est en cours d’exécution.',
      });
      if (win.isVisible()) win.hide();
      return;
    }
    if (win.isVisible()) win.hide(); else { win.show(); win.focus(); }
  });

  // Auto-hide si Dofus se ferme
  setInterval(async () => {
    if (!win || !win.isVisible()) return;
    if (!(await isDofusRunning())) win.hide();
  }, 2500);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());

// ---------- IPC Listes ----------
ipcMain.handle('lists:get-all', async () => {
  ensureListsFile();
  const data = JSON.parse(fs.readFileSync(LISTS_FILE(), 'utf-8'));
  return Object.keys(data.lists || {});
});
ipcMain.handle('lists:get', async (_e, name) => {
  ensureListsFile();
  const data = JSON.parse(fs.readFileSync(LISTS_FILE(), 'utf-8'));
  return data.lists?.[name] || null;
});
ipcMain.handle('lists:save', async (_e, { name, payload }) => {
  if (!name || !payload) throw new Error('Invalid');
  ensureListsFile();
  const p = LISTS_FILE();
  const d = JSON.parse(fs.readFileSync(p, 'utf-8'));
  d.lists = d.lists || {};
  d.lists[name] = payload;
  fs.writeFileSync(p, JSON.stringify(d, null, 2), 'utf-8');
  return true;
});
ipcMain.handle('lists:delete', async (_e, name) => {
  ensureListsFile();
  const p = LISTS_FILE();
  const d = JSON.parse(fs.readFileSync(p, 'utf-8'));
  if (d.lists && d.lists[name]) {
    delete d.lists[name];
    fs.writeFileSync(p, JSON.stringify(d, null, 2), 'utf-8');
  }
  return true;
});
ipcMain.handle('lists:export', async (_e, { suggestedName, payload }) => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: suggestedName || 'ma_liste_crafts.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8');
  return filePath;
});
ipcMain.handle('app:getUserDataPath', async () => USER_DATA_PATH());
ipcMain.handle('app:hide', () => { if (win) win.hide(); });

// ---------- IPC Autoload CSV intégrés ----------
ipcMain.handle('bundled:auto', async () => {
  const dir = path.join(__dirname, 'renderer', 'data');
  const pick = (names) => {
    for (const n of names) {
      const p = path.join(dir, n);
      if (fs.existsSync(p)) {
        let t = fs.readFileSync(p, 'utf-8');
        if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1); // strip BOM
        return { name: n, text: t };
      }
    }
    return { name: null, text: null };
  };
  return {
    items: pick(['items.csv', 'items ID.csv', 'items_id.csv']),
    recipes: pick(['recipes.csv', 'recettes.csv']),
  };
});

// ---------- Autosave session + Quit ----------
ipcMain.handle('session:autosave', async (_e, payload) => {
  ensureAutosaveFile();
  fs.writeFileSync(AUTOSAVE_FILE(), JSON.stringify(payload || { crafts: [], have: [] }, null, 2), 'utf-8');
  return true;
});
ipcMain.handle('session:autoload', async () => {
  ensureAutosaveFile();
  try {
    const d = JSON.parse(fs.readFileSync(AUTOSAVE_FILE(), 'utf-8'));
    return d || { crafts: [], have: [] };
  } catch {
    return { crafts: [], have: [] };
  }
});
ipcMain.handle('app:quit', async () => { app.quit(); });

// Fuel for Windows: the same app as on the phone, in its own window.
// Data is kept in this app's own storage (%APPDATA%\Fuel) and stays when you update.
const { app, BrowserWindow, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
const boundsFile = () => path.join(app.getPath('userData'), 'window.json');

function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    if (b && b.width >= 360 && b.height >= 560) return b;
  } catch (e) {}
  return { width: 480, height: 900 };
}

function saveBounds() {
  if (!win || win.isMinimized() || win.isMaximized()) return;
  try { fs.writeFileSync(boundsFile(), JSON.stringify(win.getBounds())); } catch (e) {}
}

function isExternal(url) {
  return /^https?:\/\//i.test(url) || /^mailto:/i.test(url);
}

function createWindow() {
  const b = loadBounds();
  win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    minWidth: 360,
    minHeight: 560,
    title: 'Fuel',
    backgroundColor: '#0c0c0d',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, 'www', 'icon-512.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  win.on('resize', saveBounds);
  win.on('move', saveBounds);

  // links to websites (Sideloadly, Gemini key page, etc.) open in the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternal(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) {
      e.preventDefault();
      if (isExternal(url)) shell.openExternal(url);
    }
  });

  win.loadFile(path.join(__dirname, 'www', 'index.html'));
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  app.setAppUserModelId('com.fuel.calorietracker.desktop');
  // only what Fuel uses: copying a backup to the clipboard, and the camera for barcode scanning
  const allowed = new Set(['clipboard-sanitized-write', 'media']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) => {
    if (permission === 'media') return done(!(details.mediaTypes || []).includes('audio'));
    done(allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) => allowed.has(permission));
  createWindow();
});

app.on('window-all-closed', () => app.quit());

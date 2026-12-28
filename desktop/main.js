const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');

const APP_URL = process.env.STOCKSENSE_APP_URL || 'https://stocksense-smart-inventory.netlify.app';
const USE_LOCAL = process.argv.includes('--local');

let mainWindow = null;
let localServer = null;

function createWindow(targetUrl) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 390,
    minHeight: 640,
    title: 'StockSense — Smart Inventory',
    backgroundColor: '#0a0e1a',
    icon: path.join(__dirname, '../public/icons/icon-512.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL(targetUrl);

  // Open external links (e.g., Ethereal preview, docs) in default OS browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(targetUrl)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function buildAppMenu() {
  const template = [
    {
      label: 'StockSense',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    buildAppMenu();

    if (USE_LOCAL) {
      const expressApp = require('../server/index');
      const port = Number(process.env.PORT) || 5000;
      localServer = expressApp.listen(port, '127.0.0.1', () => {
        createWindow(`http://127.0.0.1:${port}`);
      });
    } else {
      createWindow(APP_URL);
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow(USE_LOCAL ? `http://127.0.0.1:${Number(process.env.PORT) || 5000}` : APP_URL);
      }
    });
  });

  app.on('window-all-closed', () => {
    if (localServer) localServer.close();
    if (process.platform !== 'darwin') app.quit();
  });
}

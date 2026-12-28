const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('stocksenseDesktop', {
  isDesktop: true,
  platform: process.platform,
});

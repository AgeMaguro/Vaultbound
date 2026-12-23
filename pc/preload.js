// The page's only way out: one "call" and one stream of replies, the same bridge the Android app has.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('Native', {
  call: (id, method, args) => ipcRenderer.send('call', String(id), String(method), String(args)),
  onReply: cb => ipcRenderer.on('reply', (e, id, type, value) => cb(id, type, value))
});

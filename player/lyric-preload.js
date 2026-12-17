const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lyricWindow", {
  onConfig: (cb) => {
    ipcRenderer.on("lyric-config", (_event, config) => cb(config));
  },
  onFrame: (cb) => {
    ipcRenderer.on("lyric-frame", (_event, frame) => cb(frame));
  },
});

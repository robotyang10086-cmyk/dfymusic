const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lyricWindow", {
  onConfig: (cb) => {
    ipcRenderer.on("lyric-config", (_event, config) => cb(config));
  },
  onFrame: (cb) => {
    ipcRenderer.on("lyric-frame", (_event, frame) => cb(frame));
  },
  dragStart: (x, y) => ipcRenderer.send("lyric:drag-start", { x: x, y: y }),
  dragMove: (x, y) => ipcRenderer.send("lyric:drag-move", { x: x, y: y }),
  dragEnd: () => ipcRenderer.send("lyric:drag-end"),
});

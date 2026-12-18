const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  loadLibrary: () => ipcRenderer.invoke("library:load"),
  saveLibrary: (library) => ipcRenderer.invoke("library:save", library),
  loadSettings: () => ipcRenderer.invoke("settings:load"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  searchPlaylist: (input, requestId) =>
    ipcRenderer.invoke("bili:search-playlist", { input, requestId }),
  refreshPlaylist: (source, songs, requestId) =>
    ipcRenderer.invoke("bili:refresh-playlist", { source, songs, requestId }),
  pickLocalLyricFile: () => ipcRenderer.invoke("lyrics:pick-local-file"),
  saveLyricFiles: (payload) => ipcRenderer.invoke("lyrics:export-files", payload),
  saveSelectionsFile: (payload) => ipcRenderer.invoke("lyrics:save-selections", payload),
  pickSelectionsFile: () => ipcRenderer.invoke("lyrics:pick-selections"),
  onPlaylistProgress: (cb) => {
    ipcRenderer.on("bili:playlist-progress", (_event, payload) => cb(payload));
  },
  exportPlaylists: (payload) => ipcRenderer.invoke("playlists:export", payload),
  importPlaylists: () => ipcRenderer.invoke("playlists:import"),
  importLocalFolder: () => ipcRenderer.invoke("playlists:import-folder"),
  biliResolve: (bvid) => ipcRenderer.invoke("bili:resolve", bvid),
  audioUrl: (cid, bvid) => ipcRenderer.invoke("audio:url", cid, bvid),
  localAudioUrl: (cid, filePath) =>
    ipcRenderer.invoke("audio:local-url", { cid: cid, path: filePath }),
  backendStatus: () => ipcRenderer.invoke("backend:status"),
  ensureBackend: () => ipcRenderer.invoke("backend:ensure"),
  getInfo: () => ipcRenderer.invoke("app:info"),
  checkForUpdate: () => ipcRenderer.invoke("app:check-update"),
  openExternal: (url) => ipcRenderer.invoke("shell:open", url),
  copyText: (text) => ipcRenderer.invoke("clipboard:write-text", String(text || "")),

  // 桌面歌词配置与显示
  getConfig: () => ipcRenderer.invoke("config:get"),
  getDefaultConfig: () => ipcRenderer.invoke("config:defaults"),
  saveConfig: (config) => ipcRenderer.invoke("config:save", config),
  sendLyricFrame: (frame) => ipcRenderer.send("lyric:frame", frame),
  onBackgroundTick: (cb) => {
    ipcRenderer.on("app:background-tick", () => cb());
  },
  lyricVisibility: () => ipcRenderer.invoke("lyric:visibility"),
  toggleLyricVisible: () => ipcRenderer.invoke("lyric:toggle-visible"),
  setLyricLocked: (locked) => ipcRenderer.invoke("lyric:set-locked", !!locked),
  onLyricVisibility: (cb) => {
    ipcRenderer.on("lyric:visible-changed", (_event, state) => cb(state));
  },
  onOpenSettings: (cb) => {
    ipcRenderer.on("ui:open-settings", () => cb());
  },
  onConfigChanged: (cb) => {
    ipcRenderer.on("config:changed", (_event, config) => cb(config));
  },
});

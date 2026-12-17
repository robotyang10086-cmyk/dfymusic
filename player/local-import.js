/* 本地音频识别与 M3U/M3U8 本地歌单解析。 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const LOCAL_AUDIO_EXTS = new Set([
  ".mp3", ".flac", ".wav", ".m4a", ".aac", ".ogg", ".opus",
  ".webm", ".wma", ".ape", ".aif", ".aiff", ".alac",
]);

function localSongFromPath(inputPath, titleHint) {
  let abs;
  let stat;
  try {
    abs = path.resolve(String(inputPath || ""));
    stat = fs.statSync(abs);
    if (!stat.isFile()) return null;
  } catch (err) {
    return null;
  }
  const ext = path.extname(abs).toLowerCase();
  if (!LOCAL_AUDIO_EXTS.has(ext)) return null;
  const base = path.basename(abs, path.extname(abs));
  let name = base;
  let singer = "本地文件";
  const hint = String(titleHint || "").trim();
  const rawLabel = hint || base;
  const m = /^(.+?)\s+-\s+(.+)$/.exec(rawLabel);
  if (m) {
    singer = m[1].trim() || singer;
    name = m[2].trim() || base;
  } else if (hint) {
    name = hint;
  }
  const normKey = (process.platform === "win32" ? abs.toLowerCase() : abs) + "|" + stat.size;
  const cid = "local-" + crypto.createHash("sha1").update(normKey).digest("hex").slice(0, 20);
  return {
    kind: "local",
    cid: cid,
    bvid: "",
    name: name || base || "(无标题)",
    singer: singer || "本地文件",
    path: abs,
    fileName: path.basename(abs),
    fileSize: stat.size,
    cover: "",
  };
}

function parseM3uLocalPlaylist(filePath, text) {
  const dir = path.dirname(filePath);
  const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const songs = [];
  const seen = new Set();
  let title = "";
  let pendingTitle = "";
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#EXTINF:/i.test(line)) {
      const comma = line.indexOf(",");
      pendingTitle = comma >= 0 ? line.slice(comma + 1).trim() : "";
      continue;
    }
    if (/^#PLAYLIST:/i.test(line)) {
      title = line.slice(line.indexOf(":") + 1).trim();
      continue;
    }
    if (line.startsWith("#")) continue;
    let target = line;
    if (/^file:\/\//i.test(target)) {
      try {
        target = decodeURIComponent(new URL(target).pathname);
        if (process.platform === "win32" && /^\/[A-Za-z]:\//.test(target)) target = target.slice(1);
      } catch (err) {
        pendingTitle = "";
        continue;
      }
    } else if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
      // http(s) 等网络流不属于本地文件歌单。
      pendingTitle = "";
      continue;
    }
    const song = localSongFromPath(path.isAbsolute(target) ? target : path.resolve(dir, target), pendingTitle);
    pendingTitle = "";
    if (!song || seen.has(song.cid)) continue;
    seen.add(song.cid);
    songs.push(song);
  }
  return {
    title: title || path.basename(filePath, path.extname(filePath)) || "本地歌单",
    source: null,
    songs: songs,
  };
}

function resolveRelativeLocalSongs(data, dir) {
  const lists = [];
  if (data && Array.isArray(data.favorites)) lists.push(...data.favorites);
  else if (data && Array.isArray(data.playlists)) lists.push(...data.playlists);
  else if (Array.isArray(data)) lists.push(...data);
  else if (data && typeof data === "object") lists.push(data);
  for (const list of lists) {
    if (!list || typeof list !== "object") continue;
    const songs = Array.isArray(list.songs) ? list.songs : Array.isArray(list.songList) ? list.songList : null;
    if (!songs) continue;
    for (const song of songs) {
      if (!song || typeof song !== "object") continue;
      if (song.kind !== "local" && song.mediaType !== "local" && song.type !== "local") continue;
      const p = String(song.path || song.localPath || song.file || "").trim();
      if (p && !path.isAbsolute(p)) song.path = path.resolve(dir, p);
    }
  }
}

function scanLocalAudioFolder(dir, options) {
  const maxFiles = (options && options.maxFiles) || 5000;
  const root = path.resolve(String(dir || ""));
  const songs = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (err) {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (typeof entry.isSymbolicLink === "function" && entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const song = localSongFromPath(full);
        if (!song) continue;
        songs.push(song);
        if (songs.length > maxFiles) {
          return { songs: songs.slice(0, maxFiles), truncated: true };
        }
      }
    }
  }
  songs.sort((a, b) => {
    const byName = String(a.fileName || "").localeCompare(String(b.fileName || ""), "zh-Hans-CN", {
      numeric: true, sensitivity: "base",
    });
    return byName || String(a.path || "").localeCompare(String(b.path || ""));
  });
  return { songs, truncated: false };
}

module.exports = {
  LOCAL_AUDIO_EXTS,
  localSongFromPath,
  parseM3uLocalPlaylist,
  resolveRelativeLocalSongs,
  scanLocalAudioFolder,
};

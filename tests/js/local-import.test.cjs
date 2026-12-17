const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
  const {
  localSongFromPath,
  parseM3uLocalPlaylist,
  resolveRelativeLocalSongs,
  scanLocalAudioFolder,
} = require("../../player/local-import.js");

test("localSongFromPath builds a stable local song and splits Artist - Title", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dafeiyu-local-import-"));
  try {
    const file = path.join(dir, "歌手A - 歌名B.flac");
    fs.writeFileSync(file, "fake audio bytes");
    const song = localSongFromPath(file);
    assert.equal(song.kind, "local");
    assert.equal(song.bvid, "");
    assert.equal(song.path, file);
    assert.equal(song.fileName, "歌手A - 歌名B.flac");
    assert.equal(song.name, "歌名B");
    assert.equal(song.singer, "歌手A");
    assert.equal(song.fileSize, 16);
    assert.match(song.cid, /^local-[0-9a-f]{20}$/);
    assert.equal(localSongFromPath(file).cid, song.cid);
    assert.equal(localSongFromPath(path.join(dir, "missing.mp3")), null);
    fs.writeFileSync(path.join(dir, "notes.txt"), "not audio");
    assert.equal(localSongFromPath(path.join(dir, "notes.txt")), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("parseM3uLocalPlaylist resolves relative files, uses EXTINF and skips URLs/text", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dafeiyu-m3u-"));
  try {
    fs.writeFileSync(path.join(dir, "one.mp3"), "one");
    fs.writeFileSync(path.join(dir, "two.m4a"), "two");
    fs.writeFileSync(path.join(dir, "notes.txt"), "notes");
    const m3u = [
      "#EXTM3U",
      "#PLAYLIST:测试本地歌单",
      "#EXTINF:180,歌手甲 - 第一首",
      "one.mp3",
      "#EXTINF:200,第二首",
      "two.m4a",
      "https://example.com/stream.mp3",
      "notes.txt",
      "missing.mp3",
      "one.mp3",
      "#EXTINF:100,歌手乙 - 第三首",
      "two.m4a",
    ].join("\n");
    const playlist = parseM3uLocalPlaylist(path.join(dir, "测试.m3u8"), m3u);
    assert.equal(playlist.title, "测试本地歌单");
    assert.equal(playlist.source, null);
    assert.equal(playlist.songs.length, 2);
    assert.deepEqual(playlist.songs.map((s) => s.name), ["第一首", "第二首"]);
    assert.deepEqual(playlist.songs.map((s) => s.singer), ["歌手甲", "本地文件"]);
    assert.ok(playlist.songs.every((s) => s.kind === "local" && s.path.startsWith(dir)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveRelativeLocalSongs resolves relative local paths but leaves online songs alone", () => {
  const data = {
    favorites: [
      {
        title: "p",
        songs: [
          { kind: "local", path: "music/a.mp3" },
          { kind: "local", path: "/absolute/a.mp3" },
          { cid: "1", bvid: "BV1test", path: "ignored" },
        ],
      },
    ],
  };
  const base = path.resolve("/playlists");
  resolveRelativeLocalSongs(data, base);
  assert.equal(data.favorites[0].songs[0].path, path.resolve(base, "music/a.mp3"));
  assert.equal(data.favorites[0].songs[1].path, "/absolute/a.mp3");
  assert.equal(data.favorites[0].songs[2].path, "ignored");
});

test("scanLocalAudioFolder recursively collects audio files and skips hidden/text files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dafeiyu-folder-"));
  try {
    fs.writeFileSync(path.join(dir, "b.flac"), "b");
    fs.writeFileSync(path.join(dir, "a.mp3"), "a");
    fs.writeFileSync(path.join(dir, ".hidden.mp3"), "hidden");
    fs.writeFileSync(path.join(dir, "notes.txt"), "text");
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, "sub", "c.m4a"), "c");
    fs.mkdirSync(path.join(dir, ".secret"));
    fs.writeFileSync(path.join(dir, ".secret", "d.mp3"), "d");
    const result = scanLocalAudioFolder(dir);
    assert.equal(result.truncated, false);
    assert.deepEqual(Array.from(result.songs).map((s) => s.fileName).sort(), ["a.mp3", "b.flac", "c.m4a"]);
    assert.ok(result.songs.every((s) => s.kind === "local" && s.path.startsWith(dir)));
    const limited = scanLocalAudioFolder(dir, { maxFiles: 1 });
    assert.equal(limited.truncated, true);
    assert.equal(limited.songs.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

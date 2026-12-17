"use strict";

// 歌单「刷新来源」的源校验、旧歌曲复用和合并逻辑。
// 这个文件不依赖 Electron 或网络，方便在 Node 里直接做单元测试。

function normalizeStoredPlaylistSource(source) {
  if (!source || typeof source !== "object") return null;
  const type = String(source.type || "");
  if (type === "bvid" && /^BV[0-9A-Za-z]+$/i.test(String(source.bvid || ""))) {
    return { type: "bvid", bvid: String(source.bvid) };
  }
  if (type === "fav" && /^\d+$/.test(String(source.mid || ""))) {
    return { type: "fav", mid: String(source.mid) };
  }
  if (
    ["collection", "series", "season"].includes(type) &&
    /^\d+$/.test(String(source.mid || "")) &&
    /^\d+$/.test(String(source.sid || ""))
  ) {
    return {
      type: type === "series" ? "series" : "collection",
      mid: String(source.mid),
      sid: String(source.sid),
    };
  }
  return null;
}

function groupOldSongsByBvid(oldSongs) {
  const grouped = new Map();
  for (const raw of Array.isArray(oldSongs) ? oldSongs : []) {
    if (!raw || typeof raw !== "object") continue;
    const bvid = String(raw.bvid || "");
    if (!bvid) continue;
    if (!grouped.has(bvid)) grouped.set(bvid, []);
    grouped.get(bvid).push(Object.assign({}, raw));
  }
  return grouped;
}

/**
 * 按保存的来源刷新歌单。
 *
 * 来源里的视频顺序就是新歌单顺序；已有 bvid 直接复用旧记录（保留重命名、
 * 自定义名称和分P），只为新增 bvid 调用 resolveSongs；单个视频失败时跳过。
 *
 * @param rawSource 歌单里保存的 source 对象
 * @param oldSongs 当前歌单的旧歌曲
 * @param deps { fetchFavIds, fetchSeriesIds, fetchSeasonIds, resolveSongs, progress, limit }
 */
async function refreshPlaylistFromSource(rawSource, oldSongs, deps) {
  const d = deps || {};
  const src = normalizeStoredPlaylistSource(rawSource);
  if (!src) throw new Error("这个歌单没有可刷新的原始来源");
  const progress = typeof d.progress === "function" ? d.progress : () => {};

  let bvids = [];
  if (src.type === "bvid") {
    bvids = [src.bvid];
  } else if (src.type === "fav") {
    if (typeof d.fetchFavIds !== "function") throw new Error("缺少收藏夹读取器");
    bvids = await d.fetchFavIds(src.mid, progress);
  } else if (src.type === "series") {
    if (typeof d.fetchSeriesIds !== "function") throw new Error("缺少 Series 读取器");
    bvids = await d.fetchSeriesIds(src.mid, src.sid);
  } else if (src.type === "collection") {
    if (typeof d.fetchSeasonIds !== "function") throw new Error("缺少合集读取器");
    bvids = await d.fetchSeasonIds(src.mid, src.sid);
  }
  bvids = Array.from(new Set((Array.isArray(bvids) ? bvids : []).map(String).filter(Boolean)));
  if (!bvids.length) throw new Error("这个来源里没有可用的视频");

  const oldByBvid = groupOldSongsByBvid(oldSongs);
  const results = new Array(bvids.length);
  const failed = [];
  let done = 0;
  let next = 0;
  progress({ phase: "resolve", done: 0, total: bvids.length, failed: 0 });

  async function worker() {
    for (;;) {
      const index = next++;
      if (index >= bvids.length) return;
      const bvid = bvids[index];
      const reused = oldByBvid.get(bvid);
      if (reused && reused.length) {
        results[index] = reused;
      } else {
        try {
          if (typeof d.resolveSongs !== "function") throw new Error("缺少视频读取器");
          const resolved = await d.resolveSongs(bvid);
          results[index] = Array.isArray(resolved) ? resolved : [];
        } catch (err) {
          failed.push(bvid);
          results[index] = [];
        }
      }
      done++;
      progress({ phase: "resolve", done, total: bvids.length, failed: failed.length });
    }
  }

  const limit = Math.max(1, Math.min(Number(d.limit) || 4, bvids.length));
  await Promise.all(Array.from({ length: limit }, worker));

  const songs = [];
  for (const part of results) {
    if (part && part.length) songs.push(...part);
  }
  if (!songs.length) throw new Error("没有读取到可用的歌曲，已保留原歌单");
  return {
    ok: true,
    source: src,
    songs,
    failed,
    totalVideos: bvids.length,
  };
}

module.exports = {
  normalizeStoredPlaylistSource,
  groupOldSongsByBvid,
  refreshPlaylistFromSource,
};

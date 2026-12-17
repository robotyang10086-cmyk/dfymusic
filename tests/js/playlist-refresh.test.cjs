const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeStoredPlaylistSource,
  groupOldSongsByBvid,
  refreshPlaylistFromSource,
} = require("../../player/playlist-refresh.js");

test("stored playlist source is validated and normalized", () => {
  assert.deepEqual(normalizeStoredPlaylistSource({ type: "fav", mid: 12345 }), {
    type: "fav",
    mid: "12345",
  });
  assert.deepEqual(
    normalizeStoredPlaylistSource({ type: "season", mid: 7, sid: 9 }),
    { type: "collection", mid: "7", sid: "9" }
  );
  assert.deepEqual(
    normalizeStoredPlaylistSource({ type: "series", mid: "7", sid: "9" }),
    { type: "series", mid: "7", sid: "9" }
  );
  assert.deepEqual(
    normalizeStoredPlaylistSource({ type: "bvid", bvid: "BV1i54y1B7Fd" }),
    { type: "bvid", bvid: "BV1i54y1B7Fd" }
  );
  assert.equal(normalizeStoredPlaylistSource({ type: "fav", mid: "not-a-number" }), null);
  assert.equal(normalizeStoredPlaylistSource({ type: "bvid", bvid: "not-bv" }), null);
  assert.equal(normalizeStoredPlaylistSource(null), null);
});

test("old songs are grouped by bvid and cloned", () => {
  const old = [
    { cid: "a", bvid: "BV1", name: "one" },
    { cid: "b", bvid: "BV1", name: "two" },
    { cid: "c", bvid: "", name: "bad" },
  ];
  const grouped = groupOldSongsByBvid(old);
  assert.equal(grouped.get("BV1").length, 2);
  assert.equal(grouped.size, 1);
  assert.notEqual(grouped.get("BV1")[0], old[0]);
});

test("bvid source reuses old songs and does not resolve again", async () => {
  let resolved = 0;
  const old = [
    { cid: "a1", bvid: "BV1abc", name: "Renamed part 1" },
    { cid: "a2", bvid: "BV1abc", name: "Renamed part 2" },
    { cid: "stale", bvid: "BVstale", name: "Removed" },
  ];
  const result = await refreshPlaylistFromSource(
    { type: "bvid", bvid: "BV1abc" },
    old,
    {
      resolveSongs: async () => {
        resolved++;
        return [];
      },
      progress: () => {},
    }
  );
  assert.equal(resolved, 0);
  assert.deepEqual(result.songs.map((song) => song.cid), ["a1", "a2"]);
  assert.equal(result.songs[0].name, "Renamed part 1");
  assert.notEqual(result.songs[0], old[0]);
  assert.deepEqual(result.failed, []);
});

test("refresh follows source order, keeps old songs, resolves new ones and skips failures", async () => {
  const old = [
    { cid: "old1", bvid: "BVold", name: "Kept name 1" },
    { cid: "old2", bvid: "BVold", name: "Kept name 2" },
    { cid: "removed", bvid: "BVremoved", name: "No longer in source" },
  ];
  const calls = [];
  const progressEvents = [];
  const result = await refreshPlaylistFromSource(
    { type: "fav", mid: 123 },
    old,
    {
      fetchFavIds: async (mid, onProgress) => {
        calls.push(["fav", mid]);
        onProgress({ phase: "list", done: 1, total: 1, failed: 0 });
        return ["BVold", "BVnew", "BVfail", "BVold"];
      },
      resolveSongs: async (bvid) => {
        calls.push(["resolve", bvid]);
        if (bvid === "BVfail") throw new Error("video unavailable");
        return [{ cid: "new1", bvid: bvid, name: "New song" }];
      },
      progress: (event) => progressEvents.push(event),
      limit: 1,
    }
  );
  assert.deepEqual(calls, [
    ["fav", "123"],
    ["resolve", "BVnew"],
    ["resolve", "BVfail"],
  ]);
  assert.deepEqual(result.songs.map((song) => song.cid), ["old1", "old2", "new1"]);
  assert.equal(result.songs[0].name, "Kept name 1");
  assert.deepEqual(result.failed, ["BVfail"]);
  assert.equal(result.totalVideos, 3);
  assert.deepEqual(result.source, { type: "fav", mid: "123" });
  assert.ok(
    progressEvents.some(
      (event) => event.phase === "resolve" && event.total === 3 && event.done === 3
    )
  );
});

test("season source uses the collection fetcher", async () => {
  const used = [];
  const result = await refreshPlaylistFromSource(
    { type: "season", mid: 7, sid: 9 },
    [{ cid: "x", bvid: "BVx", name: "x" }],
    {
      fetchSeasonIds: async (mid, sid) => {
        used.push([mid, sid]);
        return ["BVx"];
      },
      progress: () => {},
    }
  );
  assert.deepEqual(used, [["7", "9"]]);
  assert.equal(result.source.type, "collection");
  assert.equal(result.songs.length, 1);
});

test("invalid or unusable sources fail without returning a partial list", async () => {
  await assert.rejects(
    () => refreshPlaylistFromSource({ type: "fav", mid: "bad" }, [], {}),
    /没有可刷新的原始来源/
  );
  await assert.rejects(
    () =>
      refreshPlaylistFromSource(
        { type: "fav", mid: 123 },
        [],
        { fetchFavIds: async () => [], progress: () => {} }
      ),
    /没有可用的视频/
  );
  await assert.rejects(
    () =>
      refreshPlaylistFromSource(
        { type: "bvid", bvid: "BV1abc" },
        [],
        {
          resolveSongs: async () => {
            throw new Error("network down");
          },
          progress: () => {},
        }
      ),
    /已保留原歌单/
  );
});

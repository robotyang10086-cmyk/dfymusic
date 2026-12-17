const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeSeedSelections } = require("../../player/selection-seed.js");

const rec = (cid, extra) => Object.assign({
  cid, bvid: "BV1test" + cid, name: "歌曲" + cid, singer: "歌手",
  source: "qq", songMid: "mid" + cid, label: "歌曲" + cid + " - 歌手",
  offset: 0, offset_src: "manual", disabled: false, has_lrc: true, has_trans: false,
}, extra);

test("fresh install copies every seed record and marks it applied", () => {
  const merged = mergeSeedSelections({
    fresh: true,
    seed: { "cid:1": rec(1), "cid:2": rec(2, { offset: 200 }) },
    now: new Date(2026, 11, 17, 23, 30, 5),
  });
  assert.equal(merged.summary.added, 2);
  assert.equal(Object.keys(merged.data).length, 2);
  assert.deepEqual(Array.from(merged.applied).sort(), ["1", "2"]);
  assert.equal(merged.data["cid:1"].updated_at, "2026-12-17 23:30:05");
  assert.equal(merged.data["cid:2"].offset, 200);
});

test("existing local record wins over the same CID in a newer seed", () => {
  const local = { "cid:1": rec(1, { source: "kugou", songMid: "local-mid", offset: -500 }) };
  const merged = mergeSeedSelections({
    local,
    seed: { "cid:1": rec(1, { source: "qq", songMid: "seed-mid", offset: 999 }), "cid:2": rec(2) },
    applied: ["1"],
  });
  assert.equal(merged.summary.added, 1);
  assert.equal(merged.summary.skipped_existing, 1);
  assert.equal(merged.data["cid:1"].source, "kugou");
  assert.equal(merged.data["cid:1"].songMid, "local-mid");
  assert.equal(merged.data["cid:1"].offset, -500);
  assert.equal(merged.data["cid:2"].cid, "2");
  assert.deepEqual(Array.from(merged.applied).sort(), ["1", "2"]);
});

test("a seed CID once applied is not restored after the user deletes it", () => {
  const local = { "cid:1": rec(1) };
  const merged = mergeSeedSelections({
    local,
    seed: { "cid:1": rec(1), "cid:2": rec(2), "cid:3": rec(3) },
    applied: ["1", "2"],
  });
  assert.equal(merged.summary.skipped_existing, 1);
  assert.equal(merged.summary.skipped_applied, 1);
  assert.equal(merged.summary.added, 1);
  assert.equal(merged.data["cid:2"], undefined);
  assert.equal(merged.data["cid:3"].cid, "3");
});

test("legacy baseline is treated as previously applied during migration", () => {
  const local = { "cid:1": rec(1) };
  const merged = mergeSeedSelections({
    local,
    seed: { "cid:1": rec(1), "cid:2": rec(2), "cid:3": rec(3) },
    applied: ["1", "2"],
  });
  assert.equal(merged.data["cid:2"], undefined);
  assert.equal(merged.summary.skipped_applied, 1);
  assert.equal(merged.summary.added, 1);
  assert.equal(merged.data["cid:3"].cid, "3");
});

test("malformed seed entries are ignored", () => {
  const merged = mergeSeedSelections({
    fresh: true,
    seed: { bad: null, nope: { name: "没有 CID" }, "cid:4": rec(4) },
  });
  assert.equal(merged.summary.added, 1);
  assert.equal(merged.summary.skipped_invalid, 2);
  assert.deepEqual(Object.keys(merged.data), ["cid:4"]);
});

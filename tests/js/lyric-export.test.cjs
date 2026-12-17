const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { safeLyricFileBase, writeLyricFiles } = require("../../player/lyric-export.js");

test("safeLyricFileBase strips characters Windows does not allow in filenames", () => {
  assert.equal(safeLyricFileBase('A:B?C*D"E<F>G|H/I\\J'), "A B C D E F G H I J");
  assert.equal(safeLyricFileBase("  ..  "), "歌词");
  assert.ok(safeLyricFileBase("长".repeat(120)).length <= 90);
});

test("writeLyricFiles writes UTF-8 LRC, skips empty texts and never overwrites", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lyric-export-test-"));
  try {
    fs.writeFileSync(path.join(dir, "Song.lrc"), "old file", "utf8");
    const result = writeLyricFiles(dir, [
      { fileName: "Song.lrc", text: "[00:01.00]第一首" },
      { fileName: "Song.lrc", text: "[00:01.00]第二首" },
      { fileName: "Song.trans.lrc", text: "[00:01.00]翻译" },
      { fileName: "Empty.lrc", text: "  " },
    ]);
    assert.equal(result.saved, 3);
    assert.deepEqual(Array.from(result.files), [
      "Song (2).lrc",
      "Song (3).lrc",
      "Song.trans.lrc",
    ]);
    assert.equal(fs.readFileSync(path.join(dir, "Song.lrc"), "utf8"), "old file");
    assert.equal(fs.readFileSync(path.join(dir, "Song (2).lrc"), "utf8"), "[00:01.00]第一首\n");
    assert.equal(fs.readFileSync(path.join(dir, "Song.trans.lrc"), "utf8"), "[00:01.00]翻译\n");
    assert.equal(result.errors.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("writeLyricFiles rejects a missing output folder", () => {
  assert.throws(
    () => writeLyricFiles(path.join(os.tmpdir(), "missing-lyric-export-folder-xyz"), []),
    /保存文件夹不存在/
  );
});

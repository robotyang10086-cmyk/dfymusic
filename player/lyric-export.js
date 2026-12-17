/* 歌词文件导出：清理文件名、避免覆盖同名文件，并以 UTF-8 写入。 */
const fs = require("fs");
const path = require("path");

function safeLyricFileBase(raw) {
  let base = String(raw || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  if (base.length > 90) base = base.slice(0, 90).trim();
  return base || "歌词";
}

function writeLyricFiles(dir, files) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error("保存文件夹不存在或不可用");
  }
  const used = new Set();
  const savedFiles = [];
  const errors = [];
  for (const file of Array.isArray(files) ? files : []) {
    try {
      const text = String((file && file.text) || "");
      if (!text.trim()) {
        errors.push("空歌词已跳过");
        continue;
      }
      let base = safeLyricFileBase(file && file.fileName);
      base = base.replace(/\.lrc$/i, "").replace(/[. ]+$/g, "").trim() || "歌词";
      let name = base + ".lrc";
      let i = 2;
      while (used.has(name.toLowerCase()) || fs.existsSync(path.join(dir, name))) {
        name = base + " (" + i + ").lrc";
        i++;
      }
      used.add(name.toLowerCase());
      fs.writeFileSync(path.join(dir, name), text.endsWith("\n") ? text : text + "\n", "utf8");
      savedFiles.push(name);
    } catch (err) {
      errors.push(String((err && err.message) || err));
    }
  }
  return { saved: savedFiles.length, files: savedFiles, dir, errors };
}

module.exports = { safeLyricFileBase, writeLyricFiles };

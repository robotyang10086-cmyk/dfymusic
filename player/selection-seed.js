/* 随版本分发的歌词选择记录合并：本地已有记录优先，只补充从未出现过的新 CID。 */

function stampNow(date) {
  const d = date instanceof Date ? date : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return (
    d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " +
    pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds())
  );
}

function mergeSeedSelections(options) {
  const opts = options && typeof options === "object" ? options : {};
  const fresh = !!opts.fresh;
  const local = opts.local && typeof opts.local === "object" && !Array.isArray(opts.local)
    ? opts.local
    : {};
  const seed = opts.seed && typeof opts.seed === "object" && !Array.isArray(opts.seed)
    ? opts.seed
    : {};
  const applied = new Set((Array.isArray(opts.applied) ? opts.applied : []).map(String));
  const data = fresh ? {} : Object.assign({}, local);
  const existingCids = new Set(
    Object.values(data)
      .map((rec) => String((rec && rec.cid) || "").trim())
      .filter(Boolean)
  );
  const summary = { added: 0, skipped_existing: 0, skipped_applied: 0, skipped_invalid: 0 };
  const now = stampNow(opts.now || new Date());

  for (const [key, raw] of Object.entries(seed)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      summary.skipped_invalid++;
      continue;
    }
    let cid = String(raw.cid || "").trim();
    if (!cid && String(key).startsWith("cid:")) cid = String(key).slice(4).trim();
    if (!cid) {
      summary.skipped_invalid++;
      continue;
    }
    if (existingCids.has(cid)) {
      summary.skipped_existing++;
      applied.add(cid);
      continue;
    }
    if (!fresh && applied.has(cid)) {
      // 这个 CID 之前已经随更新提供过；本地没有说明用户删除了它，不再补回。
      summary.skipped_applied++;
      continue;
    }
    const rec = Object.assign({}, raw);
    rec.cid = cid;
    if (!rec.updated_at) rec.updated_at = now;
    data["cid:" + cid] = rec;
    existingCids.add(cid);
    applied.add(cid);
    summary.added++;
  }
  return { data, applied: Array.from(applied), summary };
}

module.exports = { mergeSeedSelections, stampNow };

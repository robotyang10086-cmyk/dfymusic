# -*- coding: utf-8 -*-
"""歌词选择记录：只记「选了哪个源的哪一条」，不保存歌词正文。

表结构：
    {
      "cid:13248674": {
        "cid": "13248674", "bvid": "BV1rs411h7Md",
        "name": "P1", "singer": "阿赫official",
        "source": "qq", "songMid": "003xxxx",
        "label": "P1 - 阿赫official",
        "offset": 0, "offset_src": "manual",
        "disabled": false, "has_trans": false,
        "updated_at": "2026-12-11 16:00:00"
      }
    }

key 优先 cid，其次 bvid，最后 歌名/歌手；同一首歌重复选择时覆盖。
"""
import json
import threading
import time

import runtime_paths

PATH = runtime_paths.LYRICS_DIR / "selections.json"
LOCAL_DIR = runtime_paths.LYRICS_DIR / "local"
_LOCK = threading.Lock()


def local_file_path(rec):
    """本地歌词文件只允许位于 lyrics/local/ 下的纯文件名。"""
    name = str((rec or {}).get("local_file") or "").strip()
    if not name or "/" in name or "\\" in name or ".." in name:
        return None
    return LOCAL_DIR / name


def read_local_lyric(rec):
    path = local_file_path(rec)
    if not path:
        return ""
    try:
        return path.read_text(encoding="utf-8-sig", errors="replace")
    except OSError:
        return ""


def remove_local_file(rec):
    path = local_file_path(rec)
    if not path:
        return
    try:
        path.unlink()
    except OSError:
        pass


def _load():
    try:
        data = json.loads(PATH.read_text(encoding="utf-8") or "{}")
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _save(data):
    PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = PATH.with_name(PATH.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(PATH)


def key_of(cid="", bvid="", name="", singer=""):
    cid = str(cid or "").strip()
    if cid:
        return "cid:" + cid
    bvid = str(bvid or "").strip()
    if bvid:
        return "bv:" + bvid
    return "name:" + ((name or "").strip() + "/" + (singer or "").strip())


def get(cid="", bvid="", name="", singer=""):
    with _LOCK:
        data = _load()
    return data.get(key_of(cid, bvid, name, singer))


def put(rec):
    """写入（覆盖）一条选择记录，返回写入后的记录。"""
    rec = dict(rec)
    rec["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    with _LOCK:
        data = _load()
        data[key_of(rec.get("cid"), rec.get("bvid"),
                    rec.get("name"), rec.get("singer"))] = rec
        _save(data)
    return rec


def _normalize_import_source(value):
    s = str(value or "").strip().lower()
    if s in ("qq", "qqmusic"):
        return "qq"
    if s in ("kugou", "kg"):
        return "kugou"
    if s in ("netease", "163", "wy", "cloudmusic"):
        return "netease"
    return ""


def _clean_import_record(raw):
    if not isinstance(raw, dict):
        return None
    cid = str(raw.get("cid") or "").strip()
    source = _normalize_import_source(raw.get("source"))
    song_mid = str(raw.get("songMid") or "").strip()
    name = str(raw.get("name") or "").strip()[:300]
    if not cid or not song_mid or not name or not source:
        return None
    try:
        offset = int(round(float(raw.get("offset") or 0)))
    except (TypeError, ValueError):
        offset = 0
    offset = max(-3600000, min(3600000, offset))
    label = str(raw.get("label") or "").strip()[:500] or (
        name + (" - " + str(raw.get("singer") or "").strip()
                if str(raw.get("singer") or "").strip() else "")
    )
    return {
        "cid": cid,
        "bvid": str(raw.get("bvid") or "").strip(),
        "name": name,
        "singer": str(raw.get("singer") or "").strip(),
        "source": source,
        "songMid": song_mid,
        "label": label,
        "offset": offset,
        "offset_src": "auto" if str(raw.get("offset_src") or "") == "auto" else "manual",
        "disabled": bool(raw.get("disabled")),
        "has_lrc": bool(raw.get("has_lrc", True)),
        "has_trans": bool(raw.get("has_trans")),
    }


def import_records(records):
    """合并导入的歌词选择记录：按 CID 去重，已有记录优先，不覆盖本地数据。"""
    items = records if isinstance(records, list) else []
    summary = {
        "added": 0, "skipped_existing": 0, "skipped_duplicate": 0,
        "invalid": 0, "total": len(items),
    }
    with _LOCK:
        data = _load()
        existing_cids = {
            str(rec.get("cid") or "").strip()
            for rec in data.values() if isinstance(rec, dict)
        }
        seen = set()
        now = time.strftime("%Y-%m-%d %H:%M:%S")
        for raw in items:
            rec = _clean_import_record(raw)
            if not rec:
                summary["invalid"] += 1
                continue
            cid = rec["cid"]
            if cid in seen:
                summary["skipped_duplicate"] += 1
                continue
            seen.add(cid)
            if cid in existing_cids or key_of(
                rec["cid"], rec.get("bvid"), rec.get("name"), rec.get("singer")
            ) in data:
                summary["skipped_existing"] += 1
                continue
            rec["updated_at"] = now
            data[key_of(rec["cid"])] = rec
            existing_cids.add(cid)
            summary["added"] += 1
        if summary["added"]:
            _save(data)
    return summary


def patch(cid="", bvid="", name="", singer="", **fields):
    """只更新已有记录的若干字段；记录不存在时不创建。"""
    with _LOCK:
        data = _load()
        k = key_of(cid, bvid, name, singer)
        rec = data.get(k)
        if rec is None:
            return None
        rec.update(fields)
        rec["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
        data[k] = rec
        _save(data)
    return rec


def delete(keys):
    removed = 0
    with _LOCK:
        data = _load()
        for k in keys:
            if data.pop(k, None) is not None:
                removed += 1
        _save(data)
    return removed


def all_items():
    """[(key, record)]，按歌名排序。"""
    with _LOCK:
        data = _load()
    return sorted(data.items(), key=lambda kv: (str(kv[1].get("name") or ""),
                                                str(kv[1].get("singer") or "")))


def _legacy_song_mid(meta):
    """旧 json 里 mid 可能叫 songMid，也可能藏在 id（"qq:xxxx"）里。"""
    mid = str(meta.get("songMid") or "").strip()
    if mid:
        return mid
    rid = str(meta.get("id") or "").strip()
    if rid.startswith("qq:"):
        return rid[3:]
    return ""


def migrate_legacy():
    """从旧 lyrics/<base>.json 迁成选择记录（幂等，不改旧文件）。

    能拿到 QQ songMid 的记录下次可重新拉歌词；拿不到就用 legacy 字段
    指向旧 lrc/trans 做兜底。"""
    added = 0
    try:
        files = sorted(runtime_paths.LYRICS_DIR.glob("*.json"))
    except OSError:
        return 0
    with _LOCK:
        data = _load()
        for path in files:
            if path.name == PATH.name:
                continue
            try:
                meta = json.loads(path.read_text(encoding="utf-8", errors="ignore") or "{}")
            except (OSError, ValueError):
                continue
            if not isinstance(meta, dict):
                continue
            source = str(meta.get("source") or meta.get("src") or "")
            mid = _legacy_song_mid(meta)
            name = str(meta.get("name") or path.stem)
            singer = str(meta.get("singer") or "")
            cid = str(meta.get("cid") or "")
            bvid = str(meta.get("bvid") or "")
            video = str(meta.get("video") or "")
            if not bvid and video.upper().startswith("BV"):
                bvid = video
            elif not cid and video and not video.upper().startswith("BV"):
                cid = video
            key = key_of(cid, bvid, name, singer)
            lrc_path = path.with_suffix(".lrc")
            trans_path = path.with_suffix(".trans")
            has_lrc = lrc_path.exists() and lrc_path.stat().st_size > 0
            has_trans = trans_path.exists() and trans_path.stat().st_size > 0
            if mid:
                has_lrc = True          # 有 mid 就能重新拉，选它才有意义
            if not mid and not has_lrc and not has_trans:
                continue                # 只有 cid 的空壳文件，导入进来也没法用
            if key in data:
                if not data[key].get("legacy"):
                    data[key]["legacy"] = path.stem
                    added += 1
                continue
            try:
                mtime = path.stat().st_mtime
            except OSError:
                mtime = 0
            data[key] = {
                "cid": cid, "bvid": bvid,
                "name": name, "singer": singer,
                "source": source or "qq", "songMid": mid,
                "label": name + (" - " + singer if singer else ""),
                "offset": int(float(meta.get("offset") or 0)),
                "offset_src": str(meta.get("offset_src") or "manual"),
                "disabled": bool(meta.get("disabled")),
                "has_lrc": has_lrc, "has_trans": has_trans,
                "legacy": path.stem,
                "updated_at": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(mtime)) if mtime else "",
            }
            added += 1
        if added:
            _save(data)
    return added

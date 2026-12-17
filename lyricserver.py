"""本机 WebSocket 服务端：接收电梓播放器（扩展或 Electron 播放器）推送的播放状态。

协议（客户端 <-> 桌面端）：
  客户端 -> 服务端：播放状态对象（无 type 字段）、search / fetch_lyric /
                    get_selection / get_offset / save_mapping / save_local_lyric / set_offset /
                    list_songs / recalc_offset / clear_lyric /
                    list_selections / update_selection / delete_selections / import_selections
  服务端 -> 客户端：search_result / lyric_data / selection / offset /
                    offset_set / save_done / clear_done / offset_result /
                    selections / selection_updated / selection_deleted / selections_imported /
                    local_lyric_done / songs

客户端来源允许扩展页（chrome-extension://）、旧播放页（music.163.com）和
Electron 播放器（file:// / null / http://127.0.0.1:端口）。

歌单数据统一放在 lyrics/<safe_name>.lrc/.trans/.json，json 字段见 README。
"""
import base64
import hashlib
import json
import pathlib
import struct
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import lyric_finder
import selection_store
import runtime_paths

BASE = pathlib.Path(__file__).resolve().parent
LYRICS_DIR = runtime_paths.LYRICS_DIR
MAX_FRAME = 2 * 1024 * 1024
ALLOWED_ORIGINS = {"", "https://music.163.com", "http://music.163.com",
                   "file://", "null"}


def _origin_ok(origin):
    """播放页、扩展页和新的 Electron 播放器都允许。

    新播放器从本地文件加载（origin 为 file:// 或 null），或本地 HTTP 页面
    （http://127.0.0.1:端口 / http://localhost:端口）。
    """
    if origin in ALLOWED_ORIGINS:
        return True
    if origin.startswith("http://127.0.0.1:") or origin.startswith("http://localhost:"):
        return True
    return origin.startswith("chrome-extension://")

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def _split_label(label):
    text = (label or "").strip()
    if ". " in text:
        text = text.split(". ", 1)[1]
    if " / " in text:
        name, singer = text.split(" / ", 1)
    else:
        name, singer = text, ""
    return name.strip(), singer.strip()


def _read_meta(path):
    try:
        return json.loads(path.read_text(encoding="utf-8")) or {}
    except (OSError, ValueError):
        return {}


def _iter_saved():
    """遍历 lyrics/*.json，返回 (path, meta)。

    lyrics 目录里还有大量 .enhanced.lrc（没有 json），跳过。
    """
    try:
        paths = sorted(LYRICS_DIR.glob("*.json"))
    except OSError:
        return
    for path in paths:
        meta = _read_meta(path)
        if meta:
            yield path, meta


def _find_meta(name="", cid=""):
    """按 cid（meta.cid / 旧 mapping_cid / 旧 video）或歌名找 json。"""
    cid = str(cid or "").strip()
    if cid:
        for path, meta in _iter_saved():
            if cid in (str(meta.get("cid") or ""),
                       str(meta.get("mapping_cid") or ""),
                       str(meta.get("video") or "")):
                return path, meta
    for cand in (lyric_finder.clean_title(name), name):
        if not cand:
            continue
        path = LYRICS_DIR / (lyric_finder.safe_name(cand) + ".json")
        if path.exists():
            return path, _read_meta(path)
    return None, None


def _read_offset_file(name="", cid=""):
    path, meta = _find_meta(name, cid)
    if path is None:
        return 0
    try:
        return int(float(meta.get("offset") or 0))
    except (TypeError, ValueError):
        return 0


def _norm(text):
    """比较用的归一化：去符号、去空格、小写。"""
    return "".join(ch for ch in str(text or "").lower() if ch.isalnum())


def _local_hits(keyword, limit=10):
    """在歌词库里找与关键词对得上的已存歌词。

    命中就直接返回，不再等网络请求，保证搜索框里是秒出。
    """
    kw = _norm(keyword)
    if not kw:
        return []
    out = []
    for path, meta in _iter_saved():
        name = lyric_finder.clean_title(str(meta.get("name") or path.stem)) or path.stem
        singer = str(meta.get("singer") or "")
        target = _norm(name) + _norm(singer)
        if not target:
            continue
        if kw in target or (len(target) >= 2 and target in kw):
            out.append({
                "id": "local:" + path.stem,
                "name": name,
                "singer": singer,
                "source": "local",
            })
            if len(out) >= limit:
                break
    return out


def _read_local_lyric(base):
    """读 lyrics 下按文件名存的歌词，返回 (lrc, trans)。"""
    base = str(base or "")
    if not base:
        return "", ""
    try:
        lrc_path = LYRICS_DIR / (base + ".lrc")
        if not lrc_path.exists() or lrc_path.stat().st_size == 0:
            return "", ""
        lrc = lrc_path.read_text(encoding="utf-8", errors="ignore")
        trans = ""
        trans_path = LYRICS_DIR / (base + ".trans")
        if trans_path.exists():
            trans = trans_path.read_text(encoding="utf-8", errors="ignore")
        return lrc, trans
    except OSError:
        return "", ""


_SEARCH_CACHE = {}
_SEARCH_TTL = 60.0


def _cached_search(keyword, limit, source):
    """同一关键词 60 秒内复用网络结果，避免切来切去反复等。"""
    key = (keyword, limit, source)
    now = time.time()
    hit = _SEARCH_CACHE.get(key)
    if hit and now - hit[0] < _SEARCH_TTL:
        return hit[1]
    rows = lyric_finder.search(keyword, limit=limit, source=source)
    if len(_SEARCH_CACHE) > 128:
        _SEARCH_CACHE.clear()
    _SEARCH_CACHE[key] = (now, rows)
    return rows


def _recv_exact(sock, n):
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("closed")
        buf.extend(chunk)
    return bytes(buf)


def _read_frame(sock):
    b1, b2 = _recv_exact(sock, 2)
    opcode = b1 & 0x0F
    masked = b2 & 0x80
    length = b2 & 0x7F
    if length == 126:
        length = struct.unpack(">H", _recv_exact(sock, 2))[0]
    elif length == 127:
        length = struct.unpack(">Q", _recv_exact(sock, 8))[0]
    if length > MAX_FRAME:
        raise ConnectionError("frame too large: %d" % length)
    mask = _recv_exact(sock, 4) if masked else b"\x00" * 4
    payload = bytearray(_recv_exact(sock, length))
    if masked:
        for i in range(len(payload)):
            payload[i] ^= mask[i % 4]
    return opcode, bytes(payload)


def _send_frame(sock, opcode, data):
    header = bytes([0x80 | opcode])
    n = len(data)
    if n < 126:
        header += bytes([n])
    elif n < 65536:
        header += bytes([126]) + struct.pack(">H", n)
    else:
        header += bytes([127]) + struct.pack(">Q", n)
    sock.sendall(header + data)


class _Handler(BaseHTTPRequestHandler):
    server_version = "AzusaLyric/2.0"

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        if self.headers.get("Upgrade", "").lower() != "websocket":
            self.send_response(404)
            self.end_headers()
            return
        origin = (self.headers.get("Origin") or "").strip()
        if not _origin_ok(origin):
            self.send_response(403)
            self.end_headers()
            return
        key = self.headers.get("Sec-WebSocket-Key", "")
        accept = base64.b64encode(
            hashlib.sha1((key + GUID).encode("ascii")).digest()
        ).decode("ascii")
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.wfile.flush()

        store = self.server.store
        sock = self.connection
        store._add_client(sock)
        try:
            while True:
                opcode, payload = _read_frame(sock)
                if opcode == 8:
                    break
                if opcode == 9:
                    store.send(sock, 10, payload)
                    continue
                if opcode != 1:
                    continue
                try:
                    msg = json.loads(payload.decode("utf-8"))
                except Exception:
                    continue
                if not isinstance(msg, dict):
                    continue
                kind = msg.get("type")
                if kind == "search":
                    threading.Thread(target=self._do_search,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "fetch_lyric":
                    threading.Thread(target=self._do_fetch,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "get_selection":
                    threading.Thread(target=self._do_get_selection,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "list_selections":
                    threading.Thread(target=self._do_list_selections,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "update_selection":
                    threading.Thread(target=self._do_update_selection,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "delete_selections":
                    threading.Thread(target=self._do_delete_selections,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "import_selections":
                    threading.Thread(target=self._do_import_selections,
                                     args=(sock, msg), daemon=True).start()
                elif kind in ("list_songs", "songs"):
                    store.broadcast(msg)
                elif kind == "get_offset":
                    offset = 0
                    rec = selection_store.get(
                        cid=str(msg.get("cid") or ""),
                        name=str(msg.get("name") or ""))
                    if rec is not None:
                        try:
                            offset = int(float(rec.get("offset") or 0))
                        except (TypeError, ValueError):
                            offset = 0
                    else:
                        offset = _read_offset_file(
                            str(msg.get("name") or ""), str(msg.get("cid") or ""))
                    store.send(sock, 1, json.dumps({
                        "type": "offset",
                        "offset": offset,
                        "nonce": msg.get("nonce", ""),
                    }, ensure_ascii=False).encode("utf-8"))
                elif kind == "save_mapping":
                    threading.Thread(target=self._do_save_mapping,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "save_local_lyric":
                    threading.Thread(target=self._do_save_local_lyric,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "set_offset":
                    threading.Thread(target=self._do_set_offset,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "recalc_offset":
                    threading.Thread(target=self._do_recalc_offset,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "clear_lyric":
                    threading.Thread(target=self._do_clear_lyric,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "kw_debug":
                    try:
                        print("[kw]", msg.get("cid"), "want=%r box=%r" %
                              (msg.get("want"), msg.get("box")), flush=True)
                    except Exception:
                        pass
                elif kind == "video_meta":
                    threading.Thread(target=self._do_video_meta,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "bili_search":
                    threading.Thread(target=self._do_bili_search,
                                     args=(sock, msg), daemon=True).start()
                elif kind == "live_lyric":
                    threading.Thread(target=self._do_live_lyric,
                                     args=(sock, msg), daemon=True).start()
                else:
                    store.update(msg)
        except Exception:
            pass
        finally:
            store._remove_client(sock)
            try:
                sock.close()
            except Exception:
                pass

    # ---------- 扩展发来的请求 ----------
    def _do_search(self, sock, msg):
        kw = str(msg.get("q") or "").strip()
        title = str(msg.get("name") or "").strip()
        singer = str(msg.get("singer") or "").strip()
        nonce = msg.get("nonce")
        want_trans = bool(msg.get("with_trans"))
        if not kw:
            return
        try:
            # 只用网络源（QQ / 酷狗 / 网易云）：本地歌词源已弃用。
            # 综合搜索时给每个来源留配额，避免 QQ 和酷狗把 20 条占满、网易云永远排不上。
            src = str(msg.get("source") or "all")
            rows = _cached_search(kw, 20, src)
            if src == "all":
                buckets = {"qq": [], "kugou": [], "netease": []}
                for h in rows:
                    name = str((h or {}).get("source") or "")
                    if name in buckets:
                        buckets[name].append(h)
                hits = buckets["qq"][:10] + buckets["kugou"][:5] + buckets["netease"][:5]
            else:
                hits = rows[:20]
            hits = lyric_finder.rank_hits(hits, kw, title, singer)
            if want_trans and hits:
                top = hits[:3]
                flags = {}
                pool = ThreadPoolExecutor(max_workers=6)
                try:
                    futures = {pool.submit(self._has_trans, h): i for i, h in enumerate(top)}
                    try:
                        for fut in as_completed(futures, timeout=2.8):
                            idx = futures[fut]
                            try:
                                flags[idx] = fut.result()
                            except Exception:
                                flags[idx] = False
                    except Exception:
                        pass
                finally:
                    pool.shutdown(wait=False)
                for idx, hit in enumerate(top):
                    if flags.get(idx):
                        hit["has_trans"] = True
            rows = [{"id": h["id"], "name": h["name"], "singer": h.get("singer", ""),
                     "has_trans": bool(h.get("has_trans"))}
                    for h in hits]
            reply = {"type": "search_result", "nonce": nonce, "q": kw, "hits": rows}
        except Exception as exc:
            reply = {"type": "search_result", "nonce": nonce, "q": kw,
                     "hits": [], "error": str(exc)}
        try:
            self.server.store.send(sock, 1, json.dumps(reply, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _has_trans(self, hit):
        try:
            _lrc, trans = lyric_finder.lyric(hit["id"], hit.get("name", ""), hit.get("singer", ""))
            return bool((trans or "").strip())
        except Exception:
            return False

    def _do_fetch(self, sock, msg):
        sid = str(msg.get("id") or "")
        nonce = msg.get("nonce")
        name = str(msg.get("name") or "")
        singer = str(msg.get("singer") or "")
        word_lines = []
        try:
            if sid.startswith("local:"):
                lrc, trans = _read_local_lyric(sid[6:])
            else:
                lrc, trans = lyric_finder.lyric(sid, name, singer)
                if msg.get("with_words"):
                    word_lines = lyric_finder.word_lines_for(sid)
        except Exception:
            lrc, trans = "", ""
        reply = {"type": "lyric_data", "nonce": nonce, "id": sid,
                 "lrc": lrc or "", "trans": trans or "",
                 "word_lines": word_lines}
        try:
            self.server.store.send(sock, 1, json.dumps(reply, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_get_selection(self, sock, msg):
        """新播放器查询某首歌当前选中的歌词：返回选择记录和歌词正文。"""
        cid = str(msg.get("cid") or "").strip()
        name = str(msg.get("name") or "").strip()
        singer = str(msg.get("singer") or "").strip()
        nonce = msg.get("nonce")
        rec = None
        if cid or name:
            rec = selection_store.get(cid=cid, name=name, singer=singer)
        lrc, trans = "", ""
        if rec:
            if str(rec.get("source") or "") == "local":
                lrc = selection_store.read_local_lyric(rec)
                trans = ""
            else:
                sid = lyric_finder.song_id(rec.get("source"), rec.get("songMid"))
                if sid:
                    try:
                        lrc, trans = lyric_finder.lyric(
                            sid, str(rec.get("name") or name),
                            str(rec.get("singer") or singer))
                    except Exception:
                        lrc, trans = "", ""
            if (str(rec.get("source") or "") != "local"
                    and not (lrc or "").strip()
                    and str(rec.get("legacy") or "")):
                lrc, trans = _read_local_lyric(str(rec.get("legacy")))
        word_lines = []
        if rec and str(rec.get("source") or "") != "local":
            sid = lyric_finder.song_id(rec.get("source"), rec.get("songMid"))
            if sid:
                try:
                    word_lines = lyric_finder.word_lines_for(sid)
                except Exception:
                    word_lines = []
        reply = {"type": "selection", "nonce": nonce, "cid": cid,
                 "record": rec, "lrc": lrc or "", "trans": trans or "",
                 "word_lines": word_lines}
        try:
            self.server.store.send(sock, 1, json.dumps(
                reply, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_import_selections(self, sock, msg):
        """合并导入歌词选择记录：只加本地没有的 CID，不覆盖已有选择。"""
        nonce = msg.get("nonce")
        try:
            summary = selection_store.import_records(msg.get("records"))
            reply = {"type": "selections_imported", "nonce": nonce, "ok": True, "summary": summary}
        except Exception as exc:
            reply = {"type": "selections_imported", "nonce": nonce, "ok": False,
                     "error": str(exc)[:160]}
        try:
            self.server.store.send(sock, 1, json.dumps(reply, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_list_selections(self, sock, msg):
        """设置页的歌词选择记录列表。"""
        items = []
        try:
            for key, rec in selection_store.all_items():
                row = dict(rec)
                row["key"] = key
                items.append(row)
        except Exception:
            items = []
        try:
            self.server.store.send(sock, 1, json.dumps({
                "type": "selections", "nonce": msg.get("nonce"),
                "items": items,
            }, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_update_selection(self, sock, msg):
        """编辑选择记录的歌名/歌手；cid 不变时 key 不变。"""
        key = str(msg.get("key") or "")
        name = str(msg.get("name") or "").strip()
        singer = str(msg.get("singer") or "").strip()
        nonce = msg.get("nonce")

        def reply(ok, error="", item=None):
            try:
                self.server.store.send(sock, 1, json.dumps({
                    "type": "selection_updated", "nonce": nonce,
                    "ok": bool(ok), "error": error, "item": item,
                }, ensure_ascii=False).encode("utf-8"))
            except Exception:
                pass

        if not key or not name:
            reply(False, "歌名不能为空")
            return
        rec = None
        try:
            for k, r in selection_store.all_items():
                if k == key:
                    rec = dict(r)
                    break
        except Exception:
            rec = None
        if rec is None:
            reply(False, "找不到这条选择记录")
            return
        try:
            selection_store.delete([key])
            rec["name"] = name
            rec["singer"] = singer
            rec["label"] = name + (" - " + singer if singer else "")
            new_rec = selection_store.put(rec)
            new_key = selection_store.key_of(new_rec.get("cid"),
                                             new_rec.get("bvid"),
                                             new_rec.get("name"),
                                             new_rec.get("singer"))
            out = dict(new_rec)
            out["key"] = new_key
            reply(True, "", out)
        except OSError as exc:
            reply(False, "保存失败：" + str(exc)[:60])

    def _do_delete_selections(self, sock, msg):
        keys = msg.get("keys")
        if not isinstance(keys, list):
            keys = []
        keys = [str(k) for k in keys if k]
        removed = 0
        try:
            local_records = [
                rec for key, rec in selection_store.all_items()
                if key in keys and str(rec.get("source") or "") == "local"
            ]
            removed = selection_store.delete(keys)
            for rec in local_records:
                selection_store.remove_local_file(rec)
            error = ""
        except OSError as exc:
            error = "删除失败：" + str(exc)[:60]
        try:
            self.server.store.send(sock, 1, json.dumps({
                "type": "selection_deleted", "nonce": msg.get("nonce"),
                "removed": removed, "error": error,
            }, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_set_offset(self, sock, msg):
        """偏移写进选择记录（有记录时）并广播给所有已连接的播放器页。"""
        cid = str(msg.get("cid") or "").strip()
        name = str(msg.get("name") or "").strip()
        try:
            off = int(float(msg.get("offset") or 0))
        except (TypeError, ValueError):
            off = 0
        src = str(msg.get("src") or "").strip() or "manual"
        saved = selection_store.patch(cid=cid, name=name,
                                      offset=off, offset_src=src)
        if saved is None:
            # 迁移期兼容：还没有选择记录的旧歌，写回旧歌词 json
            path, meta = _find_meta(name, cid)
            if path is not None:
                meta["offset"] = off
                meta["offset_src"] = src
                if cid:
                    meta["cid"] = cid
                meta.pop("video", None)
                meta.pop("mapping_cid", None)
                try:
                    path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
                except OSError:
                    pass
        try:
            self.server.store.broadcast({"type": "offset_set", "cid": cid,
                                         "name": name, "offset": off})
        except Exception:
            pass

    def _do_save_local_lyric(self, sock, msg):
        """保存用户上传的本地 LRC，并把这首歌的选择记录指向该文件。"""
        nonce = msg.get("nonce", "")
        store = self.server.store

        def reply(ok, error="", rec=None):
            payload = {
                "type": "local_lyric_done", "nonce": nonce,
                "ok": bool(ok), "error": error,
            }
            if rec is not None:
                payload["record"] = rec
            try:
                store.send(sock, 1, json.dumps(
                    payload, ensure_ascii=False).encode("utf-8"))
            except Exception:
                pass

        try:
            cid = str(msg.get("cid") or "").strip()
            if not cid:
                reply(False, "没有正在播放的歌曲")
                return
            text = str(msg.get("text") or "").lstrip("\ufeff")
            text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
            if not text:
                reply(False, "歌词文件是空的")
                return
            if len(text.encode("utf-8")) > 1024 * 1024:
                reply(False, "歌词文件太大，请选择 1 MB 以内的 LRC 文件")
                return
            if not lyric_finder.has_time(text):
                reply(False, "没有找到 [mm:ss] 或 [mm:ss.xx] 形式的时间标签，不能作为 LRC 歌词使用")
                return
            raw_name = str(msg.get("fileName") or "").replace("\\", "/").split("/")[-1].strip()
            label = raw_name or "本地歌词.lrc"
            name = str(msg.get("name") or "").strip() or label
            singer = str(msg.get("singer") or "").strip()
            bvid = str(msg.get("bvid") or "").strip()
            safe = "".join(ch for ch in cid
                           if ch.isascii() and (ch.isalnum() or ch in "-_"))[:80]
            if not safe:
                safe = hashlib.sha1(cid.encode("utf-8")).hexdigest()[:20]
            local_file = "local-" + safe + ".lrc"
            selection_store.LOCAL_DIR.mkdir(parents=True, exist_ok=True)
            path = selection_store.LOCAL_DIR / local_file
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_text(text + "\n", encoding="utf-8")
            tmp.replace(path)
            rec = {
                "cid": cid, "bvid": bvid,
                "name": name, "singer": singer,
                "source": "local", "songMid": "", "label": label,
                "offset": 0, "offset_src": "manual",
                "disabled": False, "has_lrc": True, "has_trans": False,
                "local_file": local_file,
            }
            saved = selection_store.put(rec)
            reply(True, rec=saved)
        except OSError as exc:
            reply(False, "保存本地歌词失败：" + str(exc)[:80])
        except Exception as exc:
            reply(False, "保存本地歌词失败：" + str(exc)[:80])

    def _do_save_mapping(self, sock, msg):
        """扩展里选中一条歌词：只记「源+条目」，歌词正文不落盘。"""
        raw_mid = str(msg.get("songMid") or msg.get("songId") or "").strip()
        source = lyric_finder.normalize_source(msg.get("source"))
        mid = raw_mid
        if mid.startswith("qq:"):
            source, mid = "qq", mid[3:]
        elif mid.startswith("kg:"):
            source, mid = "kugou", mid[3:]
        elif mid.startswith("netease:"):
            source, mid = "netease", mid.split(":", 1)[1]
        label = str(msg.get("label") or "")
        cid = str(msg.get("cid") or "")
        bvid = str(msg.get("bvid") or "")
        if not mid:
            return
        if not bvid:
            # 扩展有时拿不到 bvid（收藏夹/分P），从当前播放状态补，免得记录里永远空着
            latest = self.server.store.snapshot() or {}
            if str(latest.get("cid") or "") == cid:
                bvid = str((latest.get("song") or {}).get("bvid") or "")
        name, singer = _split_label(label)
        # 歌名/歌手以原视频为准；歌词候选的歌手可能只是翻唱者，版本对得上但原视频不是他
        video_name = str(msg.get("videoName") or "").strip()
        video_singer = str(msg.get("videoSinger") or "").strip()
        if video_name:
            name = video_name
        if video_singer:
            singer = video_singer
        if not name:
            return
        old = selection_store.get(cid=cid, name=name, singer=singer)
        has_trans = False
        has_lrc = False
        sid = lyric_finder.song_id(source, mid)
        try:
            lrc, trans = lyric_finder.lyric(sid, name, singer)
            has_lrc = bool((lrc or "").strip())
            has_trans = bool((trans or "").strip())
        except Exception:
            pass
        # 选歌词时不再自动计算偏移：默认 0，只有手动改偏移或主动点
        # 「计算歌词偏移 / 重新计算偏移」才会写入 offset。重新选同一个
        # 歌词版本时保留原有偏移，换了候选版本则回到 0。
        old_sid = ""
        if old:
            old_sid = lyric_finder.song_id(old.get("source"), old.get("songMid"))
        same_version = bool(old and old_sid == sid)
        keep_offset = int(float((old or {}).get("offset") or 0)) if same_version else 0
        keep_src = str((old or {}).get("offset_src") or "manual") if same_version else "manual"
        rec = {
            "cid": cid, "bvid": bvid,
            "name": name, "singer": singer,
            "source": source, "songMid": mid, "label": label or name,
            "offset": keep_offset,
            "offset_src": keep_src,
            "disabled": False, "has_lrc": has_lrc, "has_trans": has_trans,
        }
        saved = has_lrc
        try:
            selection_store.put(rec)
            if old and str(old.get("source") or "") == "local":
                selection_store.remove_local_file(old)
        except OSError:
            saved = False
        reply = {"type": "save_done", "nonce": msg.get("nonce"),
                 "cid": cid, "name": name,
                 "has_lrc": saved, "has_trans": has_trans}
        try:
            self.server.store.send(sock, 1, json.dumps(reply, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass
    def _do_bili_search(self, sock, msg):
        """歌单页「搜索歌曲」的后端：B 站视频搜索，并补上每个结果的分P cid。"""
        q = str(msg.get("q") or "").strip()
        nonce = msg.get("nonce", "")
        items = []
        try:
            if q:
                import html
                import re as _re
                import urllib.parse
                import urllib.request
                headers = {
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                                  "AppleWebKit/537.36 Chrome/120 Safari/537.36",
                    "Referer": "https://search.bilibili.com/"}

                def _get(url, referer=None):
                    hd = dict(headers)
                    if referer:
                        hd["Referer"] = referer
                    last = None
                    for attempt in range(2):
                        try:
                            rq = urllib.request.Request(url, headers=hd)
                            with urllib.request.urlopen(rq, timeout=12) as rp:
                                return json.loads(rp.read().decode("utf-8", "ignore"))
                        except Exception as exc:
                            last = exc
                            time.sleep(1.2)   # B 站会短时限流 412，等一秒再试
                    raise last

                url = ("https://api.bilibili.com/x/web-interface/search/type"
                       "?search_type=video&keyword=" +
                       urllib.parse.quote(q) + "&page=1")
                j = _get(url)
                rows = (j.get("data") or {}).get("result") or []
                seen = set()
                for r in rows[:8]:
                    bvid = str(r.get("bvid") or "")
                    if not bvid or bvid in seen:
                        continue
                    seen.add(bvid)
                    title = html.unescape(_re.sub(r"<[^>]+>", "",
                                                  str(r.get("title") or "")))
                    pic = str(r.get("pic") or "")
                    if pic.startswith("//"):
                        pic = "https:" + pic
                    items.append({
                        "bvid": bvid, "cid": "",
                        "title": title,
                        "author": str(r.get("author") or ""),
                        "cover": pic,
                        "duration": str(r.get("duration") or ""),
                    })

                def _fill(it):
                    try:
                        u = ("https://api.bilibili.com/x/web-interface/view?bvid=" +
                             urllib.parse.quote(it["bvid"]))
                        v = _get(u, "https://www.bilibili.com/")
                        d = v.get("data") or {}
                        pages = d.get("pages") or []
                        if pages:
                            it["cid"] = str(pages[0].get("cid") or "")
                    except Exception:
                        pass

                if items:
                    with ThreadPoolExecutor(max_workers=4) as pool:
                        list(pool.map(_fill, items))
                items = [it for it in items if it.get("cid")]
        except Exception:
            items = []
        try:
            self.server.store.send(sock, 1, json.dumps({
                "type": "bili_search", "nonce": nonce, "items": items,
            }, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_video_meta(self, sock, msg):
        """扩展页面直连 B 站接口会被 412，改由服务端代取标题/简介/分P。"""
        bvid = str(msg.get("bvid") or "").strip()
        nonce = msg.get("nonce", "")
        data = None
        try:
            if bvid:
                import urllib.parse
                import urllib.request
                url = ("https://api.bilibili.com/x/web-interface/view?bvid=" +
                       urllib.parse.quote(bvid))
                req = urllib.request.Request(url, headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                                  "AppleWebKit/537.36 Chrome/120 Safari/537.36",
                    "Referer": "https://www.bilibili.com/"})
                with urllib.request.urlopen(req, timeout=12) as resp:
                    j = json.loads(resp.read().decode("utf-8", "ignore"))
                if j.get("code") == 0 and j.get("data"):
                    d = j["data"]
                    pages = d.get("pages") or []
                    data = {
                        "title": d.get("title") or "",
                        "desc": d.get("desc") or "",
                        "parts": [{"cid": str(p.get("cid") or ""),
                                   "part": p.get("part") or ""}
                                  for p in pages[:60]],
                    }
        except Exception:
            data = None
        try:
            self.server.store.send(sock, 1, json.dumps({
                "type": "video_meta", "bvid": bvid,
                "nonce": nonce, "data": data,
            }, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_recalc_offset(self, sock, msg):
        """按当前选择记录重算偏移；算完写回并广播，播放器和桌面端一起换。"""
        nonce = msg.get("nonce", "")
        store = self.server.store

        def _reply(ok, offset=0, error=""):
            try:
                store.send(sock, 1, json.dumps({
                    "type": "offset_result", "nonce": nonce,
                    "ok": bool(ok), "offset": int(offset or 0),
                    "error": error}, ensure_ascii=False).encode("utf-8"))
            except Exception:
                pass

        cid = str(msg.get("cid") or "").strip()
        rec = selection_store.get(cid=cid) if cid else None
        if rec is None:
            _reply(False, error="这首歌还没有选择歌词")
            return
        is_local = str(rec.get("source") or "") == "local"
        if not is_local and not str(rec.get("songMid") or ""):
            _reply(False, error="已选的歌词没有曲目 id，换一条有歌词的版本再算")
            return
        if not str(rec.get("bvid") or "").strip():
            latest = store.snapshot() or {}
            if str(latest.get("cid") or "") == cid:
                bvid = str((latest.get("song") or {}).get("bvid") or "").strip()
                if bvid:
                    selection_store.patch(cid=cid, name=rec.get("name"),
                                          singer=rec.get("singer"), bvid=bvid)
                    rec["bvid"] = bvid
        if not store._auto_lock.acquire(blocking=False):
            _reply(False, error="已经有一个偏移在算，等它算完")
            return
        try:
            import auto_offset
            off = auto_offset.compute_for_rec(dict(rec))
            if off is None:
                _reply(False, error="没算出偏移（识别到的开头和歌词对不上，或音频/歌词版本不一致）")
                return
            off = int(off)
            selection_store.patch(cid=rec.get("cid"), bvid=rec.get("bvid"),
                                  name=rec.get("name"), singer=rec.get("singer"),
                                  offset=off, offset_src="auto")
            store.broadcast({"type": "offset_set", "cid": rec.get("cid") or "",
                             "name": rec.get("name") or "", "offset": off})
            _reply(True, off)
        except Exception as exc:
            _reply(False, error="计算失败：" + str(exc)[:80])
        finally:
            store._auto_lock.release()

    def _do_clear_lyric(self, sock, msg):
        """播放器里选了「不应用歌词」：删掉这首歌的选择记录，窗口随之清空。"""
        cid = str(msg.get("cid") or "").strip()
        if not cid:
            return
        rec = selection_store.get(cid=cid)
        removed = 0
        if rec is not None:
            key = selection_store.key_of(cid, rec.get("bvid"),
                                         rec.get("name"), rec.get("singer"))
            removed = selection_store.delete([key])
            selection_store.remove_local_file(rec)
        self.server.store.broadcast({"type": "offset_set", "cid": cid,
                                     "name": (rec or {}).get("name") or "", "offset": 0})
        try:
            self.server.store.send(sock, 1, json.dumps({
                "type": "clear_done", "nonce": msg.get("nonce"),
                "cid": cid, "removed": removed},
                ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass

    def _do_live_lyric(self, sock, msg):
        """原版面板搜到的歌词只放内存，随播放状态给桌面端，不落盘。"""
        lrc = str(msg.get("lrc") or "")
        if not lyric_finder.has_time(lrc):
            return
        cid = str(msg.get("cid") or "").strip()
        latest = self.server.store.snapshot()
        if cid and str(latest.get("cid") or "") and cid != str(latest.get("cid")):
            return                     # 扩展刚切歌，等它把新状态推上来再收
        name = str(msg.get("name") or "").strip() or str(
            ((latest.get("song") or {}).get("name")) or "").strip()
        singer = str(msg.get("singer") or "").strip()
        bvid = str(msg.get("bvid") or "").strip()
        self.server.store.set_live(cid, lrc, name, singer, bvid)


class LyricServer:
    """后台线程里的 WebSocket 服务端，snapshot() 返回最近一次状态。"""

    def __init__(self, port=8765):
        self.port = port
        self.on_update = None
        self.auto_offset_enabled = True
        self._latest = {}
        self._clients = set()
        self._send_locks = {}
        self._auto_lock = threading.Lock()
        self._live_tried = set()
        self._lock = threading.Lock()
        self._httpd = ThreadingHTTPServer(("127.0.0.1", port), _Handler)
        self._httpd.store = self
        self._httpd.daemon_threads = True
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)

    def start(self):
        try:
            selection_store.migrate_legacy()
        except Exception:
            pass
        self._thread.start()
        return self

    def stop(self):
        try:
            self._httpd.shutdown()
        except Exception:
            pass

    def update(self, state):
        with self._lock:
            self._latest = state
        if self.on_update:
            try:
                self.on_update(state)
            except Exception:
                pass

    def set_live(self, cid, lrc, name="", singer="", bvid=""):
        """原版面板给的歌词只放内存，随状态一起给桌面端，不落盘。"""
        with self._lock:
            self._latest = dict(self._latest)
            self._latest["live_lyric"] = {
                "cid": str(cid or ""), "lrc": lrc or "",
                "name": name or "", "singer": singer or "",
            }
        if self.on_update:
            try:
                self.on_update(self.snapshot())
            except Exception:
                pass
    def snapshot(self):
        with self._lock:
            return dict(self._latest)

    def _add_client(self, sock):
        with self._lock:
            self._clients.add(sock)
            self._send_locks.setdefault(sock, threading.Lock())

    def _remove_client(self, sock):
        with self._lock:
            self._clients.discard(sock)
            self._send_locks.pop(sock, None)
            if not self._clients:
                # 播放器或扩展页面关掉后没有客户端再推状态，清空快照，
                # 桌面歌词窗口随之隐藏，避免停在关掉时的最后一句。
                self._latest = {}

    def send(self, sock, opcode, data):
        """同一 socket 的帧串行发送，避免多个线程交错写坏帧。"""
        with self._lock:
            lock = self._send_locks.get(sock)
            if lock is None:
                lock = threading.Lock()
                self._send_locks[sock] = lock
        with lock:
            _send_frame(sock, opcode, data)

    def broadcast(self, payload):
        """把指令推给所有已连接的扩展页面。"""
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        with self._lock:
            clients = list(self._clients)
        for sock in clients:
            try:
                self.send(sock, 1, data)
            except Exception:
                self._remove_client(sock)

"""歌词搜索：标题清洗 → 酷狗主搜索 → 网易云补翻译。

只依赖标准库，方便直接迁进 main.py。

id 约定：
    酷狗  "kg:<hash>"
    网易云 <int song id>
lyric() 按前缀自动分流。
"""
import base64
import concurrent.futures
import difflib
import html
import json
import re
import ssl
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zlib

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "Chrome/120 Safari/537.36")

_SSL = ssl._create_unverified_context()

# 标题里出现就该丢掉的词
NOISE = {
    "官方mv", "官方", "mv", "完整版", "翻唱", "cover", "live", "现场",
    "4k", "8k", "hd", "1080p", "中字", "中日双语", "双语", "字幕",
    "无损", "hi-res", "动态歌词", "歌词", "纯享", "高音质", "钢琴版",
}

SPLIT_RE = re.compile(r"[丨|｜/／\-—–·・]+")
TRIM = " 　。.、,，!！?？「」『』（）()【】[]…:：;；\"'“”‘’"


def _fetch(url, referer, ctx=None):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": referer})
    return urllib.request.urlopen(req, timeout=5, context=ctx).read().decode("utf-8", "ignore")


def normalize_source(source):
    """把各处叫法统一成 qq / kugou / netease。"""
    s = str(source or "").strip().lower()
    if s in ("", "qq", "qqmusic"):
        return "qq"
    if s in ("kugou", "kg"):
        return "kugou"
    if s in ("netease", "163", "wy", "cloudmusic"):
        return "netease"
    return s


def song_id(source, mid):
    """把选择记录的 source + 原始条目 id 拼成 lyric() 能识别的 id。

    旧记录可能只有 QQ 的 songMid 或带着前缀的 id，这里一并兼容。
    """
    raw = str(mid or "").strip()
    if not raw:
        return ""
    if raw.startswith(("qq:", "kg:")):
        return raw
    if raw.startswith("netease:"):
        return raw.split(":", 1)[1]
    src = normalize_source(source)
    if src == "kugou":
        return "kg:" + raw
    if src == "netease":
        return raw
    # qq 以及无法判断的旧记录按 QQ songMid 处理
    return "qq:" + raw


# ---------------- 网易云 ----------------

def search_netease(keyword, limit=20):
    # /api/search/get/web 现在经常返回 405（操作频繁），改用 cloudsearch；失败再退回 search/get。
    for path in ("/api/cloudsearch/pc", "/api/search/get"):
        url = ("https://music.163.com%s?s=%s&type=1&limit=%d&offset=0"
               % (path, urllib.parse.quote(keyword), limit))
        try:
            data = json.loads(_fetch(url, "https://music.163.com/"))
        except Exception:
            continue
        songs = ((data.get("result") or {}).get("songs")) or []
        if not songs:
            continue
        out = []
        for s in songs:
            artists = s.get("artists") or s.get("ar") or []
            out.append({
                "id": s.get("id"),
                "name": s.get("name") or "",
                "singer": "/".join(a.get("name", "") for a in artists),
                "source": "netease",
            })
        if out:
            return out
    return []


def netease_lyric(song_id):
    url = "https://music.163.com/api/song/lyric?id=%s&lv=1&tv=1" % song_id
    data = json.loads(_fetch(url, "https://music.163.com/"))
    lrc = (data.get("lrc") or {}).get("lyric") or ""
    trans = (data.get("tlyric") or {}).get("lyric") or ""
    return lrc, trans


def netease_translate(name, singer=""):
    """按歌名（可带歌手）去网易云找人工翻译，找不到返回空串。"""
    name = (name or "").strip()
    if not name:
        return ""
    seen = set()
    for kw in filter(None, [name + " " + singer if singer else "", name]):
        if kw in seen:
            continue
        seen.add(kw)
        try:
            hits = search_netease(kw, limit=6)
        except Exception:
            continue
        for s in hits:
            if s["name"].strip() != name:
                continue
            try:
                _, trans = netease_lyric(s["id"])
            except Exception:
                continue
            if trans.strip():
                return trans
    return ""


# ---------------- 酷狗 ----------------

def search_kugou(keyword, limit=20):
    url = ("https://mobilecdn.kugou.com/api/v3/search/song"
           "?format=json&keyword=%s&page=1&pagesize=%d&showtype=1"
           % (urllib.parse.quote(keyword), limit))
    data = json.loads(_fetch(url, "https://www.kugou.com/", ctx=_SSL))
    info = ((data.get("data") or {}).get("info")) or []
    out = []
    for s in info:
        h = s.get("hash") or ""
        if not h:
            continue
        out.append({
            "id": "kg:" + h,
            "hash": h,
            "name": s.get("songname") or "",
            "singer": s.get("singername") or "",
            "source": "kugou",
        })
    return out


def kugou_lyric(song_hash):
    url = ("https://krcs.kugou.com/search?ver=1&man=yes&client=mobi"
           "&keyword=&duration=&hash=%s" % song_hash)
    data = json.loads(_fetch(url, "https://www.kugou.com/", ctx=_SSL))
    cands = data.get("candidates") or []
    if not cands:
        return "", ""
    c = cands[0]
    url2 = ("https://lyrics.kugou.com/download?ver=1&client=pc&id=%s"
            "&accesskey=%s&fmt=lrc&charset=utf8"
            % (c.get("id"), c.get("accesskey")))
    d2 = json.loads(_fetch(url2, "https://www.kugou.com/", ctx=_SSL))
    content = d2.get("content") or ""
    try:
        text = base64.b64decode(content).decode("utf-8", "ignore")
    except Exception:
        text = ""
    return text, ""


# ---------------- QQ 音乐 ----------------

QQ_HDR = {"Referer": "https://y.qq.com/"}


def _fetch_qq(url, timeout=5):
    req = urllib.request.Request(url, headers=dict(QQ_HDR, **{"User-Agent": UA}))
    return urllib.request.urlopen(req, timeout=timeout).read().decode("utf-8", "ignore")


def search_qq(keyword, limit=10):
    """优先用原版歌词面板同款的 smartbox 接口（快），结果太少时再补全量搜索。"""
    out = _search_qq_smartbox(keyword, limit)
    if out:
        return out[:limit]
    try:
        out += _search_qq_soso(keyword, limit)
    except Exception:
        pass
    seen = set()
    rows = []
    for row in out:
        if row["id"] in seen:
            continue
        seen.add(row["id"])
        rows.append(row)
    return rows[:limit]


def _search_qq_smartbox(keyword, limit=10):
    req = urllib.request.Request(
        "https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key="
        + urllib.parse.quote(keyword),
        headers={"Referer": "https://c.y.qq.com/", "User-Agent": UA},
    )
    data = json.loads(urllib.request.urlopen(req, timeout=5).read().decode("utf-8", "ignore"))
    item = (((data.get("data") or {}).get("song") or {}).get("itemlist") or [])
    out = []
    for it in item[:limit]:
        mid = str(it.get("mid") or "")
        name = str(it.get("name") or "")
        if not mid or not name:
            continue
        out.append({
            "id": "qq:" + mid,
            "mid": mid,
            "name": name,
            "singer": str(it.get("singer") or ""),
            "source": "qq",
        })
    return out


def _search_qq_soso(keyword, limit=10):
    url = ("https://c.y.qq.com/soso/fcgi-bin/search_for_qq_cp"
           "?w=%s&format=json&p=1&n=%d&g_tk=5381"
           % (urllib.parse.quote(keyword), limit))
    data = json.loads(_fetch_qq(url))
    songs = ((data.get("data") or {}).get("song") or {}).get("list") or []
    out = []
    for s in songs:
        mid = str(s.get("songmid") or "")
        if not mid or mid == "0":      # mid=0 表示版权受限，取不到词
            continue
        singers = "/".join(x.get("name", "") for x in (s.get("singer") or []))
        out.append({
            "id": "qq:" + mid,
            "mid": mid,
            "name": s.get("songname") or "",
            "singer": singers,
            "source": "qq",
        })
    return out


def qq_lyric(song_mid):
    url = ("https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg"
           "?songmid=%s&format=json&nobase64=1" % song_mid)
    # QQ 歌词接口在晚高峰或连续选歌时可能超过 5 秒才返回，留出更宽的超时。
    data = json.loads(_fetch_qq(url, timeout=10))
    lrc = html.unescape(data.get("lyric") or "")
    trans = html.unescape(data.get("trans") or "")
    return lrc, trans


# ---------------- 逐词歌词 ----------------

_KRC_KEY = bytes([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47,
                  0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69])
_WORD_CACHE = {}
_WORD_CACHE_TTL = 600.0
_QQ_NUM_CACHE = {}


def _make_word_line(start, duration, raw_tokens):
    """把 (文本, 绝对起点ms, 时长ms) 整理成前端直接使用的逐词行。"""
    words = []
    for text, word_start, word_dur in raw_tokens:
        text = str(text or "")
        if not text:
            continue
        word_start = int(word_start)
        word_dur = max(0, int(word_dur or 0))
        words.append({"text": text, "t": word_start,
                      "end": word_start + word_dur})
    while words and not words[0]["text"].strip():
        words.pop(0)
    if words:
        words[0]["text"] = words[0]["text"].lstrip()
        words[-1]["text"] = words[-1]["text"].rstrip()
    words = [w for w in words if w["text"]]
    if not words:
        return None
    line_start = int(start)
    line_end = line_start + max(0, int(duration or 0))
    for i, word in enumerate(words):
        if word["end"] <= word["t"]:
            next_start = (words[i + 1]["t"] if i + 1 < len(words)
                          and words[i + 1]["t"] > word["t"] else word["t"])
            word["end"] = next_start
    text = "".join(w["text"] for w in words)
    if not text.strip():
        return None
    return {
        "t": line_start,
        "end": max(line_end, max(w["end"] for w in words)),
        "text": text,
        "words": words,
    }


def _parse_word_lrc(text, tag_re, relative):
    """解析 [行起点,行时长] + 时间标签 + 文本 的逐词格式。

    KRC 的词时间是相对行起点的偏移；YRC/QRC 的词时间是绝对毫秒。
    """
    out = []
    for raw in str(text or "").replace("\r", "").split("\n"):
        raw = raw.strip()
        m = re.match(r"^\[(\d+),(\d+)\](.*)$", raw)
        if not m:
            continue
        line_start = int(m.group(1))
        line_dur = int(m.group(2))
        body = m.group(3)
        tags = list(tag_re.finditer(body))
        raw_tokens = []
        for i, tag in enumerate(tags):
            token_text = body[tag.end():
                               tags[i + 1].start() if i + 1 < len(tags) else len(body)]
            offset = int(tag.group(1))
            dur = int(tag.group(2))
            raw_tokens.append((token_text,
                               line_start + offset if relative else offset, dur))
        line = _make_word_line(line_start, line_dur, raw_tokens)
        if line:
            out.append(line)
    return out


def _parse_qrc_lrc(text):
    """解析 QRC：文本在前，词时间后缀写成 word(起点,时长)。"""
    out = []
    for raw in str(text or "").replace("\r", "").split("\n"):
        raw = raw.strip()
        m = re.match(r"^\[(\d+),(\d+)\](.*)$", raw)
        if not m:
            continue
        line_start = int(m.group(1))
        line_dur = int(m.group(2))
        body = m.group(3)
        tags = list(re.finditer(r"\((\d+),(\d+)(?:,-?\d+)?\)", body))
        raw_tokens = []
        pos = 0
        for tag in tags:
            raw_tokens.append((body[pos:tag.start()],
                               int(tag.group(1)), int(tag.group(2))))
            pos = tag.end()
        # 极少数行尾还有不带时间的文字，归到整行末尾，按行起点处理。
        tail = body[pos:]
        if tail:
            raw_tokens.append((tail, line_start, 0))
        line = _make_word_line(line_start, line_dur, raw_tokens)
        if line:
            out.append(line)
    return out


def _qrc_content(xml_text):
    """从解密后的 QRC XML 里取出 LyricContent。"""
    # 先按原文本取属性，保留每个歌词行之间的换行；ElementTree 会把属性里的
    # 换行规范成空格，后面的逐行解析就找不到 [起点,时长] 了。
    m = re.search(r'LyricContent="([^"]*)"', xml_text, re.S)
    if m:
        content = html.unescape(m.group(1))
        if re.search(r"\[\d+,\d+\]", content):
            return content
    try:
        root = ET.fromstring(xml_text)
        for el in root.iter():
            content = el.attrib.get("LyricContent")
            if content:
                return content
    except Exception:
        pass
    return ""


def _qq_num_id(song_mid):
    """QQ QRC 接口要数字 songid，搜索结果/选择记录里只有 songmid。"""
    song_mid = str(song_mid or "")
    if not song_mid:
        return ""
    if song_mid in _QQ_NUM_CACHE:
        return _QQ_NUM_CACHE[song_mid]
    num_id = ""
    try:
        url = ("https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg"
               "?songmid=%s&tpl=yqq_song_detail&format=json&inCharset=utf8"
               "&outCharset=utf-8&platform=yqq&needNewCode=0"
               % urllib.parse.quote(song_mid))
        data = json.loads(_fetch_qq(url))
        songs = data.get("data") or []
        if isinstance(songs, list):
            for song in songs:
                if str(song.get("mid") or "") == song_mid:
                    num_id = str(song.get("id") or "")
                    break
            if not num_id and songs:
                num_id = str(songs[0].get("id") or "")
    except Exception:
        num_id = ""
    _QQ_NUM_CACHE[song_mid] = num_id
    return num_id


def _qq_word_lines(song_mid):
    num_id = _qq_num_id(song_mid)
    if not num_id:
        return []
    body = urllib.parse.urlencode({
        "version": "15", "miniversion": "82", "lrctype": "4",
        "musicid": num_id,
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg",
        data=body,
        headers=dict(QQ_HDR, **{"User-Agent": UA,
                               "Content-Type": "application/x-www-form-urlencoded"}))
    xml = urllib.request.urlopen(req, timeout=8).read().decode("utf-8", "ignore")
    m = (re.search(r"<content\b[^>]*>\s*<!\[CDATA\[([0-9A-Fa-f]+)\]\]>", xml, re.S)
         or re.search(r"<!\[CDATA\[([0-9A-Fa-f]{32,})\]\]>", xml, re.S))
    if not m:
        return []
    try:
        from qrc_decode import qrc_decrypt
        plain = qrc_decrypt(m.group(1))
    except Exception:
        return []
    return _parse_qrc_lrc(_qrc_content(plain))


def _netease_word_lines(song_id):
    url = ("https://music.163.com/api/song/lyric/v1?id=%s"
           "&cp=0&lv=0&tv=0&rv=0&kv=0&yv=0&ytv=0&yrv=0" % song_id)
    data = json.loads(_fetch(url, "https://music.163.com/"))
    yrc = data.get("yrc") or {}
    text = yrc.get("lyric") if isinstance(yrc, dict) else yrc
    if not isinstance(text, str) or not text:
        return []
    return _parse_word_lrc(text, re.compile(r"\((\d+),(\d+),(-?\d+)\)"),
                           relative=False)


def _kugou_word_lines(song_hash):
    url = ("https://krcs.kugou.com/search?ver=1&man=yes&client=mobi"
           "&keyword=&duration=&hash=%s" % song_hash)
    data = json.loads(_fetch(url, "https://www.kugou.com/", ctx=_SSL))
    cands = data.get("candidates") or []
    if not cands:
        return []
    c = cands[0]
    url2 = ("https://lyrics.kugou.com/download?ver=1&client=pc&id=%s"
            "&accesskey=%s&fmt=krc&charset=utf8"
            % (c.get("id"), c.get("accesskey")))
    d2 = json.loads(_fetch(url2, "https://www.kugou.com/", ctx=_SSL))
    content = d2.get("content") or ""
    try:
        raw = base64.b64decode(content)
        if raw[:4] == b"krc1":
            raw = raw[4:]
        dec = bytes(b ^ _KRC_KEY[i % 16] for i, b in enumerate(raw))
        text = zlib.decompress(dec).decode("utf-8-sig", "ignore")
    except Exception:
        return []
    return _parse_word_lrc(text, re.compile(r"<(\d+),(\d+),(-?\d+)>"),
                           relative=True)


def word_lines_for(song_id):
    """返回 this song 的逐词歌词；没有就返回空列表。结果短暂内存缓存。"""
    s = str(song_id or "")
    if not s:
        return []
    now = time.time()
    hit = _WORD_CACHE.get(s)
    if hit and now - hit[0] < _WORD_CACHE_TTL:
        return hit[1]
    lines = []
    try:
        if s.startswith("kg:"):
            lines = _kugou_word_lines(s[3:])
        elif s.startswith("qq:"):
            lines = _qq_word_lines(s[3:])
        elif s.isdigit():
            lines = _netease_word_lines(s)
    except Exception:
        lines = []
    if len(_WORD_CACHE) > 64:
        _WORD_CACHE.clear()
    _WORD_CACHE[s] = (now, lines)
    return lines


# ---------------- 统一入口 ----------------

def search(keyword, limit=20, source="all", budget=6):
    """并发查询各源，先返回的先出；结果按 QQ → 酷狗 → 网易云 排序。"""
    jobs = []
    if source in ("all", "qq"):
        jobs.append(("qq", search_qq))
    if source in ("all", "kugou"):
        jobs.append(("kugou", search_kugou))
    if source in ("all", "netease"):
        jobs.append(("netease", search_netease))
    if not jobs:
        return []
    buckets = {"qq": [], "kugou": [], "netease": []}
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=len(jobs))
    try:
        futures = {pool.submit(fn, keyword, limit): name for name, fn in jobs}
        for fut in concurrent.futures.as_completed(futures, timeout=budget):
            name = futures[fut]
            try:
                buckets[name].extend(fut.result())
            except Exception:
                pass
    except concurrent.futures.TimeoutError:
        pass
    except Exception:
        pass
    finally:
        pool.shutdown(wait=False)
    return buckets["qq"] + buckets["kugou"] + buckets["netease"]


TIME_TAG = re.compile(r"\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]")


def has_time(text):
    """判断歌词是否带 LRC 时间标签（QQ 有时返回无时间轴的纯文本）。"""
    return bool(text) and bool(TIME_TAG.search(text))


_LYRIC_CACHE = {}
_LYRIC_CACHE_TTL = 600.0


def lyric(song_id, name="", singer=""):
    """按 id 前缀分流，返回 (lrc, trans)；缺翻译时按歌名去网易云补。"""
    s = str(song_id)
    now = time.time()
    hit = _LYRIC_CACHE.get(s)
    if hit and now - hit[0] < _LYRIC_CACHE_TTL:
        return hit[1], hit[2]
    lrc0, trans0 = _lyric_raw(s, name, singer)
    fallback_trans = trans0 or _trans_by_name(name, singer)
    if not has_time(lrc0) and name:
        alt = _lyric_by_name(name, singer)
        if alt and has_time(alt[0]):
            lrc0, trans0 = alt[0], alt[1] or fallback_trans
        else:
            trans0 = fallback_trans
    else:
        trans0 = fallback_trans
    if has_time(lrc0):
        if len(_LYRIC_CACHE) > 128:
            _LYRIC_CACHE.clear()
        _LYRIC_CACHE[s] = (time.time(), lrc0, trans0)
    return lrc0, trans0


def _lyric_by_name(name, singer=""):
    """按歌名找一个带时间轴的歌词：先网易云精确匹配，再酷狗。"""
    try:
        cand = netease_by_name(name)
        if cand:
            lrc, trans = netease_lyric(cand["id"])
            if has_time(lrc):
                return lrc, trans
    except Exception:
        pass
    try:
        key = (name + " " + singer).strip()
        for item in search_kugou(key)[:3]:
            lrc, trans = kugou_lyric(item["hash"])
            if has_time(lrc):
                return lrc, trans
    except Exception:
        pass
    return "", ""


def _trans_by_name(name, singer=""):
    try:
        return netease_translate(name, singer) or ""
    except Exception:
        return ""


def _lyric_raw(song_id, name="", singer=""):
    s = str(song_id)
    try:
        if s.startswith("kg:"):
            lrc, trans = kugou_lyric(s[3:])
        elif s.startswith("qq:"):
            lrc, trans = qq_lyric(s[3:])
        else:
            lrc, trans = netease_lyric(s)
    except Exception:
        return "", ""
    if lrc and not trans and name:
        try:
            trans = netease_translate(name, singer)
        except Exception:
            trans = ""
    return lrc, trans


# ---------------- 标题清洗与打分 ----------------

def _tokens(title):
    """把标题拆成候选词，保留出现顺序。"""
    out = []

    def add(piece):
        piece = piece.strip(TRIM)
        if piece and piece not in out:
            out.append(piece)

    for block in re.findall(r"[【\[（(]([^】\]）)]*)[】\]）)]", title):
        for piece in SPLIT_RE.split(block):
            add(piece)
            for word in re.split(r"[ 　]+", piece):
                if len(word.strip(TRIM)) <= 12:
                    add(word)

    body = re.sub(r"[【\[（(][^】\]）)]*[】\]）)]", " ", title)
    for piece in SPLIT_RE.split(body):
        add(piece)
        for word in re.split(r"[ 　]+", piece):
            if len(word.strip(TRIM)) <= 12:
                add(word)

    return out


def candidates(title, owner=""):
    """生成搜索关键词，越靠前越可信。"""
    keep = []
    for tok in _tokens(title):
        if tok.lower() in NOISE:
            continue
        if len(tok) > 24:
            continue
        keep.append(tok)

    out = []
    # 0) 清洗后的完整标题（最接近用户看到的歌名）
    clean = re.sub(r"[【\[（(][^】\]）)]*[】\]）)]", " ", title)
    clean = SPLIT_RE.sub(" ", clean)
    clean = re.sub(r"\s+", " ", clean).strip(TRIM)
    words = [w for w in clean.split(" ")
             if w and w.lower() not in NOISE and len(w) <= 24]
    if words:
        out.append(" ".join(words[:4]))
    for i, a in enumerate(keep):
        for b in keep[i + 1:]:
            out.append(a + " " + b)
    out.extend(keep)
    if owner:
        for tok in keep:
            out.append(owner + " " + tok)
    return out or [title]


_STRIP_RE = re.compile(r"[\s@#/\\.\-_·・（）()\[\]【】、,，!！?？'\"“”]+")


def _norm(text):
    """去掉符号、统一小写，让 BRE@TH//LESS 和 breathless 能对上。"""
    return _STRIP_RE.sub("", str(text or "")).lower()


def score(song, words):
    """候选和标题词的重合度，越高越可能是对的版本。"""
    name = song["name"].lower().strip()
    name_n = _norm(name)
    singer = song["singer"].lower()
    for bad in ("钢琴", "伴奏", "翻唱", "cover", "instrumental", "karaoke", "dj版"):
        if bad in name:
            return -1
    hit = 0
    for w in words:
        wl = w.lower().strip()
        if not wl:
            continue
        wl_n = _norm(wl)
        if not wl_n:
            continue
        if name_n == wl_n:
            hit += 10 if len(wl_n) >= 4 else 2
        elif wl_n in name_n:
            hit += min(len(wl_n), 6) * (1 if len(wl_n) >= 4 else 0.2)
        if wl in singer:
            hit += 4
    return hit


def clean_title(name):
    """把 B 站视频标题洗成较干净的歌名，供搜索框默认填充。"""
    text = str(name or "")
    text = re.sub(r"[【\[（(][^】\]）)]*[】\]）)]", " ", text)
    text = re.split(r"__|｜", text)[0]
    text = re.sub(r"(?i)(官方|完整版|高清|1080p|4k|中字|中日字幕|中文双语|官方mv|mv|pv)", " ", text)
    text = re.split(r"[/／]", text)[0]
    text = text.strip(TRIM + " 「」『』")
    return " ".join(text.split())[:40].strip()


def _name_similarity(a, b):
    """歌名/歌手相似度：完全相同最高，包含次之，其余用文本相似度。"""
    a = _norm(a)
    b = _norm(b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if a in b or b in a:
        short, long = sorted((len(a), len(b)))
        return 0.75 + 0.25 * (short / float(long))
    return difflib.SequenceMatcher(None, a, b).ratio()


def rank_hits(hits, keyword, title="", singer=""):
    """给歌词搜索候选按相关度排序。

    以搜索词为主，当前歌名和歌手为辅；同分时保持 QQ→酷狗→网易云的来源
    顺序和来源内部原顺序。翻唱、伴奏等版本名不做额外降权。
    """
    if not hits:
        return []
    clean = clean_title(title or "")
    order = {"qq": 0, "kugou": 1, "netease": 2}

    def sort_key(item):
        idx, hit = item
        name = hit.get("name") or ""
        value = (
            0.7 * _name_similarity(name, keyword)
            + 0.2 * _name_similarity(name, clean)
            + 0.1 * _name_similarity(hit.get("singer") or "", singer)
        )
        return (-value, order.get(hit.get("source") or "", 9), idx)

    return [hit for _, hit in sorted(enumerate(hits), key=sort_key)]


def safe_name(text):
    return re.sub(r'[\\/:*?"<>|]+', "_", (text or "").strip())[:80] or "unknown"


def netease_by_name(name):
    """按歌名精确匹配网易云（name 完全相等），返回 (song, lrc, trans) 或 (None, "", "")。"""
    name = (name or "").strip()
    if not name:
        return None, "", ""
    try:
        hits = search_netease(name, limit=10)
    except Exception:
        return None, "", ""
    for s in hits:
        if s["name"].strip() != name:
            continue
        try:
            lrc, trans = netease_lyric(s["id"])
        except Exception:
            continue
        if lrc.strip():
            return s, lrc, trans
    return None, "", ""


def find(title, owner="", verify=True, with_trans=True, min_score=12):
    """返回 (最佳候选, 关键词尝试记录)。候选里带 lrc / trans 字段。"""
    words = [w for w in _tokens(title) if len(w) <= 24]
    pool = []
    tried = []
    for idx, kw in enumerate(candidates(title, owner)):
        try:
            songs = search(kw, source="qq") + search(kw, source="kugou")
            # 网易云只对前几个关键词加查，避免 406 限流
            if idx < 6:
                songs = songs + search(kw, source="netease")
        except Exception as exc:
            tried.append({"kw": kw, "error": str(exc)})
            continue
        tried.append({"kw": kw, "n": len(songs)})
        for s in songs:
            s["score"] = score(s, words)
            s["kw"] = kw
            pool.append(s)
        top = max((s["score"] for s in songs), default=0)
        if top >= 10:
            break

    if not pool:
        return None, tried

    seen = {}
    for s in pool:
        key = s["id"]
        if key not in seen or s["score"] > seen[key]["score"]:
            seen[key] = s
    ranked = sorted(seen.values(), key=lambda x: -x["score"])

    if not verify:
        return ranked[0], tried

    for cand in ranked[:4]:
        try:
            lrc, trans = lyric(cand["id"])
        except Exception:
            lrc, trans = "", ""
        if not lrc.strip() and cand.get("source") == "kugou":
            s2, lrc, trans = netease_by_name(cand["name"])
            if s2:
                cand["id"] = s2["id"]
                cand["source"] = "netease"
        if not lrc.strip():
            continue
        cand["lrc"] = lrc
        if with_trans and not trans.strip():
            try:
                trans = netease_translate(cand["name"], cand["singer"])
            except Exception:
                trans = ""
        cand["trans"] = trans
        return cand, tried
    return ranked[0] if ranked else None, tried


if __name__ == "__main__":
    import sys

    cases = json.loads(sys.argv[1]) if len(sys.argv) > 1 else []
    for case in cases:
        best, tried = find(case["title"], case.get("owner", ""))
        slim = None
        if best:
            slim = {k: best.get(k) for k in ("id", "name", "singer", "score", "source")}
            slim["lrc_len"] = len(best.get("lrc") or "")
            slim["trans_len"] = len(best.get("trans") or "")
        print(json.dumps({"title": case["title"], "best": slim},
                         ensure_ascii=False, indent=2))

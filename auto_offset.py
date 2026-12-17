# -*- coding: utf-8 -*-
"""自动偏移：句级 ASR 找到第一句能和歌词对上的话，按对应歌词行的时间算 offset。"""
import io
import json
import math
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

import runtime_paths

LYRICS = runtime_paths.LYRICS_DIR
LOG_FILE = runtime_paths.LOGS_DIR / "offset.log"
MODEL = "base"
MAX_MATCH_LINES = 8  # 匹配候选仍然是歌词前 8 句
SUBPROCESS_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


def _find_tool(env_name, default_name):
    """外部工具优先用环境变量指定的路径，否则从 PATH 查找。"""
    for candidate in (os.environ.get(env_name), shutil.which(default_name)):
        if candidate and (not os.path.isabs(candidate) or Path(candidate).exists()):
            return candidate
    return default_name


YTDLP = _find_tool("AZUSA_YTDLP", "yt-dlp")
FFMPEG = _find_tool("AZUSA_FFMPEG", "ffmpeg")
FFPROBE = _find_tool("AZUSA_FFPROBE", "ffprobe")
META = re.compile(
    r"^\s*(作词|作曲|编曲|混音|母带|出品|监制|策划|翻唱|原唱|和声|录音|配唱|"
    r"吉他|贝斯|钢琴|弦乐|制作人|制作|发行|专辑|staff|lyric|composer|arranger|"
    r"producer|mix|master)\s*[:：]", re.I)
CREDIT = re.compile(
    r"^\s*(?:lyrics?|words?|music|composed|written|produced|arranged|mixed|mastered|"
    r"performed|recorded|vocals?|artists?|producer|composer|arranger)\s*(?:by\s*)?[:：]",
    re.I)
TAG = re.compile(
    r"^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]"
    r"(?:\s*<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>)?\s*(.*)$"
)

_LOG_LOCK = threading.Lock()


def _log(*parts):
    """把偏移计算的中间结果同时写到 logs/offset.log 和标准输出。"""
    message = " ".join(str(p) for p in parts)
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with _LOG_LOCK:
            with LOG_FILE.open("a", encoding="utf-8") as fh:
                fh.write("[%s] %s\n" % (stamp, message))
    except OSError:
        pass
    try:
        print(message, flush=True)
    except Exception:
        pass


def ms_of(mm, ss):
    ss = ss.replace(":", ".")
    return int(mm) * 60000 + int(round(float(ss) * 1000))


def _is_credit(body):
    """判断这一行是不是制作名单/演唱者标注，而不是歌词。"""
    if META.match(body) or CREDIT.match(body):
        return True
    # "The Kid LAROI："/"Justin Bieber：" 这类只写人名的标签行
    if (re.search(r"[:：]\s*$", body) and len(body) <= 40
            and not re.search(r"[.!?。！？]", body)):
        return True
    return False


def lrc_lines(text, name=""):
    """[(毫秒, 正文)]：过滤掉曲子信息行，保留能当成歌词句子的行。"""
    out = []
    for line in str(text or "").splitlines():
        m = TAG.match(line)
        if not m:
            continue
        body = m.group(3).strip()
        if not body or _is_credit(body):
            continue
        if re.match(r"^[\u8bcd\u66f2\u7f16\u6df7\u6bcd\u5236\u6f14\u5531\u539f\u7ffb]\s*[:\uff1a]", body):
            continue
        if name and name in body and len(body) <= len(name) + 24:
            continue
        if " - " in body and len(body) <= 48:
            continue
        out.append((ms_of(m.group(1), m.group(2)), body))
    return out


def lrc_times(text, name=""):
    return [ms for ms, _ in lrc_lines(text, name)]



UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "Chrome/120.0 Safari/537.36")


_PAGE_CACHE = {}
_LIBRARY_BVID = None


def page_for_cid(bvid, cid=""):
    """按记录里的 cid 找到视频的第几分P；单P或没有 cid 时返回 1。

    旧实现只按 bvid 下载，多P视频永远拿 P1，会导致多P歌曲的偏移必定算错。
    """
    bvid = str(bvid or "").strip()
    cid = str(cid or "").strip()
    if not bvid:
        return 1
    key = (bvid, cid)
    if key in _PAGE_CACHE:
        return _PAGE_CACHE[key]
    if not cid:
        _PAGE_CACHE[key] = 1
        return 1
    url = "https://api.bilibili.com/x/web-interface/view?bvid=" + urllib.parse.quote(bvid)
    req = urllib.request.Request(url, headers={
        "User-Agent": UA, "Referer": "https://www.bilibili.com/"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            data = json.loads(r.read().decode("utf-8", "ignore"))
        pages = ((data.get("data") or {}).get("pages") or [])
        for i, p in enumerate(pages):
            if str(p.get("cid") or "") == cid:
                _PAGE_CACHE[key] = i + 1
                return i + 1
        _log("auto_offset: cid %s 不在 %s 的分P里" % (cid, bvid))
        _PAGE_CACHE[key] = 0
        return 0
    except Exception as exc:
        _log("auto_offset: 读取分P信息失败，按 P1 处理:", exc)
        _PAGE_CACHE[key] = 1
        return 1


def library_bvid(cid):
    """给旧选择记录按 cid 从歌单补 bvid；不再用 B 站搜索猜视频。"""
    global _LIBRARY_BVID
    cid = str(cid or "").strip()
    if not cid:
        return ""
    if _LIBRARY_BVID is None:
        mapping = {}
        try:
            data = json.loads((runtime_paths.PLAYER_DATA_DIR / "library.json")
                              .read_text(encoding="utf-8"))
            for fav in data.get("favorites") or []:
                for song in fav.get("songs") or []:
                    c = str(song.get("cid") or "")
                    b = str(song.get("bvid") or "")
                    if c and b:
                        mapping[c] = b
        except Exception:
            mapping = {}
        _LIBRARY_BVID = mapping
    return _LIBRARY_BVID.get(cid, "")


def download(name, singer, bvid="", cid=""):
    """按 bvid + cid 对应的分P下载音频；缺 bvid 时直接失败，不再猜搜索结果。"""
    bvid = str(bvid or "").strip()
    if not bvid:
        _log("auto_offset: 这条记录没有 bvid，无法确定音频")
        return None
    page = page_for_cid(bvid, cid)
    if not page:
        return None
    key = bvid + ("_p%d" % page if page > 1 else "")
    safe = re.sub(r"[^\w]", "_", name)[:24]
    tmp = Path(tempfile.gettempdir()) / ("of_" + key + "_" + safe + ".m4a")
    _log("音频: bvid=%s cid=%s -> 第 %d 分P" % (bvid, cid or "", page))
    if tmp.exists() and tmp.stat().st_size > 0:
        _log("音频缓存命中:", tmp)
        return tmp
    target = "https://www.bilibili.com/video/" + bvid + ("?p=%d" % page if page > 1 else "")
    cmd = [YTDLP, "-x", "--audio-format", "m4a", "--no-playlist",
           "-o", str(tmp.with_suffix("")) + ".%(ext)s", target]
    _log("音频缓存未命中，开始下载:", target)
    try:
        proc = subprocess.run(
            cmd, capture_output=True, text=True, timeout=300,
            creationflags=SUBPROCESS_FLAGS,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        _log("auto_offset: 下载失败", exc)
        return None
    if tmp.exists():
        _log("音频下载完成:", tmp)
        return tmp
    for p in tmp.parent.glob(tmp.stem + ".*"):
        if p.suffix.lower() in (".m4a", ".mp3", ".webm", ".opus", ".aac"):
            p.rename(tmp)
            _log("音频下载完成:", tmp)
            return tmp
    err = [line for line in (proc.stderr or "").splitlines() if line.strip()]
    if err:
        _log("yt-dlp 最后输出:", err[-1][:400])
    return None




def probe_dur(path):
    try:
        out = subprocess.run([FFPROBE, "-v", "error", "-show_entries",
                              "format=duration", "-of", "default=nw=1:nk=1",
                              str(path)], capture_output=True, text=True, timeout=30,
                             creationflags=SUBPROCESS_FLAGS)
        return float((out.stdout or "0").strip() or 0)
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0.0


def clip90(path):
    """只保留前 90 秒：首句一定在开头，转写时间能压到 1 秒左右。"""
    dst = path.with_name(path.stem + "_90.m4a")
    if dst.exists() and dst.stat().st_size > 0:
        return dst
    try:
        subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(path),
                        "-t", "90", "-acodec", "copy", str(dst)],
                       check=True, timeout=60, creationflags=SUBPROCESS_FLAGS)
        return dst if dst.exists() and dst.stat().st_size > 0 else path
    except (OSError, subprocess.SubprocessError):
        return path


def _script_counts(sample):
    """统计文本里的拉丁字母、假名、汉字和韩文数量。"""
    latin = sum(1 for c in sample if c.isascii() and c.isalpha())
    kana = sum(1 for c in sample if 0x3040 <= ord(c) <= 0x30FF)
    cjk = sum(1 for c in sample if 0x4E00 <= ord(c) <= 0x9FFF)
    hangul = sum(1 for c in sample if 0xAC00 <= ord(c) <= 0xD7AF)
    return latin, kana, cjk, hangul


def _lang_stats(text, name=""):
    """统计去掉制作名单后的歌词正文，日志和语言判断共用。"""
    lines = lrc_lines(text, name)
    sample = "\n".join(body for _, body in lines) if lines else str(text or "")
    return _script_counts(sample)


def _pick_lang(text, name=""):
    """按歌词正文猜 ASR 语言：英文歌词不能被制作名单里的假名带偏成日语。"""
    latin, kana, cjk, hangul = _lang_stats(text, name)
    # 整份歌词正文只有拉丁字母时直接按英语识别（如 BRE@TH-LES，
    # 原版 LRC 的制作/歌名信息里夹有假名和汉字，不能拿整份文件判断）。
    if latin >= 20 and kana == 0 and cjk == 0 and hangul == 0:
        return "en"
    # 其他歌曲保持原来的整份 LRC 判断规则，避免改动原本正常的偏移。
    latin, kana, cjk, _hangul = _script_counts(str(text or ""))
    if kana >= 5:
        return "ja"
    if cjk > kana * 3 and cjk >= 8:
        return "zh"
    if latin > (kana + cjk):
        return "en"
    return "ja"


def _norm(s):
    """去掉标点/空白，只留文字与日文假名，方便和 ASR 文本比对。"""
    import re as _re
    return _re.sub(r"[^\w\u3040-\u30ff\u4e00-\u9fff]", "", s or "")


def _line_similarity(a, b):
    """歌词行和识别分段文本的相似度；允许分段开头多出少量 ASR 噪声。"""
    import difflib
    if not a or not b:
        return 0.0
    if b in a:
        return 1.0
    best = 0.0
    last = min(len(a), len(b) + 8)
    for start in range(0, max(1, last - len(b) + 1)):
        window = a[start:start + len(b)]
        if window:
            best = max(best, difflib.SequenceMatcher(None, window, b).ratio())
    return best


def _line_matches(heard_text, lyric_text):
    """识别到的句子是否就是这句歌词。"""
    a = _norm(heard_text)
    b = _norm(lyric_text)
    if not a or not b:
        return False
    if b in a:
        return True
    need = 0.78 if len(b) <= 4 else 0.65 if len(b) <= 7 else 0.52
    return _line_similarity(a, b) >= need


def _first_word_start(seg):
    """取识别段里第一个有内容的词的时间；调用方只在需要精确定位时才开启词时间。"""
    try:
        for word in (getattr(seg, "words", None) or []):
            if str(getattr(word, "word", "") or "").strip():
                return float(word.start)
    except (TypeError, ValueError):
        pass
    return None


def _run_asr_mode(path, model, lang, candidates, mode, use_vad, word_timestamps):
    """跑一种分段方式，返回第一段和歌词前几句对上的结果。"""
    _log("ASR[%s] 开始句子级识别（word_timestamps=%s）" % (
        mode, str(bool(word_timestamps))))
    try:
        segs, info = model.transcribe(str(path), word_timestamps=word_timestamps,
                                      vad_filter=use_vad, beam_size=1,
                                      language=lang)
    except Exception as exc:
        _log("auto_offset: 识别失败", exc)
        return None, 0.0, []
    duration = float(getattr(info, "duration", 0) or 0)
    heard = []
    first_heard = None
    seg_no = 0
    for seg in segs:
        text = str(seg.text or "").strip()
        if not text:
            continue
        seg_no += 1
        start = float(seg.start)
        end = float(seg.end)
        word_start = _first_word_start(seg) if word_timestamps else None
        if first_heard is None:
            first_heard = (start, end, text)
        if len(heard) < 6:
            heard.append((round(start, 2), text[:80]))
        if seg_no <= 6:
            extra = ("，首词 %.2fs" % word_start) if word_start is not None else ""
            _log("ASR[%s] 第%d段 %.2fs-%.2fs%s: %s" % (
                mode, seg_no, start, end, extra, text))
        for li, (ms, body) in enumerate(candidates):
            if len(_norm(body)) < 2:
                continue
            if _line_matches(text, body):
                match_start = word_start if word_start is not None else start
                _log("ASR[%s] 听到的首句: %.2fs 「%s」" % (
                    mode, match_start, text))
                _log("ASR[%s] 对上歌词第 %d 句: LRC %.3fs 「%s」" % (
                    mode, li + 1, ms / 1000.0, body))
                if word_start is not None:
                    start_source = "word"
                else:
                    start_source = "segment"
                return {
                    "start": match_start,
                    "start_source": start_source,
                    "segment_start": start,
                    "end": end,
                    "text": text,
                    "line_index": li,
                    "line_ms": ms,
                    "line_body": body,
                    "used_vad": use_vad,
                }, duration, heard
    if first_heard is not None:
        _log("ASR[%s] 第一个识别段: %.2fs 「%s」；没有和歌词前 %d 句对上" % (
            mode, first_heard[0], first_heard[2], len(candidates)))
    else:
        _log("ASR[%s] 没有识别出有效句子" % mode)
    return None, duration, heard


def _segment_limit(match, lines):
    """按这条歌词到下一句的间隔，给匹配段一个宽松的时长上限。"""
    idx = match["line_index"]
    if idx + 1 < len(lines):
        gap = max(0.0, (lines[idx + 1][0] - match["line_ms"]) / 1000.0)
        return min(30.0, max(12.0, gap * 4.0 + 2.0))
    return 30.0


def match_first_line(path, model, lang, lines):
    """句子级识别，找到第一段能和歌词对上的话。

    - 先用 VAD 识别，起点通常更准；
    - VAD 的匹配段如果明显超过这句歌词到下一句的间隔，说明可能把前奏/伴奏
      吞进了人声段，改用普通分段；VAD 没对上时也会用普通分段；
    - 普通分段开启词时间，取匹配段首词时间，避免再用 30 秒一档的分段起点；
    - 匹配候选是歌词前 8 句，不按词拼接歌词；
    - VAD 只匹配到后面的歌词句时，再用普通分段找更靠前的匹配，避免
      VAD 漏掉开头几句；
    - 对不上就返回 None，不再硬算。
    """
    if not lines:
        return None, 0.0, []
    candidates = lines[:MAX_MATCH_LINES]
    heard_all = []

    def adopt(match, mode, reason, duration):
        _log("ASR 选择: %s（%s）" % (mode, reason))
        _log("ASR[%s] 采用匹配段: %.2fs-%.2fs%s 「%s」" % (
            mode, match["segment_start"], match["end"],
            ("（首词 %.2fs）" % match["start"])
            if match.get("start_source") == "word" else "",
            match["text"]))
        _log("ASR[%s] 人声起点(采用): %.3fs%s" % (
            mode, match["start"],
            "（首词时间）" if match.get("start_source") == "word" else ""))
        return match, duration, heard_all[:8]

    vad_match, vad_duration, vad_heard = _run_asr_mode(
        path, model, lang, candidates, "VAD", True, False)
    heard_all.extend(vad_heard)
    suspicious = False
    if vad_match:
        seg_duration = max(0.0, vad_match["end"] - vad_match["segment_start"])
        limit = _segment_limit(vad_match, lines)
        if seg_duration > limit:
            suspicious = True
            _log("ASR[VAD] 匹配段 %.2fs-%.2fs 长 %.2fs，超过按歌词句间间隔估算的"
                 "上限 %.2fs，疑似把前奏/伴奏吞进人声段；改用普通分段" % (
                     vad_match["segment_start"], vad_match["end"], seg_duration, limit))
        elif vad_match["line_index"] == 0:
            return adopt(vad_match, "VAD", "VAD 直接匹配到第 1 句", vad_duration)
        else:
            _log("ASR[VAD] 对上歌词第 %d 句（不是第 1 句），用普通分段再检查"
                 "是否漏了更靠前的歌词句" % (vad_match["line_index"] + 1))
    else:
        _log("auto_offset: VAD 没对上歌词，换普通分段再试")

    # 普通分段都开启词时间，用首词校正分段起点；分段起点常按 30 秒一档。
    normal_match, normal_duration, normal_heard = _run_asr_mode(
        path, model, lang, candidates, "普通分段", False, True)
    heard_all.extend(normal_heard)
    if normal_match:
        if not vad_match:
            return adopt(normal_match, "普通分段", "VAD 没对上歌词", normal_duration)
        if suspicious:
            return adopt(normal_match, "普通分段",
                         "VAD 匹配段异常长，疑似把前奏/伴奏吞进人声段",
                         normal_duration)
        if normal_match["line_index"] < vad_match["line_index"]:
            return adopt(normal_match, "普通分段",
                         "普通分段对上歌词第 %d 句，早于 VAD 的第 %d 句" % (
                             normal_match["line_index"] + 1,
                             vad_match["line_index"] + 1),
                         normal_duration)
        return adopt(vad_match, "VAD",
                     "普通分段没有找到更靠前的歌词句，保留 VAD", vad_duration)

    if vad_match and not suspicious:
        return adopt(vad_match, "VAD",
                     "普通分段没有找到更靠前的歌词句，保留 VAD", vad_duration)

    _log("auto_offset: 开启首词时间的普通分段没对上，改用普通分段再试")
    normal_match, normal_duration2, normal_heard2 = _run_asr_mode(
        path, model, lang, candidates, "普通分段", False, False)
    heard_all.extend(normal_heard2)
    if normal_match:
        return adopt(normal_match, "普通分段",
                     "关闭首词时间后重试普通分段", normal_duration2)
    normal_duration = normal_duration2 or normal_duration
    return None, normal_duration, heard_all[:8]


def push_offset(cid, name, offset):
    """把偏移通过 WS 发给扩展，播放器把它写进 LyricMappings[i].lrcOffset。"""
    if not cid:
        return False
    try:
        sock = socket.create_connection(("127.0.0.1", 8765), timeout=4)
    except OSError:
        return False
    try:
        msg = {"type": "set_offset", "cid": str(cid), "name": name,
               "offset": int(offset), "src": "auto"}
        sock.sendall(json.dumps(msg, ensure_ascii=False).encode("utf-8"))
        return True
    except OSError:
        return False
    finally:
        try:
            sock.close()
        except OSError:
            pass

_MODEL = None


def _model():
    global _MODEL
    if _MODEL is None:
        from faster_whisper import WhisperModel
        started = time.time()
        # 模型已经在本机缓存时，不再让 huggingface 每次联网做版本检查：
        # 实测 local_files_only=True 加载约 0.6s，不传会卡约 48s。
        try:
            _MODEL = WhisperModel(MODEL, device="cpu", compute_type="int8",
                                  local_files_only=True)
            _log("Whisper 模型加载完成（本机缓存，%.2fs）" % (time.time() - started))
        except Exception:
            _MODEL = WhisperModel(MODEL, device="cpu", compute_type="int8")
            _log("Whisper 模型加载完成（在线加载，%.2fs）" % (time.time() - started))
    return _MODEL


def _offset_from_lyrics(name, singer, lrc_text, bvid="", cid=""):
    """歌词正文 + B 站音频 → 偏移（毫秒）；算不出来返回 None。

    只做句子级识别：用识别到的第一句去对歌词，对不上就失败；
    不再使用逐词时间戳，也不再退回「歌词第一行 − 第一个人声词」。
    """
    lines = lrc_lines(lrc_text, name)
    if not lines:
        _log("auto_offset: 歌词没有时间轴")
        return None
    _log("歌词文件: %s | 有效歌词 %d 句" % (name, len(lines)))
    _log("歌词文件首句: %.3fs 「%s」" % (lines[0][0] / 1000.0, lines[0][1]))
    _log("匹配候选(前%d句):" % min(MAX_MATCH_LINES, len(lines)))
    for i, (ms, body) in enumerate(lines[:MAX_MATCH_LINES], 1):
        _log("  第%d句 %.3fs %s" % (i, ms / 1000.0, body))
    times = [ms for ms, _ in lines]
    audio = download(name, singer, bvid=bvid, cid=cid)
    if not audio:
        _log("auto_offset: 下载失败")
        return None
    orig_dur = probe_dur(audio)
    _log("音频时长(完整): %.1fs；歌词尾: %.1fs" % (
        orig_dur or 0, max(times) / 1000.0))
    if orig_dur and abs(orig_dur * 1000 - max(times)) > 120000:
        _log("auto_offset: 时长对不上，可能下错歌：音频 %.1fs，歌词尾 %.1fs" % (
            orig_dur, max(times) / 1000.0))
        return None
    audio = clip90(audio)
    lang = _pick_lang(lrc_text, name)
    latin, kana, cjk, hangul = _lang_stats(lrc_text, name)
    _log("识别语言判断: %s（歌词正文字符: 拉丁 %d、假名 %d、汉字 %d、韩文 %d）；"
         "截取前 90 秒用于识别" % (lang, latin, kana, cjk, hangul))
    try:
        model = _model()
    except Exception as exc:
        _log("auto_offset: Whisper 依赖或模型加载失败，自动偏移不可用:", exc)
        try:
            audio.unlink()
        except OSError:
            pass
        return None
    match, _dur, heard = match_first_line(audio, model, lang, lines)
    if not match:
        _log("auto_offset: 识别到的开头和歌词前几句对不上，放弃；开头识别:", heard[:4])
        try:
            audio.unlink()
        except OSError:
            pass
        return None
    off = int(round(match["line_ms"] - match["start"] * 1000))
    _log("偏移计算: 歌词第 %d 句时间 %.3fs - 人声起点 %.3fs = %+dms" % (
        match["line_index"] + 1, match["line_ms"] / 1000.0,
        match["start"], off))
    if abs(off) > 180000:
        _log("auto_offset: 偏移超过 180 秒，判定不可靠")
        try:
            audio.unlink()
        except OSError:
            pass
        return None
    if abs(off) < 400:
        _log("偏移 %+dms 小于 400ms，按 0 处理" % off)
        off = 0
    _log("最终偏移: %+dms" % off)
    try:
        audio.unlink()
    except OSError:
        pass
    return off


def compute_for_rec(rec):
    """按选择记录（源+条目）算偏移；返回毫秒，算不出来返回 None。

    不写文件、不推送：落盘和广播由调用方（lyricserver）负责。
    """
    import lyric_finder
    name = str(rec.get("name") or "")
    singer = str(rec.get("singer") or "")
    mid = str(rec.get("songMid") or "")
    bvid = str(rec.get("bvid") or "")
    cid = str(rec.get("cid") or "")
    _log("=" * 78)
    _log("计算偏移开始: %s / %s | bvid=%s cid=%s | source=%s songMid=%s | 当前offset=%s" % (
        name, singer, bvid, cid, rec.get("source") or "", mid,
        rec.get("offset")))
    if str(rec.get("source") or "").lower() == "local":
        # 本地歌词没有在线歌词条目；时间轴直接来自本地上传的文件，
        # 音频仍然按同一首 B 站视频的 bvid/cid 获取。
        import selection_store
        lrc = selection_store.read_local_lyric(rec)
        if not (lrc or "").strip():
            _log("auto_offset: 本地歌词文件不存在或为空")
            return None
        if not bvid and cid:
            bvid = library_bvid(cid)
            if bvid:
                _log("auto_offset: 从歌单补到 bvid", bvid)
        return _offset_from_lyrics(name, singer, lrc, bvid=bvid, cid=cid)
    if not mid:
        _log("auto_offset: 没有 songMid")
        return None
    sid = lyric_finder.song_id(rec.get("source"), mid)
    if not sid:
        _log("auto_offset: 没有可用的歌词来源")
        return None
    try:
        lrc, _trans = lyric_finder.lyric(sid, name, singer)
    except Exception as exc:
        _log("auto_offset: 拉歌词失败", exc)
        return None
    if not (lrc or "").strip():
        _log("auto_offset: 歌词为空")
        return None
    if not bvid and cid:
        bvid = library_bvid(cid)
        if bvid:
            _log("auto_offset: 从歌单补到 bvid", bvid)
    return _offset_from_lyrics(name, singer, lrc, bvid=bvid, cid=cid)


def compute_for_text(name, singer, lrc_text, bvid="", cid=""):
    """原版自动搜到的歌词（只有正文）→ 偏移，供 live_lyric 路径使用。"""
    name = str(name or "")
    singer = str(singer or "")
    if not str(lrc_text or "").strip():
        return None
    return _offset_from_lyrics(name, singer, lrc_text, bvid=bvid, cid=cid)


def work(name, singer, bvid="", dry=False, cid=""):
    key_file = None
    for p in LYRICS.glob("*.json"):
        try:
            meta = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if meta.get("name") == name:
            key_file = p
            break
    if key_file is None:
        _log("找不到 json:", name)
        return None
    lrc_file = LYRICS / (key_file.stem + ".lrc")
    if not lrc_file.exists():
        _log("没有 lrc:", lrc_file.name)
        return None
    lrc_text = lrc_file.read_text(encoding="utf-8", errors="ignore")
    if not lrc_text.strip():
        _log("歌词里没有时间轴")
        return None
    meta = json.loads(key_file.read_text(encoding="utf-8"))
    video = str(meta.get("video") or "")
    if not cid:
        cid = str(meta.get("cid") or meta.get("mapping_cid")
                  or ("" if video.upper().startswith("BV") else video))
    if not bvid:
        bvid = video if video.upper().startswith("BV") else ""
    if not bvid and cid:
        bvid = library_bvid(cid)
    offset = _offset_from_lyrics(name, singer, lrc_text, bvid=bvid, cid=cid)
    if offset is None:
        return None
    if not dry:
        meta["offset"] = offset
        meta["offset_src"] = "auto"
        key_file.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        _log("  已写入", key_file.name)
        target = cid or str(meta.get("cid") or meta.get("mapping_cid")
                            or meta.get("video") or "")
        if target and push_offset(target, name, offset):
            _log("  已同步到播放器", target)
    return offset


def main():
    argv = sys.argv[1:]
    dry = "--dry" in argv
    cid = ""
    if "--cid" in argv:
        k = argv.index("--cid")
        if k + 1 < len(argv):
            cid = argv[k + 1]
    args = []
    skip = False
    for a in argv:
        if skip:
            skip = False
            continue
        if a == "--cid":
            skip = True
            continue
        if a.startswith("--"):
            continue
        args.append(a)
    name = args[0] if args else "都落ち"
    singer = args[1] if len(args) > 1 else "ヨルシカ"
    work(name, singer, dry=dry, cid=cid)


if __name__ == "__main__":
    main()

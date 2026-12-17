/* LRC 解析与工具（经典脚本，挂在 window.LRC） */
(function () {
  function decodeEntities(text) {
    return String(text || "")
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, " ");
  }

  function parseLrc(text) {
    const map = new Map();
    const rows = String(text || "").replace(/\r/g, "").split("\n");
    for (const raw of rows) {
      let s = raw.trim();
      const times = [];
      for (;;) {
        const m = s.match(/^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/);
        if (!m) break;
        const frac = m[3] ? Number((m[3] + "000").slice(0, 3)) : 0;
        times.push(Number(m[1]) * 60000 + Number(m[2]) * 1000 + frac);
        s = s.slice(m[0].length);
      }
      if (!times.length) continue;
      let body = s.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").trim();
      body = decodeEntities(body).trim();
      if (!body) continue;
      for (const t of times) {
        if (!map.has(t)) map.set(t, body);
      }
    }
    return Array.from(map.entries())
      .map(([t, body]) => ({ t, text: body }))
      .sort((a, b) => a.t - b.t);
  }

  function buildTransMap(lines, transLines) {
    const out = new Array(lines.length).fill("");
    if (!lines.length || !transLines.length) return out;
    if (Math.abs(lines.length - transLines.length) <= 2) {
      for (let i = 0; i < lines.length; i++) {
        const tr = transLines[i];
        out[i] = tr ? tr.text : "";
      }
      return out;
    }
    let j = 0;
    for (let i = 0; i < lines.length; i++) {
      const target = lines[i].t;
      while (
        j + 1 < transLines.length &&
        Math.abs(transLines[j + 1].t - target) <= Math.abs(transLines[j].t - target)
      ) {
        j++;
      }
      if (Math.abs(transLines[j].t - target) <= 800) out[i] = transLines[j].text;
    }
    return out;
  }

  function stampMs(mm, ss, frac) {
    let ms = Number(mm) * 60000 + Number(ss) * 1000;
    if (frac) {
      let f = Number(frac);
      if (String(frac).length === 1) f *= 100;
      else if (String(frac).length === 2) f *= 10;
      ms += f;
    }
    return ms;
  }

  // 增强 LRC：<mm:ss.xx>字 标记每个字的开始时间
  function parseEnhanced(text) {
    const out = [];
    for (const raw of String(text || "").replace(/\r/g, "").split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const stamps = [];
      const stampRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
      let m;
      while ((m = stampRe.exec(line))) stamps.push(stampMs(m[1], m[2], m[3]));
      if (!stamps.length) continue;
      const body = line.replace(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g, "");
      const chars = [];
      let plain = "";
      let pos = 0;
      const charRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
      let cm;
      while ((cm = charRe.exec(body))) {
        const chunk = body.slice(pos, cm.index);
        if (chunk) plain += chunk;
        const rest = Array.from(body.slice(charRe.lastIndex));
        const ch = rest.length ? rest[0] : "";
        if (ch) {
          plain += ch;
          chars.push({ ch: ch, t: stampMs(cm[1], cm[2], cm[3]) });
          pos = charRe.lastIndex + ch.length;
          charRe.lastIndex = pos;
        } else {
          pos = charRe.lastIndex;
        }
      }
      plain += body.slice(pos);
      const textOnly = plain.trim();
      if (!textOnly) continue;
      for (const t of stamps) {
        out.push({ t: t, text: textOnly, chars: chars.slice() });
      }
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  function buildCharMap(text) {
    const map = new Map();
    for (const row of parseEnhanced(text)) {
      if (row.chars && row.chars.length) map.set(row.t, row.chars);
    }
    return map;
  }

  // 逐词歌词：服务端返回 [{t, end, text, words:[{t, end, text}]}]
  // 只保留真正带词时间的行，文本一律由词拼回来，保证和桌面歌词的分段一致。
  function normalizeWordLines(raw) {
    const out = [];
    for (const line of Array.isArray(raw) ? raw : []) {
      if (!line || !Array.isArray(line.words)) continue;
      const words = [];
      for (const word of line.words) {
        if (!word) continue;
        const text = String(word.text == null ? "" : word.text);
        if (!text) continue;
        const t = Number(word.t);
        const end = Number(word.end);
        words.push({
          text,
          t: isFinite(t) ? t : 0,
          end: isFinite(end) ? end : (isFinite(t) ? t : 0),
        });
      }
      if (!words.length) continue;
      const text = words.map((word) => word.text).join("");
      if (!text) continue;
      const t = Number(line.t);
      out.push({
        t: isFinite(t) ? t : words[0].t,
        end: Number(line.end) || 0,
        text,
        words,
      });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  function wordPlayedCount(words, tMs) {
    let n = 0;
    for (const word of Array.isArray(words) ? words : []) {
      if (Number(word.t) <= tMs) n++;
      else break;
    }
    return n;
  }

  // 与 main.py 的 _ratio_chars 一致：已播放字数 + 当前字内插值
  function charRatio(chars, tMs) {
    const n = chars.length;
    if (!n) return 0;
    if (n === 1) return tMs < chars[0].t ? 0 : 1;
    let done = 0;
    for (let i = 0; i < n; i++) {
      if (tMs >= chars[i].t) done = i + 1;
      else break;
    }
    if (done >= n) return 1;
    const a = done > 0 ? chars[done - 1].t : chars[0].t - 250;
    const b = chars[done].t;
    const frac = (tMs - a) / Math.max(1, b - a);
    return Math.max(0, Math.min(1, (done + frac) / n));
  }

  // 最后一个开始时间 <= tMs 的行号；没有则 -1
  function locate(lines, tMs) {
    let lo = 0;
    let hi = lines.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].t <= tMs) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  // 旧扩展 desktop-lyric.js 的歌词关键词清理规则
  function cleanKeyword(raw) {
    let text = String(raw || "");
    text = text.replace(/\ufffd+/g, "");
    text = text.replace(/【[^】]*】/g, " ");
    // 去掉引号时留出空格，避免两边的词粘成一个：「Foo」Bar → Foo Bar。
    text = text.replace(/[「」『』“”‘’"]/g, " ");
    text = text.replace(/[《》]/g, " ");
    text = text.replace(/\[[^\]]*\]/g, " ");
    // 括号里是 feat./ft. 的一律保留内容，那是歌手信息
    text = text.replace(/[（(]([^）)]*?(?:feat\.|ft\.)[^）)]*)[）)]/gi, " $1 ");
    text = text.replace(/[（(][^）)]*[）)]/g, " ");
    text = text.split("__")[0];
    text = text.split(/[｜|]/)[0];
    text = text.replace(
      /原创|首发|官方|完整版|高清|1080p|1080P|720p|4K|中字|中文|MV|mv|动态歌词|无损|钢琴版|纯音乐|翻唱|cover/gi,
      " "
    );
    text = text.replace(/\.(mp4|flv|mkv|webm|avi|mov)\b/gi, " ");
    text = text.split("/")[0];
    return text.replace(/\s+/g, " ").trim();
  }

  function metaField(text, keys) {
    const re = new RegExp(
      "(?:^|[\\n\\r\\s（(【\\[、])(?:" + keys + ")\\s*[:：]\\s*([^\\n\\r，,。；;|/]{1,40})",
      "i"
    );
    const m = re.exec(text || "");
    return m ? m[1].trim() : "";
  }

  function bracketName(text) {
    let m = /《([^》]{1,40})》/.exec(text || "");
    if (m) return m[1].trim();
    m = /「([^」]{1,40})」/.exec(text || "");
    return m ? m[1].trim() : "";
  }

  // 标题常写成「歌手 - 歌名」（也有反过来的）。只有一边带明显的多艺人特征时才重排
  function splitArtistTitle(text) {
    const m = /^(.{1,60}?)\s*[-–—]\s*(.{1,60})$/.exec(String(text || "").trim());
    if (!m) return null;
    const a = m[1].trim();
    const b = m[2].trim();
    const artistLike = /&|×|、|,|feat\.|ft\.|official/i;
    if (!a || !b) return null;
    if (artistLike.test(a) && !artistLike.test(b)) return { title: b, artist: a };
    if (artistLike.test(b) && !artistLike.test(a)) return { title: a, artist: b };
    return null;
  }

  // 关键词：简介里的歌名/歌手优先，其次标题里的书名号，最后才是视频标题；
  // 视频的 singer 是 UP 主，搜歌词时要从关键词里去掉。
  function buildKeyword(song, meta) {
    const s = song || {};
    const m = meta || {};
    const desc = m.desc || "";
    const title = m.title || "";
    const songName = metaField(desc, "歌名|曲名|歌曲名|歌曲|曲目|Song|Title");
  let artist = metaField(desc, "歌手|演唱|原唱|艺人|Artist|Singer|Vocal");
  let kw = "";
  let extracted = false;
  if (songName) {
    kw = cleanKeyword(songName);
    // 原唱字段里常写成「歌手/某某」或「某某 - 其他」，取前面一段
    artist = artist.split(/[\/、]/)[0].trim();
  } else if (window.BiliKeyword && typeof window.BiliKeyword.extractSongInfo === "function") {
    const info = window.BiliKeyword.extractSongInfo(s, m, null);
    const primary = info && Array.isArray(info.queries) && info.queries[0];
    if (primary) {
      kw = primary;
      extracted = true;
    } else {
      kw = cleanKeyword(String(s.name || ""));
    }
  } else {
    kw = cleanKeyword(String(s.name || ""));
  }
    if (!kw) kw = cleanKeyword(bracketName(title) || title);
    if (!kw) kw = String(s.name || "").trim();
    if (artist) {
      const a = cleanKeyword(artist.split(/[\s\-–—]/)[0]);
      if (a && kw.indexOf(a) < 0) kw = kw + " " + a;
    }
  if (!songName && !extracted) {
    const st = splitArtistTitle(kw);
    if (st) kw = st.title + " " + st.artist;
  }
  const owner = String(s.singer || "").trim();
  // 新提取器/简介明确字段已经把歌手判断完了；官方频道本人就是歌手时不能再把歌手删掉。
  if (owner && !extracted && !songName) {
    const esc = owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    kw = kw.replace(new RegExp("(^|\\s)" + esc + "(?=\\s|$)", "g"), " ");
  }
    return kw.replace(/\s+/g, " ").trim();
  }

  // 已经选过歌词的歌，用选择记录的 label（歌名 / 歌手）当关键词
  function keywordFromSelection(rec) {
    if (!rec) return "";
    let kw = String(rec.label || "").trim();
    if (kw) {
      kw = kw
        .replace(/^\s*\d+\.\s*/, "")
        .replace(/\s*\/\s*/g, " ")
        .replace(/\s+-\s+/g, " ");
      // 选择记录的 label 是歌词结果名，可能带 (produced by ...)、【...】 等修饰，
      // 同样过一遍清理规则，避免搜索框里留着括号。
      kw = cleanKeyword(kw);
    }
    if (!kw && rec.name) {
      kw = cleanKeyword(String(rec.name) + (rec.singer ? " " + rec.singer : ""));
    }
    return kw.replace(/\s+/g, " ").trim();
  }

  window.LRC = {
    parseLrc,
    buildTransMap,
    locate,
    cleanKeyword,
    metaField,
    bracketName,
    splitArtistTitle,
    buildKeyword,
    keywordFromSelection,
    decodeEntities,
    parseEnhanced,
    buildCharMap,
    charRatio,
    normalizeWordLines,
    wordPlayedCount,
  };
})();

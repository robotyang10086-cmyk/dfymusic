/* B 站视频标题 → 歌名 / 歌手 / 多组搜索关键词。
 *
 * 规则来自已匹配歌词选择记录里的 label（歌词源给出的「歌名 - 歌手」）与
 * 视频标题、UP 主的对照。纯函数，渲染进程和 Node 测试都可以直接用。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BiliKeyword = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u31f0-\u31ff\uff66-\uff9f]/;
  const HAN_RE = /[\u3400-\u9fff]/;
  const LATIN_RE = /[A-Za-z]/;
  const FEAT_RE = /\b(?:feat\.?|ft\.?|featuring)\b\s*(.+)$/i;
  const CREDIT_RE = /(?:^|\s)(?:produced\s+by|remix|club\s+mix|live|acoustic|instrumental|inst\.?|ver\.?|version|explicit|self\s+cover|remaster(?:ed)?|theme)(?:\s|$)/i;
  const HIRAGANA_RE = /[\u3040-\u309f]/;
  const DESC_ROLE_RE = /(?:作词|作詞|作曲|编曲|編曲|演唱|原唱|歌手|Vocal(?:s)?|Singer|Artist|Arrangement|Arranged\s+by|Producing|Producer|Produced\s+by|Produce[sd]?\s+By|Words\s*(?:&|and)\s*Music|Music\s*&\s*Lyrics|Music|Lyrics|歌\s*[:：])\s*[:：]?\s*/gi;
  const GENERIC_TAG_RE = /(?:字幕|翻译|搬运|完整版|无损|高清|4K|1080|720|60FPS|MV|PV|Live|现场|翻唱|cover|歌词|中日|日语|日文|中字|原创|VOCALOID|ボカロ|ACG|动漫|二次元|治愈向|开口跪|合唱|混音|remix|mad|amv|音乐|歌曲|流行|摇滚|电子|钢琴|伴奏|纯音乐|高音质|无损音质|city\s*pop|j-?pop|anisong|日语歌|BGM|歌单|日推|小众|推荐|分享|听歌|循环|收藏|路上|走路|都是)/i;
  const NOISE_RE = new RegExp(
    [
      "Official\\s*(?:Music\\s*)?Video", "Music\\s*Video", "Official\\s*MV",
      "官方\\s*MV", "官方\\s*(?:高清|完整版)", "高清修复版?", "高清", "超清",
      "无损音质", "无损", "Hi-?res", "2160P", "1080P", "720P", "4K", "8K",
      "中文字幕", "中英字幕", "中日双语字幕", "中日双语", "中日歌词", "中日字幕",
      "双语字幕", "中字", "字幕", "搬运", "附歌词", "歌词版", "完整版", "完整曲",
      "原创歌曲", "原创曲", "原创MV", "原创", "PV付", "新曲", "首发", "修复版",
      "重制版", "高画质", "高音质", "现场版", "Live版", "劇中曲", "剧中曲",
      "插曲", "主题曲", "主題歌", "片头曲", "片尾曲", "エンディング", "オープニング",
      "テーマ", "新单", "单曲", "首播", "Dance\\s+Lesson", "日推歌单", "歌单推荐", "歌单分享",
      "(?<![A-Za-z])(?:MV|PV)(?![A-Za-z])",
      "(?<![A-Za-z])(?:MAD|AMV|MEP)(?![A-Za-z])",
      "(?<![A-Za-z])EP(?![A-Za-z])",
    ].join("|"),
    "gi"
  );
  const ARTIST_NOISE_RE = /(?:official|官方|字幕组|搬运|频道|copyright|music|唱片|工作室|粉丝|_cn|china)/gi;
  const GENERIC_ARTIST_TOKENS = new Set([
    "official", "music", "mv", "pv", "live", "tv", "anime", "feat", "ft",
    "single", "album", "ver", "version", "original", "covered", "cover",
    "ep", "single", "album", "instrumental", "inst", "opening", "ending",
    "频道", "官方", "字幕组", "搬运", "粉丝", "唱片", "工作室", "音乐", "中国",
    "テーマ", "主题曲", "主題歌", "片头曲", "片尾曲", "插曲",
  ]);

  function fold(text) {
    return String(text == null ? "" : text).normalize("NFKC");
  }

  function collapse(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function compact(text) {
    return fold(text).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  }

  function hasKana(text) {
    return KANA_RE.test(String(text || ""));
  }

  function hasHan(text) {
    return HAN_RE.test(String(text || ""));
  }

  function hasLatin(text) {
    return LATIN_RE.test(String(text || ""));
  }

  function stripOuter(text) {
    return collapse(
      String(text || "")
        .replace(/^[\s\-–—~～|｜/／:：·・,，.。!！?？_＿]+/, "")
        .replace(/[\s\-–—~～|｜/／:：·・,，_＿]+$/, "")
    );
  }

  function stripNoise(text) {
    let s = fold(text);
    s = s.replace(/\.(?:mp4|flv|mkv|webm|avi|mov|m4v)\b/gi, " ");
    s = s.replace(/(?:TV动画|TVアニメ|TV ANIMATION)/gi, " ");
    s = s.replace(/\b(?:OP|ED)\d*\b/g, " ");
    s = s.replace(/\b(?:1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th)\s+Single\b/gi, " ");
    s = s.replace(/\bOp\.?\s*\d+\b/gi, " ");
    s = s.replace(/第[0-9一二三四五六七八九十百零〇]+[话話集期]/g, " ");
    s = s.replace(NOISE_RE, " ");
    return stripOuter(collapse(s));
  }

  function splitFeat(text) {
    const s = collapse(text);
    const m = FEAT_RE.exec(s);
    if (!m) return { text: s, featArtists: [], hasFeat: false };
    const rest = s.slice(0, m.index);
    return { text: rest, featArtists: [m[1].trim()], hasFeat: true };
  }

  function cleanFragment(raw) {
    let s = fold(raw);
    const parenFeats = [];
    s = s.replace(/[（(]\s*(?:feat\.?|ft\.?|featuring)\s*([^（()）]+)[）)]/gi, (_, who) => {
      parenFeats.push(who.trim());
      return " ";
    });
    let prev = "";
    while (prev !== s) {
      prev = s;
      s = s.replace(/[（(][^（()）]*[）)]/g, " ");
    }
    s = s.replace(/[（()）【】\[\]「」『』“”"]/g, " ");
    const feat = splitFeat(s);
    let text = stripNoise(feat.text);
    text = stripOuter(collapse(text));
    const featArtists = parenFeats.concat(feat.featArtists || []).filter(Boolean);
    return { text, featArtists, hasFeat: feat.hasFeat || featArtists.length > 0 };
  }

  function metaField(text, keys) {
    const re = new RegExp(
      "(?:^|[\\n\\r\\s（(【\\[、])(?:" + keys + ")\\s*[:：]\\s*([^\\n\\r，,。；;|/]{1,40})",
      "i"
    );
    const m = re.exec(text || "");
    return m ? m[1].trim() : "";
  }

  function parseSelectionLabel(input) {
    let label = typeof input === "string" ? input : String((input && input.label) || "");
    label = collapse(fold(label).replace(/^\s*\d+\.\s*/, ""));
    if (!label) return { title: "", artist: "" };
    const slash = label.indexOf(" / ");
    if (slash >= 0) {
      return { title: label.slice(0, slash).trim(), artist: label.slice(slash + 3).trim() };
    }
    const dash = label.lastIndexOf(" - ");
    if (dash >= 0) {
      return { title: label.slice(0, dash).trim(), artist: label.slice(dash + 3).trim() };
    }
    return { title: label, artist: "" };
  }

  function normalizeArtistToken(raw) {
    let s = fold(raw);
    s = s.replace(/[_＿]+/g, " ");
    s = s.replace(ARTIST_NOISE_RE, " ");
    s = s.replace(/\b(?:TV|OP|ED|PV|MV)\b/g, " ");
    s = stripOuter(collapse(s));
    s = s.replace(/[（(][^）)]*[）)]/g, " ");
    s = stripOuter(collapse(s));
    return s;
  }

  function tokenizeArtists(raw) {
    const out = [];
    const tokens = String(raw || "").split(/[×xX&＆+＋、,，/／|｜丨·・]/);
    for (const token of tokens) {
      const clean = normalizeArtistToken(token);
      if (!clean || compact(clean).length < 2) continue;
      if (GENERIC_ARTIST_TOKENS.has(clean.toLowerCase())) continue;
      if (!out.some((x) => compact(x) === compact(clean))) out.push(clean);
    }
    return out;
  }

  function splitSegments(marked) {
    // 把分隔符换成标记，方便保留“斜杠=歌名在前 / 横杠=歌手在前”的次序信息。
    let s = marked;
    s = s.replace(/\s+[-–—]\s+/g, "\u0001D");
    s = s.replace(/\s*[|｜]\s*/g, "\u0001P");
    s = s.replace(/\s*／\s*/g, "\u0001S");
    s = s.replace(/\s*(?<!\/)\/(?!\/)\s*/g, "\u0001S");
    s = s.replace(/(?<=[\u3040-\u30ff\u3400-\u9fff])-(?=[A-Za-z])|(?<=[A-Za-z])-(?=[\u3040-\u30ff\u3400-\u9fff])/g, "\u0001D");
    const pieces = s.split(/\u0001([DPS])/);
    const out = [];
    let delim = "";
    for (let i = 0; i < pieces.length; i++) {
      if (i % 2 === 0) {
        const text = stripOuter(collapse(pieces[i]));
        if (text) out.push({ text, delim });
      } else {
        delim = pieces[i];
      }
    }
    for (let i = 0; i < out.length; i++) {
      out[i].nextDelim = out[i + 1] ? out[i + 1].delim : "";
    }
    return out;
  }

  function uploaderTokens(uploader) {
    const cleaned = normalizeArtistToken(uploader);
    const tokens = cleaned.split(/[\s\-–—_]+/).filter(Boolean);
    for (const t of cleaned.split(/[×&＆+、,，/／]+/).filter(Boolean)) tokens.push(t);
    const out = [];
    for (const token of tokens) {
      const t = stripOuter(token);
      if (compact(t).length < 2) continue;
      if (GENERIC_ARTIST_TOKENS.has(t.toLowerCase())) continue;
      if (!out.some((x) => compact(x) === compact(t))) out.push(t);
    }
    return out;
  }

  function isNoiseCandidate(text) {
    const c = compact(text);
    if (!c || c.length < 2) return true;
    if (/^\d+$/.test(c)) return true;
    if (["official", "musicvideo", "mv", "pv", "live", "hd", "uhd", "4k", "8k", "hi-res"].includes(c)) return true;
    return false;
  }

  function cleanQuotePrefix(raw) {
    let p = fold(raw);
    p = p.replace(/「[^」]*」|『[^』]*』|“[^”]*”|《[^》]*》/g, " ");
    p = p.replace(/【[^】]*】|［[^］]*］|\[[^\]]*\]/g, " ");
    p = p.replace(/（[^）]*）|\([^)]*\)/g, " ");
    p = stripNoise(p);
    const parts = p.split(/\s+[-–—]\s*|\s*[|｜/／]\s*/).filter(Boolean);
    p = parts.length ? parts[parts.length - 1] : p;
    p = stripOuter(collapse(p));
    p = p.replace(/(?:新曲|单曲|翻唱|歌曲|官方|完整版|主题曲|主題歌|テーマ|片头曲|片尾曲|OP|ED)\s*$/gi, " ");
    p = stripOuter(collapse(p));
    if (!p || p.length > 30) return "";
    if (/(?:一首|新歌|歌曲|单曲|情歌|英文歌|日语歌|中文歌|好听|推荐|分享|翻唱|完整|回忆|怀旧|经典|联手|合作|携手)/.test(p)) return "";
    if (hasHan(p) && hasLatin(p) && p.length > 8) return "";
    if (hasHan(p) && !hasKana(p) && !hasLatin(p) && (p.length > 10 || /[，,。！!？?]/.test(p))) return "";
    return p;
  }

  function extractLatinRuns(text) {
    const out = [];
    const re = /[A-Za-z][A-Za-z0-9'’&.\-]*(?:\s+[A-Za-z][A-Za-z0-9'’&.\-]*)+/g;
    let m;
    while ((m = re.exec(String(text || "")))) {
      const t = stripOuter(collapse(m[0]));
      if (t.split(/\s+/).length < 2 || t.length < 4) continue;
      if (!out.some((x) => compact(x) === compact(t))) out.push(t);
    }
    return out;
  }

  function similarity(a, b) {
    const x = compact(a);
    const y = compact(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    const dp = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = 0; i <= x.length; i++) dp[i][0] = i;
    for (let j = 0; j <= y.length; j++) dp[0][j] = j;
    for (let i = 1; i <= x.length; i++) {
      for (let j = 1; j <= y.length; j++) {
        const cost = x[i - 1] === y[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return 1 - dp[x.length][y.length] / Math.max(x.length, y.length);
  }

  function normalizeBiliTag(raw) {
    let s = raw && typeof raw === "object" ? (raw.tag_name || raw.name || "") : raw;
    s = fold(s).trim();
    const m = /^发现《(.+)》$/.exec(s);
    if (m) s = m[1].trim();
    return s;
  }

  function isGenericTag(raw) {
    const text = String(raw || "").trim();
    if (!text) return true;
    const c = compact(text);
    if (!c || c.length < 2) return true;
    return GENERIC_TAG_RE.test(text);
  }

  function splitCreditAliases(raw) {
    const s = fold(raw)
      .replace(/https?:\/\/\S+/gi, " ")
      .replace(/@[A-Za-z0-9_]+/g, " ")
      .replace(/#\S+/g, " ")
      .replace(/[|｜].*$/, " ")
      .trim();
    if (!s) return [];
    const out = [];
    const main = s.replace(/\s*[（(][^）)]*[）)]\s*/g, " ");
    for (const p of main.split(/[、,，/／|｜]+/)) {
      const t = stripOuter(collapse(p));
      if (t) out.push(t);
    }
    for (const m of s.matchAll(/[（(]([^）)]+)[）)]/g)) {
      for (const p of m[1].split(/[、,，/／&＆]+/)) {
        const t = stripOuter(
          collapse(p).replace(/^(?:CV|声优|聲優|配音|Vo\.?|Vocal)\s*[:：]\s*/i, "")
        );
        if (t) out.push(t);
      }
    }
    return out.filter((x) => compact(x).length >= 2);
  }

  function parseDescriptionHints(desc) {
    const titles = [];
    const artists = [];
    const singers = [];
    const lines = String(desc || "").replace(/\r/g, "").split("\n");
    for (const rawLine of lines) {
      let line = rawLine.replace(/https?:\/\/\S+/gi, " ").replace(/#\S+/g, " ");
      line = collapse(line);
      if (!line) continue;
      DESC_ROLE_RE.lastIndex = 0;
      const matches = Array.from(line.matchAll(DESC_ROLE_RE));
      if (!matches.length) {
        if (/^\s*[-–—•·▪]\s*/.test(line)) continue;
        if (line.length <= 110 && !/[。！？!?\n]/.test(line) && !/[：:]/.test(line) && !/^\d{1,3}:\d{2}/.test(line)) {
          let sep = -1;
          for (const s of [" - ", " – ", " — "]) {
            const at = line.lastIndexOf(s);
            if (at > sep) sep = at;
          }
          if (sep > 0) {
            const before = line.slice(0, sep).trim();
            const after = line.slice(sep + 3).trim();
            if (before && after && after.length <= 50 && !/^\d+$/.test(compact(after))) {
              titles.push(before);
              artists.push(after);
              singers.push(after);
            }
          }
        }
        continue;
      }
      for (let i = 0; i < matches.length; i++) {
        const start = matches[i].index + matches[i][0].length;
      const end = i + 1 < matches.length ? matches[i + 1].index : line.length;
      const value = line.slice(start, end).trim();
      if (value) {
        artists.push(value);
        if (/^(?:演唱|原唱|歌手|Vocal|Singer|Artist|歌\s*[:：])/i.test(matches[i][0].trim())) {
          singers.push(value);
        }
      }
      }
      const first = matches[0];
      let prefix = line.slice(0, first.index).trim();
      prefix = prefix.replace(/^[\s【\[（(、:：\-–—]+|[\s】\]）),，。]+$/g, " ").trim();
      let sepIndex = -1;
      for (const sep of [" - ", " – ", " — "]) {
        const at = prefix.lastIndexOf(sep);
        if (at > sepIndex) sepIndex = at;
      }
      if (sepIndex >= 0) {
        const before = prefix.slice(0, sepIndex).trim();
        const after = prefix.slice(sepIndex + 3).trim();
        if (before && after) {
          const kanaTail = /([\u3040-\u30ff][^\n，,。；;]{0,60})$/.exec(before);
          const pieces = before.split(/[：:]\s*|\s{2,}/);
          const titlePart = kanaTail ? kanaTail[1].trim() : (pieces[pieces.length - 1] || before).trim();
          if (titlePart) titles.push(titlePart);
          artists.push(after);
          singers.push(after);
        }
      }
    }
    return { titles, artists, singers };
  }

  function extractSongInfo(song, meta, selection) {
    const s = song && typeof song === "object" ? song : {};
    const titleRaw = fold(s.name || "").replace(/^\s+|\s+$/g, "");
    const uploaderRaw = String(s.singer || "").trim();
    const uploader = normalizeArtistToken(uploaderRaw);
    const upTokens = uploaderTokens(uploaderRaw);
    const metaDesc = meta && typeof meta.desc === "string" ? meta.desc : "";
    const explicitTitle = metaDesc ? metaField(metaDesc, "歌名|曲名|歌曲名|歌曲|曲目|Song|Title") : "";
    const explicitArtist = metaDesc ? metaField(metaDesc, "歌手|演唱|原唱|艺人|Artist|Singer|Vocal") : "";
    const descHints = parseDescriptionHints(metaDesc);
    const rawTags = meta && Array.isArray(meta.tags) ? meta.tags : [];
    const tags = [];
    for (const rawTag of rawTags) {
      const rawText = fold(
        rawTag && typeof rawTag === "object" ? (rawTag.tag_name || rawTag.name || "") : rawTag
      ).trim();
      const tag = normalizeBiliTag(rawTag);
      if (tag) {
        const existing = tags.find((x) => compact(x.text) === compact(tag));
        const auto = /^发现《.+》$/.test(rawText);
        if (existing) {
          if (!auto) existing.auto = false;
        } else {
          tags.push({ text: tag, auto });
        }
      }
    }

    if (explicitTitle) {
      const ct = cleanFragment(explicitTitle);
      const ca = cleanFragment(explicitArtist || "");
      const title = ct.text || explicitTitle;
      const artistPool = [];
      if (explicitArtist) artistPool.push(...tokenizeArtists(ca.text || explicitArtist));
      for (const raw of descHints.singers) artistPool.push(...splitCreditAliases(raw));
      for (const raw of descHints.artists) artistPool.push(...splitCreditAliases(raw));
      const artists = [];
      for (const a of artistPool) {
        if (a && !artists.some((x) => compact(x) === compact(a))) artists.push(a);
      }
      const queries = [];
      if (title) {
        if (artists.length) queries.push(title + " " + artists[0]);
        queries.push(title);
      }
      return { title, artist: artists[0] || "", artists, aliases: [], queries, source: "desc" };
    }

    // 1. 找出引号 / 括号里的候选，并从主标题中移除，避免它们干扰分段。
    const quoteRe = /「([^」]+)」|『([^』]+)』|“([^”]+)”|《([^》]+)》/g;
    const bracketRe = /【([^】]+)】|［([^］]+)］|(?<![\w])\[([^\]]+)\]/g;
    const parenRe = /（([^）]+)）|\(([^)]+)\)/g;
    const titleCands = [];
    const bracketSpans = [];
    const parenSpans = [];
    const quotePrefixes = [];
    function addTitle(raw, source, context) {
      const c = cleanFragment(raw);
      if (!c.text || isNoiseCandidate(c.text)) return;
      if (source === "paren" && CREDIT_RE.test(c.text)) return;
      titleCands.push({
        text: c.text, source, hasFeat: c.hasFeat, featArtists: c.featArtists,
        before: (context && context.before) || "", after: (context && context.after) || "",
        similarity: Number((context && context.similarity) || 0),
        autoTag: !!(context && context.auto),
      });
    }
    function scanInnerParens(inner) {
      let m;
      parenRe.lastIndex = 0;
      while ((m = parenRe.exec(inner))) {
        const raw = (m[1] || m[2] || "").trim();
        if (raw) parenSpans.push(raw);
      }
    }
    let m;
    while ((m = quoteRe.exec(titleRaw))) {
      const raw = (m[1] || m[2] || m[3] || m[4] || "").trim();
      if (!raw) continue;
      const source = m[4] !== undefined ? "angle" : m[3] !== undefined ? "softquote" : "quote";
      quotePrefixes.push(titleRaw.slice(0, m.index));
      addTitle(raw, source, {
        before: titleRaw.slice(Math.max(0, m.index - 18), m.index),
        after: titleRaw.slice(quoteRe.lastIndex, quoteRe.lastIndex + 18),
      });
      scanInnerParens(raw);
    }
    let working = titleRaw.replace(quoteRe, " ");
    bracketRe.lastIndex = 0;
    while ((m = bracketRe.exec(working))) {
      const raw = (m[1] || m[2] || m[3] || "").trim();
      if (raw) bracketSpans.push(raw);
    }
    working = working.replace(bracketRe, " ");
    parenRe.lastIndex = 0;
    while ((m = parenRe.exec(working))) {
      const raw = (m[1] || m[2] || "").trim();
      if (raw) parenSpans.push(raw);
    }
    working = working.replace(parenRe, " ");
    for (const raw of parenSpans) {
      addTitle(raw, "paren");
    }

    // 2. 从主标题里清理说明文字并分段。
    let marked = stripNoise(working);
    let segments = splitSegments(marked);
    const expanded = [];
    for (const seg of segments) {
      let text = stripNoise(seg.text);
      if (!text) continue;
      // 处理 "YOASOBI アイドル" 这类 UP 主/歌手写在开头的标题。
      let splitDone = false;
      for (const token of upTokens) {
        if (compact(token).length < 2) continue;
        const ct = compact(text);
        const ctoken = compact(token);
        if (ct.startsWith(ctoken) && ct.length > ctoken.length) {
          // 用原始大小写/文字切分，保留剩下的标题。
          const lower = fold(text).toLowerCase();
          const at = lower.indexOf(fold(token).toLowerCase());
          if (at === 0) {
            const rest = stripOuter(text.slice(token.length));
            if (rest && compact(rest).length >= 1) {
              expanded.push({ text: token, delim: seg.delim, nextDelim: "D", fromUploader: true });
              expanded.push({ text: rest, delim: "D", nextDelim: seg.nextDelim });
              splitDone = true;
              break;
            }
          }
        }
      }
      if (splitDone) continue;
      // 中文歌手名紧贴英文歌名，或英文歌名后接中文歌手名。
      const scriptSplit = /^([\u3040-\u30ff\u3400-\u9fff々ー・]{2,})\s+([A-Za-z][^\u3040-\u30ff\u3400-\u9fff]*)$/.exec(text);
      const scriptSplit2 = /^([A-Za-z][^\u3040-\u30ff\u3400-\u9fff]+?)\s+([\u3040-\u30ff\u3400-\u9fff々ー・]{2,})$/.exec(text);
      if (scriptSplit) {
        expanded.push({ text: scriptSplit[1], delim: seg.delim, nextDelim: "D" });
        expanded.push({ text: scriptSplit[2], delim: "D", nextDelim: seg.nextDelim });
      } else if (scriptSplit2) {
        expanded.push({ text: scriptSplit2[1], delim: seg.delim, nextDelim: "D" });
        expanded.push({ text: scriptSplit2[2], delim: "D", nextDelim: seg.nextDelim });
      } else {
        expanded.push({ text, delim: seg.delim, nextDelim: seg.nextDelim });
      }
    }
    expanded.forEach((seg, order) => {
      seg.order = order;
      const feat = splitFeat(seg.text);
      const main = stripNoise(feat.text);
      if (main) {
        const c = {
          text: main, source: "segment", delim: seg.delim, nextDelim: seg.nextDelim,
          order, hasFeat: feat.hasFeat, fromUploader: !!seg.fromUploader,
        };
        if (!isNoiseCandidate(main)) titleCands.push(c);
        seg.featArtists = feat.featArtists;
        seg.hasFeat = feat.hasFeat;
        seg.text = main;
      } else {
        seg.text = "";
      }
    });

    const baseTitleCands = titleCands.slice();
    function roughTitleScore(c) {
      let score = 0;
      if (hasKana(c.text)) score += 12;
      else if (hasLatin(c.text) && !hasHan(c.text)) score += 5;
      else if (hasLatin(c.text)) score += 2;
      if (c.source === "quote") score += 10;
      else if (c.source === "softquote") score += 2;
      else if (c.source === "angle") score += 5;
      else if (c.source === "segment") {
        score += 4;
        if (c.nextDelim === "S") score += 3;
        if (c.delim === "S") score -= 3;
        else if (c.delim === "D") score += c.order === 0 ? -1 : 3;
        if (c.nextDelim === "D" && c.order === 0) score -= 3;
        if (c.fromUploader) score -= 3;
        if (c.hasFeat) score -= 5;
      } else if (c.source === "paren") {
        score += 1;
      }
      if (upTokens.some((t) => compact(t) === compact(c.text))) score -= 8;
      if (uploader && compact(c.text) === compact(uploader)) score -= 10;
      return score;
    }
    const baseBestTitleCand = baseTitleCands
      .slice()
      .sort((a, b) => roughTitleScore(b) - roughTitleScore(a))[0] || null;
    const baseBestHanOnly = !!(
      baseBestTitleCand &&
      hasHan(baseBestTitleCand.text) &&
      !hasKana(baseBestTitleCand.text) &&
      !hasLatin(baseBestTitleCand.text)
    );

    // 简介里的歌名/歌手和视频标签作为补充；标签只补候选，不让泛用标签抢主标题。
    const descArtistCompacts = new Set();
    for (const raw of descHints.artists) {
      for (const a of splitCreditAliases(raw)) {
        if (compact(a).length >= 2) descArtistCompacts.add(compact(a));
      }
    }
    for (const rawTitle of descHints.titles) addTitle(rawTitle, "desc");
    const baseTitleCompacts = titleCands
      .filter((c) => c.source !== "desc" && c.source !== "tag")
      .map((c) => c.text);
    const baseHasKanaTitle = titleCands.some((c) => c.source !== "tag" && hasKana(c.text));
    const baseHasHanTitle = titleCands.some((c) => c.source !== "tag" && hasHan(c.text));
    const baseOnlyLatinTitle =
      !baseHasKanaTitle &&
      !baseHasHanTitle &&
      titleCands.some((c) => c.source !== "tag" && hasLatin(c.text));
    const hasStrongQuotedTitle = titleCands.some(
      (c) => c.source === "quote" || c.source === "softquote" || c.source === "angle" || c.source === "desc"
    );
    const knownArtistCompacts = new Set();
    if (uploader) knownArtistCompacts.add(compact(uploader));
    for (const t of upTokens) knownArtistCompacts.add(compact(t));
    for (const raw of bracketSpans) {
      for (const piece of raw.split(/[\/／|｜丨]+/)) {
        const clean = stripNoise(piece);
        if (!clean) continue;
        for (const part of normalizeArtistToken(clean).split(/[×&＆+＋、,，]+/)) {
          if (compact(part).length >= 2) knownArtistCompacts.add(compact(part));
        }
      }
    }
    for (const raw of descHints.singers.concat(descHints.artists)) {
      for (const alias of splitCreditAliases(raw)) {
        if (compact(alias).length >= 2) knownArtistCompacts.add(compact(alias));
      }
    }
    for (const c of titleCands) {
      if (c.source === "segment" && c.nextDelim === "D" && compact(c.text).length >= 2) {
        knownArtistCompacts.add(compact(c.text));
      }
    }
    for (const tagObj of tags) {
      const tag = tagObj.text;
      const cleanTag = cleanFragment(tag).text;
      if (!cleanTag || isNoiseCandidate(cleanTag) || isGenericTag(tag) || isGenericTag(cleanTag)) continue;
      if (/\s/.test(cleanTag)) continue;
      if (tagObj.auto) {
        // 「发现《…》」可信度较高，但只在视频标题本身像中文译名/英文噪声时用于主标题。
        if (!(baseBestHanOnly && hasKana(cleanTag))) continue;
      } else if (baseOnlyLatinTitle || (baseHasKanaTitle && !hasStrongQuotedTitle)) {
        continue;
      }
      const ct = compact(cleanTag);
      if (descArtistCompacts.has(ct) || upTokens.some((t) => compact(t) === ct)) continue;
      if (knownArtistCompacts.has(ct)) continue;
      if (uploader && ct === compact(uploader)) continue;
      const sim = Math.max(0, ...baseTitleCompacts.map((x) => similarity(cleanTag, x)));
      if (!hasKana(cleanTag) && sim < 0.6) continue;
      addTitle(cleanTag, "tag", { similarity: sim, auto: tagObj.auto });
    }

    // 3. 选主歌名：假名候选优先；引号/括号次之；斜杠前优先，横杠后优先。
    const bracketCompacts = new Set();
    for (const raw of bracketSpans) {
      for (const piece of raw.split(/[\/／|｜丨]+/)) {
        const clean = stripNoise(piece);
        if (!clean) continue;
        for (const part of normalizeArtistToken(clean).split(/[×&＆+＋、,，]+/)) {
          if (compact(part).length >= 2) bracketCompacts.add(compact(part));
        }
      }
    }
    const hasBaseSegmentTitle = titleCands.some((c) => c.source === "segment" && !c.fromUploader);
    let best = null;
    for (const c of titleCands) {
      let score = 0;
      if (c.hasFeat && c.source === "segment") score -= 5;
      if (hasKana(c.text)) score += 12;
      else if (hasLatin(c.text) && !hasHan(c.text)) score += 5;
      else if (hasLatin(c.text)) score += 2;
      if (c.source === "segment" || c.source === "quote" || c.source === "softquote" || c.source === "angle") {
        score += 4;
      }
      if (c.source === "quote") score += 10;
      else if (c.source === "desc") score += 12;
      else if (c.source === "softquote") score += 2;
      else if (c.source === "angle") score += 5;
      else if (c.source === "tag") {
        score += 4;
        if (HIRAGANA_RE.test(c.text)) score += 6;
        if (c.similarity >= 0.6) score += 2;
        if (c.autoTag) score += 8;
      }
      else if (c.source === "paren") {
        score += 1;
        if (!hasKana(c.text) && hasBaseSegmentTitle) score -= 5;
      }
      else {
        if (c.nextDelim === "S") score += 3;
        if (c.delim === "S") score -= 3;
        else if (c.delim === "D") score += c.order === 0 ? -1 : 3;
        if (c.nextDelim === "D" && c.order === 0) score -= 3;
        if (c.fromUploader) score -= 3;
      }
      if (c.source === "quote") {
        if (/(?:ED|OP|主題歌|主题曲|テーマ|片尾曲|片头曲|插曲|插入曲)\s*$/i.test(c.before)) score += 7;
        if (/^\s*(?:ED|OP|主題歌|主题曲|テーマ|片尾曲|片头曲|插曲|插入曲)/i.test(c.after)) score -= 7;
      }
      const len = c.text.length;
      if (len > 40) score -= 3;
      if (len > 60) score -= 3;
      if (upTokens.some((t) => compact(t) === compact(c.text))) score -= 8;
      if (uploader && compact(c.text) === compact(uploader)) score -= 10;
      if (bracketCompacts.has(compact(c.text))) score -= 18;
      if (c.featArtists && c.featArtists.length) score -= 1;
      if (!best || score > best.score) best = { ...c, score };
    }
    if (!best) {
      const fallback = stripNoise(working) || titleRaw;
      best = { text: fallback || "(无标题)", source: "fallback", score: 0 };
    }
    const title = best.text;
    const titleCompact = compact(title);
    const aliases = [];
    function addAlias(text) {
      const t = stripOuter(collapse(text));
      if (!t || compact(t) === titleCompact) return;
      if (!aliases.some((x) => compact(x) === compact(t))) aliases.push(t);
    }
    const baseAliasCands = baseTitleCands
      .filter(
        (c) =>
          (c.source === "segment" || c.source === "quote" || c.source === "angle") &&
          !c.fromUploader &&
          !(c.source === "segment" && c.nextDelim === "D" && c.order === 0) &&
          !knownArtistCompacts.has(compact(c.text))
      )
      .sort((a, b) => roughTitleScore(b) - roughTitleScore(a));
    if (baseAliasCands.length) {
      const topRough = roughTitleScore(baseAliasCands[0]);
      for (const c of baseAliasCands) {
        if (roughTitleScore(c) >= topRough - 2) addAlias(c.text);
        if (aliases.length >= 2) break;
      }
    }
    for (const tagObj of tags) {
      if (!tagObj.auto) continue;
      const autoText = cleanFragment(tagObj.text).text;
      if (
        autoText &&
        !isNoiseCandidate(autoText) &&
        !isGenericTag(tagObj.text) &&
        !isGenericTag(autoText) &&
        !knownArtistCompacts.has(compact(autoText))
      ) {
        addAlias(autoText);
      }
    }
    for (const c of titleCands) {
      if (c.source === "segment") continue;
      addAlias(c.text);
    }
    const aliasCompacts = new Set(aliases.map((x) => compact(x)));

    // 4. 歌手候选：独立段、括号标签、feat. 以及 UP 主。
    const artistCands = [];
    function addArtist(raw, score, source) {
      let text = normalizeArtistToken(raw);
      if (!text || compact(text).length < 2) return;
      if (/^i+$/i.test(compact(text))) return;
      if (GENERIC_ARTIST_TOKENS.has(text.toLowerCase())) return;
      if (compact(text) === titleCompact) return;
      const parts = text.split(/[×&＆+＋、,，/／|｜丨]+/).map((x) => stripOuter(x)).filter((x) => compact(x).length >= 2);
      for (const part of parts) {
        if (GENERIC_ARTIST_TOKENS.has(part.toLowerCase())) continue;
        if (compact(part) === titleCompact) continue;
        const existing = artistCands.find((x) => compact(x.text) === compact(part));
        if (existing) existing.score = Math.max(existing.score, score);
        else artistCands.push({ text: part, score, source });
      }
    }
    for (const seg of expanded) {
      if (!seg.text) continue;
      if (compact(seg.text) === titleCompact) continue;
      if (aliasCompacts.has(compact(seg.text))) continue;
      const feat = splitFeat(seg.text);
      const main = stripNoise(feat.text);
      if (main) {
        if (aliasCompacts.has(compact(main))) continue;
        const hanOnly = hasHan(main) && !hasKana(main) && !hasLatin(main);
        const longMixed = hasHan(main) && hasLatin(main) && main.length > 8;
        if (hanOnly && (main.length > 10 || /[，,。！!？?]/.test(main))) continue;
        if (longMixed) continue;
        if (main.length > 30) continue;
        let score = 5;
        if (best.source === "segment" && typeof best.order === "number") {
          if (seg.order < best.order) score += 5;
          else if (seg.order > best.order) score += 3;
        } else if (best.source !== "segment") {
          score += seg.delim === "S" ? 5 : 1;
          if (seg.nextDelim === "D" && seg.order === 0) score += 4;
        }
        if (hasKana(main) || hasLatin(main)) score += 2;
        if (hasKana(main)) score += 2;
        if (seg.featArtists && seg.featArtists.length) score += 2;
        if (main.length > 30) score -= 3;
        addArtist(main, score, "segment");
      }
      for (const fa of feat.featArtists || []) addArtist(fa, 7, "feat");
      for (const fa of seg.featArtists || []) addArtist(fa, 7, "feat");
    }
    for (const raw of bracketSpans) {
      for (const token of raw.split(/[\/／|｜丨]+/)) {
        const clean = stripNoise(token);
        if (!clean || isNoiseCandidate(clean)) continue;
        addArtist(clean, 4 + (hasKana(clean) || hasLatin(clean) ? 2 : 0), "bracket");
      }
    }
    for (const raw of parenSpans) {
      if (/\b(?:feat\.?|ft\.?|featuring)\b/i.test(raw)) {
        const feat = splitFeat(raw.replace(/^[（(]|[）)]$/g, ""));
        for (const fa of feat.featArtists || []) addArtist(fa, 7, "feat");
      }
    }
    for (const raw of quotePrefixes) {
      const p = cleanQuotePrefix(raw);
      if (p && !compact(p).includes(titleCompact) && !titleCompact.includes(compact(p))) {
        addArtist(p, 9, "quotePrefix");
      }
    }
    for (const run of extractLatinRuns(stripNoise(working))) {
      if (aliasCompacts.has(compact(run)) || compact(run) === titleCompact) continue;
      addArtist(run, 6, "latinRun");
    }
    for (const raw of descHints.singers) {
      for (const alias of splitCreditAliases(raw)) {
        if (compact(alias) !== titleCompact) addArtist(alias, 15, "desc");
      }
    }
    for (const raw of descHints.artists) {
      for (const alias of splitCreditAliases(raw)) {
        if (compact(alias) !== titleCompact) addArtist(alias, 12, "desc");
      }
    }
    for (const tagObj of tags) {
      if (tagObj.auto) continue;
      const tag = tagObj.text;
      const cleanTag = cleanFragment(tag).text;
      if (!cleanTag || isNoiseCandidate(cleanTag) || isGenericTag(tag) || isGenericTag(cleanTag)) continue;
      const ct = compact(cleanTag);
      if (ct === titleCompact) continue;
      const hanOnlyTag = hasHan(cleanTag) && !hasKana(cleanTag) && !hasLatin(cleanTag);
      if (hanOnlyTag && !artistCands.some((c) => compact(c.text) === ct)) continue;
      addArtist(
        cleanTag,
        5 + (hasKana(cleanTag) || hasLatin(cleanTag) ? 2 : 0) + (hasKana(cleanTag) ? 4 : 0),
        "tag"
      );
    }
    if (uploader) {
      addArtist(uploader, 1, "uploader");
      for (const t of upTokens) addArtist(t, 1, "uploader");
    }
    for (const c of artistCands) {
      if (!uploader || c.source === "uploader") continue;
      if (compact(uploader).includes(compact(c.text)) || compact(c.text).includes(compact(uploader))) c.score += 4;
      if (upTokens.some((t) => compact(t) === compact(c.text))) c.score += 2;
    }
    artistCands.sort((a, b) => b.score - a.score);
    const artists = [];
    for (const c of artistCands) {
      if (!artists.some((x) => compact(x) === compact(c.text))) artists.push(c.text);
    }

    // 5. 生成按优先级排列的搜索词；主要规则是日语原题排前，中文译名/英文副题作为后备。
    const queries = [];
    function addQuery(text) {
      const q = collapse(text);
      if (!q || compact(q).length < 2) return;
      if (!queries.some((x) => compact(x) === compact(q))) queries.push(q);
    }
    const topArtists = artists.slice(0, 4);
    if (selection) {
      const parsed = parseSelectionLabel(selection);
      if (parsed.title) {
        if (parsed.artist) addQuery(parsed.title + " " + parsed.artist);
        addQuery(parsed.title + (topArtists[0] ? " " + topArtists[0] : ""));
      }
    }
    const onlyUploader = !artistCands.some((c) => c.source !== "uploader");
    const uploaderLooksArtist = !!uploader && !hasHan(uploader) && (hasKana(uploader) || hasLatin(uploader));
    const uploaderFirst = onlyUploader && uploaderLooksArtist;
    if (topArtists[0] && (!onlyUploader || uploaderFirst)) addQuery(title + " " + topArtists[0]);
    addQuery(title);
    if (topArtists[0] && onlyUploader && !uploaderFirst) addQuery(title + " " + topArtists[0]);
    for (const artist of topArtists.slice(1)) addQuery(title + " " + artist);
    for (const alt of aliases.slice(0, 3)) {
      if (topArtists[0]) addQuery(alt + " " + topArtists[0]);
      addQuery(alt);
    }
    if (uploader && !topArtists.some((a) => compact(a) === compact(uploader))) {
      addQuery(title + " " + uploader);
    }
    return {
      title,
      artist: topArtists[0] || "",
      artists: artists.slice(0, 5),
      aliases,
      queries: queries.slice(0, 10),
      source: best.source,
    };
  }

  return {
    fold,
    compact,
    hasKana,
    stripNoise,
    parseSelectionLabel,
    extractSongInfo,
  };
});

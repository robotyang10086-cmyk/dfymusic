/* 歌词面板：显示当前歌词、搜索候选、选择、偏移与清除（经典脚本，挂在 window.Lyrics） */
(function () {
  const LRC = window.LRC;
  const UI = window.UI;

  function lyricSourceLabel(hit) {
    const id = String((hit && hit.id) || "");
    let src = String((hit && hit.source) || "").toLowerCase();
    if (id.startsWith("qq:")) src = "qq";
    else if (id.startsWith("kg:")) src = "kugou";
    else if (id.startsWith("netease:")) src = "netease";
    else if (!src) src = "netease";
    if (src === "qq") return "QQ";
    if (src === "kugou" || src === "kg") return "酷狗";
    if (src === "netease" || src === "163" || src === "wy") return "网易云";
    return src || "未知来源";
  }

  window.Lyrics = {
    bridge: null,
    getAudio: null,
    els: {},
    song: null,
    state: {
      token: 0,
      connected: false,
      lrcText: "",
      transText: "",
      lines: [],
      transLines: [],
      transMap: [],
      charMap: new Map(),
      wordLines: [],
      wordEls: [],
      activeIdx: -1,
      offset: 0,
      globalOffset: 0,
      offsetStep: 100,
      selection: null,
      picking: false,
      autoBusy: false,
      userScrollUntil: 0,
      autoKeyword: null,
      autoPickAttempted: false,
      autoCancel: false,
      keywordLocked: false,
      keywordFromSelection: false,
      metaPromise: null,
    },

    init(opts) {
      this.bridge = opts.bridge;
      this.getAudio = opts.getAudio;
      const $ = UI.$;
      this.els = {
        songName: $("lyricsSongName"),
        state: $("lyricsState"),
        scroll: $("lyricsScroll"),
        lines: $("lyricsLines"),
        results: $("lyricsResults"),
        search: $("lyricSearchInput"),
        btnSearch: $("btnLyricSearch"),
        btnReset: $("btnLyricReset"),
        btnRefresh: $("btnLyricRefresh"),
        btnUpload: $("btnLyricUpload"),
        current: $("lyricCurrent"),
        offset: $("offsetInput"),
        btnApply: $("btnApplyOffset"),
        btnAuto: $("btnAutoOffset"),
        btnClear: $("btnClearLyric"),
      };
      this.state.connected = this.bridge.status === "connected";

      this.els.btnRefresh.addEventListener("click", () => this.refresh());
      this.els.btnUpload.addEventListener("click", () => this.uploadLocalFile());
      this.els.btnApply.addEventListener("click", () => this.applyOffset());
      this.els.offset.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          this.applyOffset();
          return;
        }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          if (!this.state.selection) return;
          const step = Number(this.els.offset.step) || 100;
          const cur = Number(this.els.offset.value) || 0;
          const next = cur + (e.key === "ArrowUp" ? step : -step);
          this.els.offset.value = String(next);
          this.applyOffset(true);
        }
      });
      this.els.btnAuto.addEventListener("click", () => this.autoOffset());
      this.els.btnClear.addEventListener("click", () => this.clearSelection());
      this.els.btnSearch.addEventListener("click", () => {
        this.state.autoCancel = true;
        this.search();
      });
      this.els.btnReset.addEventListener("click", () => this.resetKeyword());
      this.els.search.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          this.state.autoCancel = true;
          this.search();
        }
      });
      this.els.search.addEventListener("input", () => {
        this.state.autoKeyword = null;
        this.state.autoCancel = true;
      });
      this.els.scroll.addEventListener("wheel", () => {
        this.state.userScrollUntil = Date.now() + 3500;
      });
      this.els.scroll.addEventListener("touchmove", () => {
        this.state.userScrollUntil = Date.now() + 3500;
      });

      this.bridge.on("status", (s) => {
        if (s === "connected") this.handleConnected();
        else if (s === "disconnected") this.handleDisconnected();
      });
      this.bridge.on("message", (msg) => {
        if (msg && msg.type === "offset_set") this.onOffsetBroadcast(msg);
      });

      this.setSelectionUi();
      this.refreshOffsetStep();
      if (window.desktop && typeof window.desktop.onConfigChanged === "function") {
        window.desktop.onConfigChanged((cfg) => {
          this.applyOffsetStepConfig(cfg);
          this.applyGlobalOffset(cfg && cfg.global_offset);
        });
      }
    },

    applyOffsetStepConfig(cfg) {
      let n = Math.round(Number(cfg && cfg.offset_step));
      if (!Number.isFinite(n)) n = 100;
      const step = Math.max(10, Math.min(1000, n));
      this.state.offsetStep = step;
      if (this.els.offset) this.els.offset.step = String(step);
    },

    refreshOffsetStep() {
      if (!window.desktop || typeof window.desktop.getConfig !== "function") return;
      window.desktop
        .getConfig()
        .then((cfg) => {
          this.applyOffsetStepConfig(cfg);
          this.applyGlobalOffset(cfg && cfg.global_offset);
        })
        .catch(() => {});
    },

    applyGlobalOffset(value) {
      const n = Math.round(Number(value));
      const next = Number.isFinite(n) ? Math.max(-5000, Math.min(5000, n)) : 0;
      if (next === this.state.globalOffset) return;
      this.state.globalOffset = next;
      try {
        this.sync(Number(this.getAudio().currentTime) || 0);
      } catch (err) {
        /* 音频还没准备好时等待下一次同步 */
      }
    },

    effectiveOffset() {
      return (Number(this.state.offset) || 0) + (Number(this.state.globalOffset) || 0);
    },

    handleConnected() {
      this.state.connected = true;
      if (this.song) {
        this.els.state.textContent = "正在读取歌词…";
        this.els.state.hidden = false;
        this.els.scroll.hidden = true;
        this.loadForSong(this.song, this.state.token);
      }
    },

    handleDisconnected() {
      this.state.connected = false;
      if (this.song && !this.state.lines.length) {
        this.showState("歌词服务已断开，等待重新连接…");
      }
    },

    showState(text) {
      this.els.state.textContent = String(text || "");
      this.els.state.hidden = false;
    },

    currentLrc() {
      return this.state.lrcText;
    },

    currentOffset() {
      return Number(this.state.offset) || 0;
    },

    // 给桌面歌词窗口用的当前帧（与旧 main.py Bridge._draw 的取行 / 卡拉 OK 比例一致）
    frame(timeSec) {
      const lines = this.state.lines;
      if (!lines.length) {
        return {
          visible: false, prev: "", cur: "", next: "", trans: "", ratio: 0,
          words: [], wordPlayed: 0, pair: [],
        };
      }
      const tMs = (Number(timeSec) || 0) * 1000 + this.effectiveOffset();
      const idx = LRC.locate(lines, tMs);
      let prev = "";
      let cur = "";
      let next = "";
      let trans = "";
      let ratio = 0;
      let words = [];
      let wordPlayed = 0;
      if (idx < 0) {
        cur = lines[0].text;
        next = lines.length > 1 ? lines[1].text : "";
      } else {
        prev = idx > 0 ? lines[idx - 1].text : "";
        cur = lines[idx].text;
        next = idx + 1 < lines.length ? lines[idx + 1].text : "";
        const start = lines[idx].t;
        const end = idx + 1 < lines.length ? lines[idx + 1].t : start + 4000;
        const chars = this.state.charMap.get(start);
        if (chars && chars.length) ratio = LRC.charRatio(chars, tMs);
        else ratio = Math.max(0, Math.min(1, (tMs - start) / Math.max(1, end - start)));
        // 逐词歌词：把当前行的词和已唱词数交给桌面歌词窗口。
        // 只有词文本拼起来和当前行完全一致时才启用，避免显示错位。
        if (
          Array.isArray(lines[idx].words) &&
          lines[idx].words.length &&
          lines[idx].words.map((word) => word.text).join("") === cur
        ) {
          words = lines[idx].words;
          wordPlayed = LRC.wordPlayedCount(words, tMs);
          ratio = Math.min(1, wordPlayed / Math.max(1, words.length));
        }
        trans = this.state.transMap[idx] || "";
        if (!trans && this.state.transLines.length) {
          let best = "";
          let bestDiff = 3000;
          for (const row of this.state.transLines) {
            const diff = Math.abs(row.t - tMs);
            if (diff < bestDiff) {
              bestDiff = diff;
              best = row.text;
            }
          }
          trans = best;
        }
      }
      // 双句显示：每两句一组。第一句和第二句同时给出文字、翻译和各自的进度；
      // 只有第二句也唱完后，idx 越过这一组，才会换成下两句。
      const pair = [];
      const pairStart = idx >= 0 ? Math.floor(idx / 2) * 2 : 0;
      for (let k = pairStart; k < pairStart + 2 && k < lines.length; k++) {
        const line = lines[k];
        let pTrans = this.state.transMap[k] || "";
        if (!pTrans && this.state.transLines.length) {
          let best = "";
          let bestDiff = 3000;
          const targetT = k === idx ? tMs : line.t;
          for (const row of this.state.transLines) {
            const diff = Math.abs(row.t - targetT);
            if (diff < bestDiff) {
              bestDiff = diff;
              best = row.text;
            }
          }
          pTrans = best;
        }
        const lineWords = Array.isArray(line.words) &&
          line.words.length &&
          line.words.map((word) => word.text).join("") === line.text
          ? line.words
          : [];
        let pWordPlayed = 0;
        let pRatio = 0;
        if (k < idx) {
          pWordPlayed = lineWords.length;
          pRatio = 1;
        } else if (k === idx) {
          if (lineWords.length) pWordPlayed = LRC.wordPlayedCount(lineWords, tMs);
          const start = line.t;
          const end = k + 1 < lines.length ? lines[k + 1].t : start + 4000;
          const chars = this.state.charMap.get(start);
          if (chars && chars.length) pRatio = LRC.charRatio(chars, tMs);
          else pRatio = Math.max(0, Math.min(1, (tMs - start) / Math.max(1, end - start)));
          if (lineWords.length) pRatio = Math.min(1, pWordPlayed / Math.max(1, lineWords.length));
        }
        pair.push({
          text: line.text,
          trans: pTrans,
          ratio: pRatio,
          words: lineWords,
          wordPlayed: pWordPlayed,
          active: k === idx,
        });
      }
      return { visible: true, prev, cur, next, trans, ratio, words, wordPlayed, pair };
    },

    sync(timeSec) {
      if (!this.state.lines.length) return;
      const tMs = (Number(timeSec) || 0) * 1000 + this.effectiveOffset();
      const idx = LRC.locate(this.state.lines, tMs);
      if (idx !== this.state.activeIdx) {
        const oldIdx = this.state.activeIdx;
        const oldSpans = oldIdx >= 0 ? this.state.wordEls[oldIdx] : null;
        if (oldSpans) for (const sp of oldSpans) sp.classList.remove("played");
        this.state.activeIdx = idx;
        const children = this.els.lines.children;
        if (oldIdx >= 0 && children[oldIdx]) children[oldIdx].classList.remove("active");
        if (idx >= 0 && children[idx]) {
          const el = children[idx];
          el.classList.add("active");
          if (Date.now() > this.state.userScrollUntil) {
            const box = this.els.scroll;
            const boxRect = box.getBoundingClientRect();
            const elRect = el.getBoundingClientRect();
            const target =
              box.scrollTop + (elRect.top - boxRect.top) - (box.clientHeight - elRect.height) / 2;
            box.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
          }
        }
      }
      this.paintWordPlayback(idx, tMs);
    },

    paintWordPlayback(idx, tMs) {
      const line = idx >= 0 ? this.state.lines[idx] : null;
      const spans = idx >= 0 ? this.state.wordEls[idx] || [] : [];
      if (!line || !spans.length) return;
      const played = LRC.wordPlayedCount(line.words || [], tMs);
      for (let i = 0; i < spans.length; i++) {
        spans[i].classList.toggle("played", i < played);
      }
    },

    onOffsetBroadcast(msg) {
      if (!this.song || String(msg.cid || "") !== String(this.song.cid)) return;
      this.state.offset = Number(msg.offset) || 0;
      this.setOffsetInput(this.state.offset, false);
      this.sync(Number(this.getAudio().currentTime) || 0);
    },

    setOffsetInput(value, force) {
      const el = this.els.offset;
      if (!force && document.activeElement === el) return;
      el.value = String(Number(value) || 0);
    },

    setSelectionUi() {
      const rec = this.state.selection;
      const has = !!rec;
      const isLocal = has && String(rec.source || "").toLowerCase() === "local";
      const localSong = !!(this.song && this.song.kind === "local");
      const recLabel = rec
        ? (rec.label || ((rec.name || "") + (rec.singer ? " - " + rec.singer : "")))
        : "";
      const label = rec
        ? "已选：" + (isLocal ? "本地歌词 · " : "") + recLabel
        : "未选择歌词";
      this.els.current.textContent = label;
      this.els.current.title = label;
      this.els.offset.disabled = !has;
      this.els.btnApply.disabled = !has;
      this.els.btnAuto.disabled = !has || this.state.autoBusy || localSong;
      this.els.btnAuto.title = localSong
        ? "本地文件歌曲暂不支持自动偏移，可手动调整偏移"
        : isLocal
          ? "使用本地上传的歌词和当前 B 站视频音频计算偏移"
          : "";
      this.els.btnClear.disabled = !has;
      this.els.btnUpload.disabled = !this.song;
      this.els.btnAuto.textContent = this.state.autoBusy ? "正在计算偏移…" : "重新计算偏移";
    },

    renderLines() {
      const wrap = this.els.lines;
      wrap.textContent = "";
      this.state.wordEls = [];
      const frag = document.createDocumentFragment();
      this.state.lines.forEach((line, i) => {
        const div = document.createElement("div");
        div.className = "lyric-line";
        div.dataset.i = String(i);

        const text = document.createElement("div");
        text.className = "lyric-text";
        const spans = [];
        if (
          Array.isArray(line.words) &&
          line.words.length &&
          line.words.map((word) => word.text).join("") === line.text
        ) {
          for (const word of line.words) {
            const span = document.createElement("span");
            span.className = "lyric-word";
            span.textContent = word.text;
            text.appendChild(span);
            spans.push(span);
          }
        } else {
          text.textContent = line.text;
        }
        this.state.wordEls[i] = spans;
        div.appendChild(text);

        const tr = this.state.transMap[i];
        if (tr) {
          const tdiv = document.createElement("div");
          tdiv.className = "lyric-trans";
          tdiv.textContent = tr;
          div.appendChild(tdiv);
        }
        div.addEventListener("click", () => {
          const audio = this.getAudio();
      const target = (line.t - this.effectiveOffset()) / 1000;
          if (isFinite(target)) {
            const dur = Number(audio.duration);
            const clamped = Math.max(0, isFinite(dur) && dur > 0 ? Math.min(dur, target) : target);
            audio.currentTime = clamped;
          }
        });
        frag.appendChild(div);
      });
      wrap.appendChild(frag);
    },

    applyLyrics(lrc, trans, wordLines) {
      this.state.lrcText = String(lrc || "");
      this.state.transText = String(trans || "");
      this.state.wordLines = LRC.normalizeWordLines(wordLines || []);
      // 有逐词数据时，用逐词歌词自己的行和文本；普通 LRC 仅作没有逐词时的兜底。
      this.state.lines = this.state.wordLines.length
        ? this.state.wordLines
        : LRC.parseLrc(this.state.lrcText);
      this.state.transLines = LRC.parseLrc(this.state.transText);
      this.state.transMap = LRC.buildTransMap(this.state.lines, this.state.transLines);
      this.state.charMap = LRC.buildCharMap(this.state.lrcText);
      this.state.wordEls = [];
      this.state.activeIdx = -1;
      this.renderLines();
      if (this.state.lines.length) {
        this.els.scroll.hidden = false;
        this.els.state.hidden = true;
        this.els.scroll.scrollTop = 0;
        this.sync(Number(this.getAudio().currentTime) || 0);
        return true;
      }
      this.els.scroll.hidden = true;
      return false;
    },

    async onSong(song) {
      const token = ++this.state.token;
      this.song = song || null;
      this.state.selection = null;
      this.state.offset = 0;
      this.state.activeIdx = -1;
      this.state.picking = false;
      this.state.autoBusy = false;
      this.state.autoPickAttempted = false;
      this.state.autoCancel = false;
      this.state.keywordLocked = false;
      this.state.keywordFromSelection = false;
      this.state.metaPromise = null;
      this.state.lrcText = "";
      this.state.transText = "";
      this.state.lines = [];
      this.state.transLines = [];
      this.state.transMap = [];
      this.state.charMap = new Map();
      this.state.wordLines = [];
      this.state.wordEls = [];
      this.els.lines.textContent = "";
      this.hideResults();
      this.setOffsetInput(0, true);
      this.setSelectionUi();

      this.state.autoKeyword = null;
      if (!song) {
        this.els.songName.textContent = "未在播放";
        this.els.search.value = "";
        this.els.scroll.hidden = true;
        this.showState("播放歌曲后在这里显示歌词");
        return;
      }

      this.els.songName.textContent = song.name || "";
      this.els.songName.title = song.name || "";
      const initialKeyword =
        LRC.buildKeyword(song, null) || LRC.cleanKeyword(song.name || "");
      this.state.autoKeyword = initialKeyword;
      this.els.search.value = initialKeyword;
      this.els.scroll.hidden = true;
      this.state.metaPromise = this.fetchMetaKeyword(song, token);

      if (!this.state.connected) {
        this.showState("歌词服务未连接，正在等待桌面歌词程序启动…\n连接后会自动读取歌词");
        return;
      }
      this.showState("正在读取歌词…");
      await this.loadForSong(song, token);
    },

    async loadForSong(song, token) {
      const t = token === undefined ? this.state.token : token;
      let selMsg = null;
      let offMsg = null;
      let selError = "";
      try {
        const results = await Promise.allSettled([
          this.bridge.getSelection(song),
          this.bridge.getOffset(song),
        ]);
        if (results[0].status === "fulfilled") selMsg = results[0].value;
        else selError = String((results[0].reason && results[0].reason.message) || results[0].reason || "");
        if (results[1].status === "fulfilled") offMsg = results[1].value;
      } catch (err) {
        selError = String((err && err.message) || err);
      }
      if (t !== this.state.token) return;

      if (!selMsg) {
        this.els.scroll.hidden = true;
        this.showState("读取歌词失败：" + (selError || "歌词服务没有回复"));
        return;
      }

      const rec = selMsg.record || null;
      this.state.selection = rec;
      if (rec && !this.state.keywordLocked) {
        const mapped = LRC.keywordFromSelection(rec);
        let selectionLooksLikeArtist = false;
        if (
          mapped &&
          window.BiliKeyword &&
          typeof window.BiliKeyword.extractSongInfo === "function" &&
          typeof window.BiliKeyword.parseSelectionLabel === "function"
        ) {
          const selectedName = window.BiliKeyword.compact(
            window.BiliKeyword.parseSelectionLabel(rec).title || ""
          );
          const info = window.BiliKeyword.extractSongInfo(song, null, null);
          if (selectedName) {
            selectionLooksLikeArtist = (info.artists || []).some(
              (artist) => window.BiliKeyword.compact(artist || "") === selectedName
            );
          }
        }
        if (
          !selectionLooksLikeArtist &&
          mapped &&
          (this.els.search.value === "" ||
            this.els.search.value === this.state.autoKeyword)
        ) {
          this.state.autoKeyword = mapped;
          this.els.search.value = mapped;
          this.state.keywordFromSelection = true;
        }
      }
      let offset = rec ? Number(rec.offset) || 0 : 0;
      if (!rec && offMsg && offMsg.offset !== undefined) {
        offset = Number(offMsg.offset) || 0;
      }
      this.state.offset = offset;
      this.setOffsetInput(offset, false);
      this.setSelectionUi();

      const ok = this.applyLyrics(
        selMsg.lrc || "",
        selMsg.trans || "",
        selMsg.word_lines || []
      );
      if (!ok) {
        if (rec) {
          this.showState("已选歌词，但没拉到歌词内容，可以点右上角刷新或重新搜索选择一条");
        } else {
          this.showState("这首歌还没有选歌词，在上方搜索框搜一下歌名");
          this.startAutoSelect(song, token);
        }
      }
    },

    // 视频简介里的「歌名：」「歌手：」比 B 站标题更准；回来时用户没改关键词才覆盖
    fetchMetaKeyword(song, token) {
      if (!song || !song.bvid) return Promise.resolve();
      if (!window.desktop || typeof window.desktop.biliResolve !== "function") return Promise.resolve();
      return window.desktop
        .biliResolve(song.bvid)
        .then((meta) => {
          if (token !== this.state.token) return;
          if (this.state.selection && this.state.keywordFromSelection) return;
          if (this.state.keywordLocked) return;
          if (this.els.search.value !== this.state.autoKeyword) return;
          const kw = LRC.buildKeyword(song, meta);
          if (!kw || kw === this.state.autoKeyword) return;
          this.state.autoKeyword = kw;
          this.els.search.value = kw;
        })
        .catch(() => {});
    },

    // 切换歌曲后没有选过歌词：等简介关键词回来后，用清洗过的关键词搜一次，
    // 按服务端给出的相关度顺序向下尝试，选第一个能用、且带时间轴的结果。
    // 每首歌每次切换只自动尝试一次；用户改过关键词或手动搜索后就停止。
    async startAutoSelect(song, token) {
      if (this.state.autoPickAttempted || this.state.autoCancel) return;
      this.state.autoPickAttempted = true;
      try {
        if (this.state.metaPromise) {
          await Promise.race([
            this.state.metaPromise.catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 2500)),
          ]);
        }
        if (token !== this.state.token) return;
        if (this.state.selection || this.state.autoCancel) return;
        if (this.state.autoKeyword === null) return;
        if (!this.bridge.isOpen()) return;
        const kw = (this.els.search.value || this.state.autoKeyword || "").trim();
        if (!kw) return;
        this.state.keywordLocked = true;
        this.hideResults();
        this.showState("未选歌词，正在按「" + kw + "」搜索并选择最相关的结果…");
        let res;
        try {
          res = await this.bridge.search(kw, song);
        } catch (err) {
          if (token === this.state.token) {
            this.showState("自动选歌词搜索失败：" + String((err && err.message) || err));
          }
          return;
        }
        if (token !== this.state.token) return;
        if (this.state.autoCancel || this.state.selection) return;
        const hits = (res && res.hits) || [];
        if (!hits.length) {
          this.showState("未选歌词，按「" + kw + "」没有搜到歌词结果");
          return;
        }
        let picked = null;
        let lastError = "";
        // 按相关度从高到低找；这条没有可用歌词时再往后试，最多看完 20 条
        for (const hit of hits.slice(0, 20)) {
          if (token !== this.state.token) return;
          if (this.state.autoCancel || this.state.selection) return;
          this.showState(
            "未选歌词，正在选择搜索结果：" +
              (hit.name || "") +
              (hit.singer ? " - " + hit.singer : "") +
              "（" + lyricSourceLabel(hit) + "）…"
          );
          const result = await this.selectHitCore(hit, token);
          if (token !== this.state.token || result.aborted) return;
          if (result.ok) {
            picked = result;
            break;
          }
          lastError = result.error || "未知错误";
        }
        if (!picked) {
          this.showState("自动选择歌词失败：" + lastError);
          return;
        }
        await this.loadForSong(song, token);
      } catch (err) {
        if (token === this.state.token) {
          this.showState("自动选择歌词失败：" + String((err && err.message) || err));
        }
      }
    },

    // 取歌词正文并保存选择记录；自动选择和手动点选共用
    async selectHitCore(hit, token) {
      if (this.state.picking) return { ok: false, error: "正在选择歌词" };
      const song = this.song;
      if (!song) return { ok: false, error: "没有正在播放的歌曲" };
      if (token !== this.state.token) return { ok: false, aborted: true };
      this.state.picking = true;
      try {
        const fetched = await this.bridge.fetchLyric(hit.id, hit.name, hit.singer);
        if (token !== this.state.token) return { ok: false, aborted: true };
        const lrc = fetched.lrc || "";
        if (!lrc.trim()) return { ok: false, error: "这条歌词没有内容" };
        const rawId = String(hit.id || "");
        let source = String(hit.source || "").toLowerCase();
        let mid = rawId;
        if (rawId.startsWith("qq:")) {
          source = "qq";
          mid = rawId.slice(3);
        } else if (rawId.startsWith("kg:")) {
          source = "kugou";
          mid = rawId.slice(3);
        } else if (rawId.startsWith("netease:")) {
          source = "netease";
          mid = rawId.slice(8);
        } else if (!source) {
          source = "netease";
        }
        if (source === "163" || source === "wy") source = "netease";
        if (!mid) return { ok: false, error: "歌词条目缺少曲目 id" };
        const label = (hit.name || "") + (hit.singer ? " - " + hit.singer : "");
        const done = await this.bridge.saveMapping({
          cid: String(song.cid),
          songMid: mid,
          source: source,
          label: label,
          bvid: song.bvid || "",
          videoName: song.name || "",
          videoSinger: song.singer || "",
        });
        if (token !== this.state.token) return { ok: false, aborted: true };
        if (!done.has_lrc) return { ok: false, error: "歌词保存失败" };
        // 选中搜索结果后保留当前搜索词，不把它改成结果名
        this.state.keywordLocked = true;
        return { ok: true, label: label };
      } catch (err) {
        return { ok: false, error: String((err && err.message) || err) };
      } finally {
        this.state.picking = false;
      }
    },

    async refresh() {
      const song = this.song;
      if (!song) return;
      if (!this.bridge.isOpen()) {
        UI.toast("歌词服务未连接");
        return;
      }
      const token = ++this.state.token;
      this.hideResults();
      this.els.scroll.hidden = true;
      this.showState("正在读取歌词…");
      await this.loadForSong(song, token);
    },

    async uploadLocalFile(picked) {
      const song = this.song;
      if (!song) {
        UI.toast("先播放一首歌再上传歌词");
        return;
      }
      if (!this.bridge || !this.bridge.isOpen()) {
        UI.toast("歌词服务未连接");
        return;
      }
      let file;
      try {
        file = picked && typeof picked.ok === "boolean"
          ? picked
          : await window.desktop.pickLocalLyricFile();
      } catch (err) {
        UI.toast("打开歌词文件失败：" + String((err && err.message) || err));
        return;
      }
      if (!file || file.canceled) return;
      if (!file.ok) {
        UI.toast(file.error || "读取歌词文件失败", 3400);
        return;
      }
      const token = ++this.state.token;
      this.hideResults();
      this.state.autoCancel = true;
      this.els.scroll.hidden = true;
      this.showState("正在保存本地歌词…");
      try {
        const res = await this.bridge.saveLocalLyric({
          cid: String(song.cid),
          bvid: song.bvid || "",
          name: song.name || "",
          singer: song.singer || "",
          fileName: file.fileName || "本地歌词.lrc",
          text: file.text || "",
        });
        if (token !== this.state.token) return;
        if (!res || !res.ok) throw new Error((res && res.error) || "保存本地歌词失败");
        await this.loadForSong(song, token);
        if (token !== this.state.token) return;
        UI.toast("已应用本地歌词：" + (file.fileName || ""), 2800);
      } catch (err) {
        if (token === this.state.token) {
          const msg = String((err && err.message) || err);
          this.showState("本地歌词保存失败：" + msg);
          UI.toast("上传歌词失败：" + msg, 3600);
        }
      }
    },

    applyOffset(silent) {
      const rec = this.state.selection;
      const song = this.song;
      if (!rec || !song) return;
      const val = Number(this.els.offset.value);
      if (!isFinite(val)) {
        UI.toast("偏移要填数字");
        return;
      }
      if (!this.bridge.isOpen()) {
        UI.toast("歌词服务未连接");
        return;
      }
      const off = Math.round(val);
      this.state.offset = off;
      this.bridge.setOffset(song, off);
      this.sync(Number(this.getAudio().currentTime) || 0);
      if (!silent) UI.toast("偏移已设为 " + off + " ms");
    },

    async autoOffset() {
      const rec = this.state.selection;
      const song = this.song;
      if (!rec || !song || this.state.autoBusy) return;
      if (song.kind === "local") {
        UI.toast("本地文件歌曲暂不支持自动偏移，可手动调整偏移");
        return;
      }
      if (!this.bridge.isOpen()) {
        UI.toast("歌词服务未连接");
        return;
      }
      const token = this.state.token;
      this.state.autoBusy = true;
      this.setSelectionUi();
      UI.toast("开始计算偏移，可能要一两分钟…", 4000);
      try {
        const r = await this.bridge.recalcOffset(song.cid);
        if (token !== this.state.token) return;
        if (r.ok) {
          const off = Number(r.offset) || 0;
          this.state.offset = off;
          this.setOffsetInput(off, true);
          this.sync(Number(this.getAudio().currentTime) || 0);
          UI.toast("自动偏移：" + off + " ms");
        } else {
          UI.toast(r.error || "没算出偏移");
        }
      } catch (err) {
        if (token === this.state.token) {
          UI.toast("计算偏移失败：" + String((err && err.message) || err));
        }
      } finally {
        this.state.autoBusy = false;
        this.setSelectionUi();
      }
    },

    async clearSelection() {
      const rec = this.state.selection;
      const song = this.song;
      if (!rec || !song) return;
      if (!this.bridge.isOpen()) {
        UI.toast("歌词服务未连接");
        return;
      }
      const token = this.state.token;
      try {
        await this.bridge.clearLyric(song.cid);
        if (token !== this.state.token) return;
        this.state.selection = null;
        this.state.offset = 0;
        this.state.lrcText = "";
        this.state.transText = "";
        this.state.lines = [];
      this.state.transLines = [];
      this.state.transMap = [];
      this.state.charMap = new Map();
      this.state.wordLines = [];
      this.state.wordEls = [];
      this.state.activeIdx = -1;
        this.els.lines.textContent = "";
        this.els.scroll.hidden = true;
        this.setOffsetInput(0, true);
        this.setSelectionUi();
        this.hideResults();
        this.showState("已清除这首歌的歌词选择");
        UI.toast("已清除歌词");
      } catch (err) {
        UI.toast("清除失败：" + String((err && err.message) || err));
      }
    },

    resultsShell(title) {
      const wrap = this.els.results;
      wrap.hidden = false;
      wrap.textContent = "";
      const head = document.createElement("div");
      head.className = "results-head";
      const span = document.createElement("span");
      span.textContent = title;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "icon-btn";
      btn.title = "关闭搜索结果";
      btn.textContent = "×";
      btn.addEventListener("click", () => this.hideResults());
      head.append(span, btn);
      wrap.appendChild(head);
      return wrap;
    },

    hideResults() {
      const wrap = this.els.results;
      wrap.hidden = true;
      wrap.textContent = "";
    },

    showResultsMessage(text) {
      const wrap = this.resultsShell("搜索结果");
      const empty = document.createElement("div");
      empty.className = "results-empty";
      empty.textContent = text;
      wrap.appendChild(empty);
    },

    async search() {
      if (!this.song) {
        UI.toast("先播放一首歌再搜索歌词");
        return;
      }
      const q = this.els.search.value.trim();
      if (!q) {
        UI.toast("输入歌名或歌手");
        return;
      }
      if (!this.bridge.isOpen()) {
        UI.toast("歌词服务未连接");
        return;
      }
      const token = this.state.token;
      this.state.keywordLocked = true;
      this.showResultsMessage("正在搜索「" + q + "」…");
      try {
        const res = await this.bridge.search(q, this.song);
        if (token !== this.state.token) return;
        this.showSearchHits(q, (res && res.hits) || [], token);
      } catch (err) {
        if (token !== this.state.token) return;
        this.showResultsMessage("搜索失败：" + String((err && err.message) || err));
      }
    },

    // 把搜索框恢复成歌单里的原标题（视频名 / 视频名 - 分P名），方便手动改关键词
    resetKeyword() {
      const song = this.song;
      if (!song) {
        UI.toast("先播放一首歌");
        return;
      }
      const title = String(song.name || "").trim();
      if (!title) {
        UI.toast("这首歌没有可用的原标题");
        return;
      }
      this.state.autoCancel = true;
      this.state.keywordLocked = true;
      this.state.autoKeyword = null;
      this.els.search.value = title;
      this.hideResults();
      this.els.search.focus();
      try {
        this.els.search.setSelectionRange(title.length, title.length);
      } catch (err) {
        /* 某些 input 类型不支持 setSelectionRange，忽略 */
      }
      UI.toast("已重置为原标题，可自行修改后再搜索");
    },

    showSearchHits(q, hits, token) {
      // QQ / 酷狗 / 网易云的条目都可以写进选择记录；服务端已按相关度排序，
      // 同分时才是 QQ → 酷狗 → 网易云。
      const all = Array.isArray(hits) ? hits : [];
      const wrap = this.resultsShell("搜索「" + q + "」· " + all.length + " 条");
      if (!all.length) {
        const empty = document.createElement("div");
        empty.className = "results-empty";
        empty.textContent = "没有找到歌词，换个关键词试试（可以只填歌名）。";
        wrap.appendChild(empty);
        return;
      }
      for (const hit of all) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "result-item";
        const name = document.createElement("div");
        name.className = "r-name";
        name.textContent = hit.name || hit.id || "";
        const meta = document.createElement("div");
        meta.className = "r-meta";
        const singer = document.createElement("span");
        singer.textContent = hit.singer || "未知歌手";
        meta.appendChild(singer);
        const srcTag = document.createElement("span");
        srcTag.className = "r-tag";
        srcTag.textContent = lyricSourceLabel(hit);
        meta.appendChild(srcTag);
        if (hit.has_trans) {
          const tag = document.createElement("span");
          tag.className = "r-tag";
          tag.textContent = "有翻译";
          meta.appendChild(tag);
        }
        btn.append(name, meta);
        btn.addEventListener("click", () => this.pickHit(hit, btn, token));
        wrap.appendChild(btn);
      }
    },

    async pickHit(hit, btn, token) {
      const song = this.song;
      if (!song) return;
      this.state.autoCancel = true;
      if (btn) btn.disabled = true;
      try {
        const result = await this.selectHitCore(hit, token);
        if (result.aborted) return;
        if (!result.ok) {
          UI.toast(result.error || "选择歌词失败");
          return;
        }
        this.hideResults();
        await this.loadForSong(song, token);
        UI.toast("已选择歌词：" + result.label);
      } finally {
        if (btn) btn.disabled = false;
      }
    },
  };
})();

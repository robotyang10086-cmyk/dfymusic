/* 桌面歌词窗口渲染：单句或双句（左上 / 右下）、翻译和逐词高亮 */
(function () {
  const S = window.LyricStyle;
  const stage = document.getElementById("stage");
  const els = {
    cur: document.querySelector(".lr-cur"),
    next: document.querySelector(".lr-next"),
    trans: document.querySelector(".lr-trans"),
    trans2: document.querySelector(".lr-trans2"),
  };
  const textEls = {};
  for (const key of Object.keys(els)) textEls[key] = els[key].querySelector(".lr-text");
  const slotState = {
    cur: { spans: [], words: [], chars: [], lastPlayed: -1 },
    next: { spans: [], words: [], chars: [], lastPlayed: -1 },
  };

  let cfg = null;
  let frame = {
    cur: "", next: "", trans: "", ratio: 0, words: [], wordPlayed: 0, pair: [],
  };
  let lastLayoutKey = "";
  let dragging = false;

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    try {
      window.lyricWindow.dragEnd();
    } catch (err) {
      /* 忽略 */
    }
  }

  stage.addEventListener("mousedown", (event) => {
    if (!cfg || cfg.locked || event.button !== 0) return;
    dragging = true;
    try {
      window.lyricWindow.dragStart(event.screenX, event.screenY);
      event.preventDefault();
    } catch (err) {
      dragging = false;
    }
  });

  window.addEventListener("mousemove", (event) => {
    if (!dragging) return;
    try {
      window.lyricWindow.dragMove(event.screenX, event.screenY);
    } catch (err) {
      endDrag();
    }
  });
  window.addEventListener("mouseup", endDrag);
  window.addEventListener("blur", endDrag);

  window.lyricWindow.onConfig((nextCfg) => {
    cfg = nextCfg;
    if (cfg && cfg.locked) endDrag();
    applyConfig();
    lastLayoutKey = "";
    layoutAll();
    updateKaraoke();
  });

  window.lyricWindow.onFrame((nextFrame) => {
    frame = Object.assign(
      { cur: "", next: "", trans: "", ratio: 0, words: [], wordPlayed: 0, pair: [] },
      nextFrame || {}
    );
    render();
  });

  window.addEventListener("resize", () => {
    lastLayoutKey = "";
    render();
  });

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function baseSize() {
    const scale = window.devicePixelRatio || 1;
    return Math.max(12, Math.round((Number(cfg && cfg.font_size) || 40) / scale));
  }

  function applyConfig() {
    if (!cfg) return;
    stage.classList.toggle("locked", !!cfg.locked);
    const font = S.fontFor(cfg);
    stage.style.fontFamily = font.family;
    stage.style.fontWeight = font.weight;
    stage.style.opacity = String(clamp((Number(cfg.opacity) || 100) / 100, 0.1, 1));
  }

  function setLineVisible(key, visible) {
    els[key].classList.toggle("on", !!visible);
  }

  function paint(textEl, size, color, strokeWidth) {
    textEl.style.fontSize = size + "px";
    textEl.style.color = color;
    textEl.style.webkitTextStroke =
      strokeWidth > 0 ? strokeWidth + "px " + S.rgba(cfg.stroke_color) : "0";
    textEl.style.textShadow = cfg.shadow
      ? "0 " + Math.max(1, Math.round(size / 16)) + "px 0 rgba(0,0,0,0.51)"
      : "none";
  }

  function fit(textEl, base, maxWidth) {
    let size = Math.max(12, Math.round(base));
    textEl.style.fontSize = size + "px";
    for (let i = 0; i < 24; i++) {
      const w = textEl.getBoundingClientRect().width;
      if (w <= maxWidth || size <= 12) break;
      size = Math.max(12, Math.floor((size * maxWidth) / Math.max(1, w)));
      textEl.style.fontSize = size + "px";
    }
    return size;
  }

  function setSimpleLine(key, text, base, maxWidth, color, stroke) {
    if (!text) {
      setLineVisible(key, false);
      return 0;
    }
    const textEl = textEls[key];
    if (textEl.textContent !== text) textEl.textContent = text;
    setLineVisible(key, true);
    const size = fit(textEl, base, maxWidth);
    paint(textEl, size, color, stroke);
    return size;
  }

  function placeLine(el, mode, x, y) {
    if (mode === "left") {
      el.style.left = x + "px";
      el.style.right = "auto";
      el.style.transform = "translateY(-50%)";
      el.style.textAlign = "left";
    } else if (mode === "right") {
      el.style.left = "auto";
      el.style.right = x + "px";
      el.style.transform = "translateY(-50%)";
      el.style.textAlign = "right";
    } else {
      el.style.left = "50%";
      el.style.right = "auto";
      el.style.transform = "translate(-50%, -50%)";
      el.style.textAlign = "center";
    }
    el.style.top = y + "px";
  }

  function ensureLyricSpans(slot, text, words) {
    const textEl = textEls[slot];
    const lineText = String(text || "");
    const validWords = Array.isArray(words) &&
      words.length &&
      words.map((word) => String(word.text || "")).join("") === lineText
      ? words
      : [];
    const wordSignature = validWords
      .map((word) => word.text + "\u0003" + word.t + "\u0003" + word.end)
      .join("\u0002");
    const key = lineText + "\u0001" + wordSignature;
    const st = slotState[slot];
    if (textEl.dataset.text === key) return st;
    textEl.dataset.text = key;
    textEl.textContent = "";
    st.spans = [];
    st.words = [];
    st.chars = [];
    st.lastPlayed = -1;
    if (validWords.length) {
      st.words = validWords.map((word) => ({
        text: String(word.text || ""),
        t: Number(word.t) || 0,
        end: Number(word.end) || 0,
      }));
      st.spans = st.words.map((word) => {
        const sp = document.createElement("span");
        sp.className = "lr-word";
        sp.textContent = word.text;
        textEl.appendChild(sp);
        return sp;
      });
    } else {
      st.chars = Array.from(lineText);
      st.spans = st.chars.map((ch) => {
        const sp = document.createElement("span");
        sp.textContent = ch;
        textEl.appendChild(sp);
        return sp;
      });
    }
    return st;
  }

  function updateSlotKaraoke(slot, data, baseColor) {
    const st = slotState[slot];
    if (!cfg || !st.spans.length) return;
    let playedN;
    if (st.words.length) {
      playedN = clamp(Math.round(Number(data && data.wordPlayed) || 0), 0, st.spans.length);
    } else {
      const ratio = clamp(Number(data && data.ratio) || 0, 0, 1);
      playedN = Math.round(st.chars.length * ratio);
    }
    if (playedN === st.lastPlayed) return;
    st.lastPlayed = playedN;
    const base = baseColor || S.rgba(cfg.color_current);
    const playedColor = S.rgba(cfg.color_played);
    for (let i = 0; i < st.spans.length; i++) {
      if (st.words.length) st.spans[i].classList.toggle("played", i < playedN);
      st.spans[i].style.color = i < playedN ? playedColor : base;
    }
  }

  function layoutSingle() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cy = h / 2;
    const base = baseSize();
    const stroke = Math.max(0, Math.round(Number(cfg.stroke) || 0));
    const trBase = Math.max(12, Math.round(base * 0.42));
    const offset = base * 0.95;

    setLineVisible("next", false);
    setLineVisible("trans2", false);

    const curText = frame.cur || "";
    if (!curText) {
      setLineVisible("cur", false);
    } else {
      ensureLyricSpans("cur", curText, frame.words || []);
      setLineVisible("cur", true);
      const size = fit(textEls.cur, base, w - 20);
      paint(textEls.cur, size, S.rgba(cfg.color_current), stroke);
      placeLine(els.cur, "center", 0, cy);
    }
    updateSlotKaraoke("cur", frame, S.rgba(cfg.color_current));

    const transText = cfg.show_trans !== false ? frame.trans || "" : "";
    if (transText) {
      const transSize = setSimpleLine(
        "trans",
        transText,
        trBase,
        w - 80,
        S.rgba(cfg.color_trans),
        Math.max(0, stroke - 1)
      );
      const transY = Math.min(h - 4 - transSize / 2, cy + offset * 0.82);
      placeLine(els.trans, "center", 0, transY);
    } else {
      setLineVisible("trans", false);
    }
  }

  function pairLines() {
    const pair = Array.isArray(frame.pair) ? frame.pair : [];
    let line0 = pair[0] || null;
    let line1 = pair[1] || null;
    if (!line0 || !String(line0.text || "")) {
      if (line1 && line1.text) {
        line0 = line1;
        line1 = null;
      } else {
        line0 = {
          text: frame.cur || "",
          trans: frame.trans || "",
          ratio: frame.ratio,
          words: frame.words || [],
          wordPlayed: frame.wordPlayed || 0,
        };
        line1 = null;
      }
    }
    return { line0, line1: line1 && line1.text ? line1 : null };
  }

  function layoutPair() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const base = baseSize();
    const stroke = Math.max(0, Math.round(Number(cfg.stroke) || 0));
    const { line0, line1 } = pairLines();
    const hasLine1 = !!line1;

    ensureLyricSpans("cur", line0.text, line0.words || []);
    setLineVisible("cur", !!line0.text);
    if (hasLine1) {
      ensureLyricSpans("next", line1.text, line1.words || []);
      setLineVisible("next", true);
    } else {
      setLineVisible("next", false);
    }

    const trans0 = cfg.show_trans !== false ? line0.trans || "" : "";
    const trans1 = hasLine1 && cfg.show_trans !== false ? line1.trans || "" : "";
    setLineVisible("trans", !!trans0);
    setLineVisible("trans2", !!trans1);
    if (trans0) textEls.trans.textContent = trans0;
    if (trans1) textEls.trans2.textContent = trans1;

    const marginX = Math.max(14, Math.round(w * 0.04));
    const marginY = 2;
    const maxW = w - marginX * 2;
    let size = Math.max(10, Math.round(base));
    let transSize = Math.max(10, Math.round(size * 0.42));

    // 两句用同一个字号。放不下时一起缩小，直到两行文字和两行翻译都能放下。
    for (;;) {
      if (line0.text) textEls.cur.style.fontSize = size + "px";
      if (hasLine1) textEls.next.style.fontSize = size + "px";
      transSize = Math.max(10, Math.round(size * 0.42));
      if (trans0) textEls.trans.style.fontSize = transSize + "px";
      if (trans1) textEls.trans2.style.fontSize = transSize + "px";
      const width0 = line0.text ? textEls.cur.getBoundingClientRect().width : 0;
      const width1 = hasLine1 ? textEls.next.getBoundingClientRect().width : 0;
      const height0 = line0.text ? els.cur.getBoundingClientRect().height : 0;
      const height1 = hasLine1 ? els.next.getBoundingClientRect().height : 0;
      const transH0 = trans0 ? els.trans.getBoundingClientRect().height : 0;
      const transH1 = trans1 ? els.trans2.getBoundingClientRect().height : 0;
      const gap = Math.max(2, Math.round(size * 0.08));
      const col0 = height0 + (trans0 ? gap + transH0 : 0);
      const col1 = hasLine1 ? height1 + (trans1 ? gap + transH1 : 0) : 0;
      const verticalGap = Math.max(4, Math.round(size * 0.16));
      const total = col0 + (hasLine1 ? verticalGap + col1 : 0);
      const fitsWidth = width0 <= maxW + 0.5 && width1 <= maxW + 0.5;
      const fitsHeight = total <= h - marginY * 2;
      if ((fitsWidth && fitsHeight) || size <= 10) break;
      size--;
    }

    if (line0.text) paint(textEls.cur, size, S.rgba(cfg.color_current), stroke);
    if (hasLine1) paint(textEls.next, size, S.rgba(cfg.color_current), stroke);

    if (trans0) {
      const ts0 = fit(textEls.trans, transSize, maxW);
      paint(textEls.trans, ts0, S.rgba(cfg.color_trans), Math.max(0, stroke - 1));
    }
    if (trans1) {
      const ts1 = fit(textEls.trans2, transSize, maxW);
      paint(textEls.trans2, ts1, S.rgba(cfg.color_trans), Math.max(0, stroke - 1));
    }

    // 用最终字体和翻译字号重新量一次实际高度，再排左右两列。
    const height0 = line0.text ? els.cur.getBoundingClientRect().height : 0;
    const height1 = hasLine1 ? els.next.getBoundingClientRect().height : 0;
    const transH0 = trans0 ? els.trans.getBoundingClientRect().height : 0;
    const transH1 = trans1 ? els.trans2.getBoundingClientRect().height : 0;
    const gapLine = Math.max(2, Math.round(size * 0.08));
    const col0H = height0 + (trans0 ? gapLine + transH0 : 0);
    const col1H = hasLine1 ? height1 + (trans1 ? gapLine + transH1 : 0) : 0;
    const vGap = Math.max(4, Math.round(size * 0.16));
    const totalH = col0H + (hasLine1 ? vGap + col1H : 0);
    const top = Math.max(marginY, (h - totalH) / 2);
    if (line0.text) placeLine(els.cur, "left", marginX, top + height0 / 2);
    if (trans0) placeLine(els.trans, "left", marginX, top + height0 + gapLine + transH0 / 2);
    if (hasLine1) {
      const top1 = top + col0H + vGap;
      placeLine(els.next, "right", marginX, top1 + height1 / 2);
      if (trans1) {
        placeLine(els.trans2, "right", marginX, top1 + height1 + gapLine + transH1 / 2);
      }
    }

    updateSlotKaraoke("cur", line0, S.rgba(cfg.color_current));
    if (hasLine1) updateSlotKaraoke("next", line1, S.rgba(cfg.color_current));
  }

  function layoutAll() {
    if (!cfg) return;
    if (cfg.show_pair) layoutPair();
    else layoutSingle();
  }

  function updateKaraoke() {
    if (!cfg) return;
    if (cfg.show_pair) {
      const { line0, line1 } = pairLines();
      updateSlotKaraoke("cur", line0, S.rgba(cfg.color_current));
      if (line1) updateSlotKaraoke("next", line1, S.rgba(cfg.color_current));
    } else {
      updateSlotKaraoke("cur", frame, S.rgba(cfg.color_current));
    }
  }

  function render() {
    if (!cfg) return;
    const key = [
      frame.cur || "",
      frame.next || "",
      frame.trans || "",
      JSON.stringify(frame.pair || []),
      window.innerWidth,
      window.innerHeight,
      JSON.stringify(cfg),
    ].join("\u0001");
    if (key !== lastLayoutKey) {
      lastLayoutKey = key;
      layoutAll();
    }
    updateKaraoke();
  }
})();

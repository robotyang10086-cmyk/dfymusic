/* 播放器内设置页：桌面歌词样式、歌词数据、快捷键（经典脚本，挂在 window.SettingsPage） */
(function () {
  const UI = window.UI;
  const LS = window.LyricStyle;
  const $ = UI.$;

  const ANCHORS = [
    ["顶部居中", "top"],
    ["底部居中", "bottom"],
    ["屏幕中央", "center"],
    ["自定义", "custom"],
  ];
  const COLOR_ROWS = [
    ["当前行", "color_current"],
    ["已播放", "color_played"],
    ["翻译", "color_trans"],
  ];
  const HOTKEY_ROWS = [
    ["lock", "锁定 / 拖动"],
    ["hide", "显示 / 隐藏"],
    ["bigger", "放大字号"],
    ["smaller", "缩小字号"],
  ];
  const HOTKEY_LABELS = {
    lock: "锁定 / 拖动",
    hide: "显示 / 隐藏",
    bigger: "放大字号",
    smaller: "缩小字号",
  };
  const HOTKEY_MODIFIER_KEYS = new Set([
    "Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "Win",
  ]);
  const HOTKEY_KEY_CODES = {};
  for (let i = 0; i < 26; i++) {
    HOTKEY_KEY_CODES["Key" + String.fromCharCode(65 + i)] = String.fromCharCode(65 + i);
  }
  for (let i = 0; i <= 9; i++) {
    HOTKEY_KEY_CODES["Digit" + i] = String(i);
    HOTKEY_KEY_CODES["Numpad" + i] = String(i);
  }
  Object.assign(HOTKEY_KEY_CODES, {
    ArrowLeft: "Left",
    ArrowUp: "Up",
    ArrowRight: "Right",
    ArrowDown: "Down",
    Space: "Space",
  });
  const SOURCE_NAMES = { qq: "QQ", "163": "网易", netease: "网易", kugou: "酷狗", live: "原版", local: "本地" };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
      return out;
    }
    return value;
  }

  const S = {
    bridge: null,
    defaults: null,
    saved: null,
    current: null,
    items: [],
    updateUrl: "",
    sortField: "name",
    sortDir: "asc",
    exportingLyrics: false,
    exportingSelections: false,
    importingSelections: false,
    lyricExportSink: null,
    selectionSaveSink: null,
    selectionPickSink: null,
    activeTab: "player",
    fontPath: "",
    anchor: "top",
    els: {},
    fontButtons: {},
    anchorButtons: {},
    colorInputs: {},
    colorHexLabels: {},
    hotkeyInputs: {},
  };
  const selectionNameCollator = new Intl.Collator("zh-Hans-CN", {
    numeric: true,
    sensitivity: "base",
  });
  let positionLiveTimer = null;
  let positionLiveSeq = 0;

  function getCurrentSong() {
    return (window.__player && window.__player.state && window.__player.state.current) || null;
  }

  function onHotkeyFocus(name, input) {
    if (!S.current) return;
    input.dataset.prev = input.value;
    input.dataset.capturing = "1";
    input.classList.add("capturing");
    input.value = "请按下组合键…";
  }

  function onHotkeyBlur(input) {
    if (input.dataset.capturing !== "1") return;
    input.value = input.dataset.prev || "";
    input.dataset.capturing = "";
    input.classList.remove("capturing");
    onFormChange();
  }

  function resetHotkeyDefault(name, input) {
    if (!input) return;
    const fallback = (S.defaults && S.defaults.hotkeys && S.defaults.hotkeys[name]) || "";
    input.value = fallback;
    input.dataset.capturing = "";
    input.classList.remove("capturing");
    if (document.activeElement === input) input.blur();
    onFormChange();
    setStatus("已恢复默认快捷键" + (fallback ? "：" + fallback : ""));
  }

  function onHotkeyKeydown(name, event) {
    if (!S.current) return;
    const input = S.hotkeyInputs[name];
    if (!input) return;
    // Tab / Shift+Tab 保留默认的焦点移动；移开后由 blur 恢复原值。
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (input.dataset.capturing !== "1") onHotkeyFocus(name, input);
    if (event.key === "Escape") {
      input.value = input.dataset.prev || "";
      input.dataset.capturing = "";
      input.classList.remove("capturing");
      input.blur();
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      resetHotkeyDefault(name, input);
      return;
    }
    const mods = [];
    if (event.ctrlKey) mods.push("ctrl");
    if (event.altKey) mods.push("alt");
    if (event.shiftKey) mods.push("shift");
    if (HOTKEY_MODIFIER_KEYS.has(event.key)) {
      input.value = mods.length ? mods.join("+") + "+…" : "请按住组合键…";
      return;
    }
    if (event.metaKey) {
      setStatus("暂不支持 Win / Meta 组合键，请使用 Ctrl、Alt 或 Shift。");
      return;
    }
    const key = HOTKEY_KEY_CODES[event.code];
    if (!key) {
      setStatus("这个按键不能用作快捷键；支持字母、数字、空格和方向键。");
      return;
    }
    if (!mods.length) {
      setStatus("快捷键至少要包含 Ctrl、Alt 或 Shift 中的一个。");
      return;
    }
    const combo = mods.join("+") + "+" + key;
    const duplicate = Object.entries(S.hotkeyInputs).some(
      ([otherName, otherInput]) =>
        otherName !== name &&
        String(otherInput.value || "").trim().toLowerCase() === combo.toLowerCase()
    );
    if (duplicate) {
      input.value = input.dataset.prev || "";
      input.dataset.capturing = "";
      input.classList.remove("capturing");
      input.blur();
      setStatus("这个快捷键已经分配给其它功能，请换一个。");
      return;
    }
    input.value = combo;
    input.dataset.capturing = "";
    input.classList.remove("capturing");
    input.blur();
    onFormChange();
    setStatus("已记录快捷键：" + combo + "，点击保存后生效。");
  }

  function previewBgHex(cfg) {
    if (cfg && /^#[0-9a-fA-F]{6}$/.test(String(cfg.preview_bg || ""))) {
      return cfg.preview_bg;
    }
    return "#1d2030";
  }

  function setStatus(text) {
    for (const el of [S.els.settingsStatus, S.els.lyricsDataStatus]) {
      if (!el) continue;
      el.textContent = text || "";
      el.title = text || "";
    }
  }

  /* ---------------- 表单 ---------------- */

  function updateFontButtons() {
    for (const [path, btn] of Object.entries(S.fontButtons)) {
      btn.classList.toggle("active", path.toLowerCase() === String(S.fontPath).toLowerCase());
    }
  }

  function updateAnchorButtons() {
    for (const [value, btn] of Object.entries(S.anchorButtons)) {
      btn.classList.toggle("active", value === S.anchor);
    }
  }

  function fillForm(cfg) {
    const els = S.els;
    S.fontPath = cfg.font_path || (LS.FONT_CHOICES[0] && LS.FONT_CHOICES[0].path);
    S.anchor = cfg.anchor || "top";
    els.cfgFontSize.value = String(cfg.font_size);
    els.cfgOpacity.value = String(cfg.opacity);
    els.cfgStroke.value = String(cfg.stroke);
    els.cfgMargin.value = String(cfg.margin);
    els.cfgWidth.value = String(cfg.width);
    els.cfgShadow.checked = !!cfg.shadow;
    els.cfgPair.checked = !!cfg.show_pair;
    els.cfgTrans.checked = cfg.show_trans !== false;
    els.cfgCloseToExit.checked = cfg.close_to_exit !== false;
    els.cfgOffsetStep.value = String(cfg.offset_step === undefined ? 100 : cfg.offset_step);
    els.cfgGlobalOffset.value = String(cfg.global_offset === undefined ? 0 : cfg.global_offset);
    els.cfgRoundNoRepeat.checked = cfg.round_no_repeat !== false;
    els.cfgCheckUpdates.checked = cfg.check_updates === true;
    els.cfgStrokeColor.value = LS.hexFromRgba(cfg.stroke_color, [0, 0, 0, 255]);
    els.cfgStrokeColorHex.textContent = els.cfgStrokeColor.value;
    for (const [, key] of COLOR_ROWS) {
      const input = S.colorInputs[key];
      const hex = LS.hexFromRgba(cfg[key], [255, 255, 255, 255]);
      if (input) input.value = hex;
      const label = S.colorHexLabels[key];
      if (label) label.textContent = hex;
    }
    for (const [key] of HOTKEY_ROWS) {
      const input = S.hotkeyInputs[key];
      if (input) input.value = (cfg.hotkeys && cfg.hotkeys[key]) || "";
    }
    els.cfgPreviewBg.value = previewBgHex(cfg);
    updateFontButtons();
    updateAnchorButtons();
  }

  function readForm() {
    const c = S.current;
    if (!c) return c;
    const els = S.els;
    const num = (el, fallback, lo, hi) => {
      let n = Number(el.value);
      if (!Number.isFinite(n)) n = fallback;
      n = Math.max(lo, Math.min(hi, n));
      return Math.round(n);
    };
    c.font_size = num(els.cfgFontSize, c.font_size, 16, 200);
    c.opacity = num(els.cfgOpacity, c.opacity, 20, 100);
    c.stroke = num(els.cfgStroke, c.stroke, 0, 8);
    c.margin = num(els.cfgMargin, c.margin, 0, 600);
    c.width = num(els.cfgWidth, c.width, 400, 3000);
    c.shadow = els.cfgShadow.checked;
    c.show_pair = els.cfgPair.checked;
    c.show_trans = els.cfgTrans.checked;
    c.close_to_exit = els.cfgCloseToExit.checked;
    c.offset_step = num(els.cfgOffsetStep, c.offset_step, 10, 1000);
    c.global_offset = num(els.cfgGlobalOffset, c.global_offset, -5000, 5000);
    c.round_no_repeat = els.cfgRoundNoRepeat.checked;
    c.check_updates = els.cfgCheckUpdates.checked;
    c.font_path = S.fontPath;
    c.anchor = S.anchor;
    c.stroke_color = LS.rgbaFromHex(
      els.cfgStrokeColor.value,
      c.stroke_color && c.stroke_color[3] !== undefined ? c.stroke_color[3] : 255
    );
    for (const [, key] of COLOR_ROWS) {
      const input = S.colorInputs[key];
      if (!input) continue;
      const alpha = c[key] && c[key][3] !== undefined ? c[key][3] : 255;
      c[key] = LS.rgbaFromHex(input.value, alpha);
    }
    if (!c.hotkeys) c.hotkeys = {};
    for (const [key] of HOTKEY_ROWS) {
      const input = S.hotkeyInputs[key];
      const fallback = (S.defaults && S.defaults.hotkeys && S.defaults.hotkeys[key]) || "";
      c.hotkeys[key] = String((input && input.value) || "").trim() || fallback;
    }
    return c;
  }

  function onFormChange() {
    if (!S.current) return;
    readForm();
    S.els.cfgStrokeColorHex.textContent = S.els.cfgStrokeColor.value;
    renderPreview();
  }

  function schedulePositionLive(delay) {
    if (positionLiveTimer) clearTimeout(positionLiveTimer);
    positionLiveTimer = setTimeout(() => {
      positionLiveTimer = null;
      applyPositionLive();
    }, delay === undefined ? 160 : delay);
  }

  async function applyPositionLive() {
    if (!S.current || !S.els.page || S.els.page.hidden) return;
    readForm();
    const seq = ++positionLiveSeq;
    try {
      // 用主进程当前配置当底，只改「位置」卡片里的几项，
      // 这样其它还没点保存的编辑不会被顺带写入。
      const baseline = await window.desktop.getConfig();
      const payload = clone(baseline);
      payload.anchor = S.anchor;
      payload.margin = S.current.margin;
      payload.width = S.current.width;
      if (payload.anchor !== "custom") {
        payload.x = null;
        payload.y = null;
      }
      const res = await window.desktop.saveConfig(payload);
      if (seq !== positionLiveSeq) return;
      const c = res.config || payload;
      S.saved = clone(c);
      S.saved.hotkeys = Object.assign(
        {},
        (S.defaults && S.defaults.hotkeys) || {},
        c.hotkeys || {}
      );
      S.current.anchor = c.anchor;
      S.current.margin = c.margin;
      S.current.width = c.width;
      S.current.x = c.x;
      S.current.y = c.y;
      S.els.cfgMargin.value = String(c.margin);
      S.els.cfgWidth.value = String(c.width);
      S.anchor = c.anchor || "top";
      updateAnchorButtons();
      renderPreview();
      setStatus("位置已实时更新。");
    } catch (err) {
      if (seq === positionLiveSeq) {
        setStatus("位置更新失败：" + String((err && err.message) || err));
      }
    }
  }

  /* ---------------- 预览 ---------------- */

  function makeStyleMap(cfg) {
    const style = LS.fontFor(cfg);
    const base = Math.max(14, Math.min(Number(cfg.font_size) || 40, 34));
    const stroke = Math.min(4, Math.max(0, Math.round(Number(cfg.stroke) || 0)));
    return {
      family: style.family,
      weight: style.weight,
      base,
      sub: Math.max(11, Math.round(base * 0.58)),
      trans: Math.max(10, Math.round(base * 0.42)),
      stroke,
      strokeColor: LS.rgba(cfg.stroke_color),
      shadow: cfg.shadow
        ? "0 " + Math.max(1, Math.round(base / 16)) + "px 0 rgba(0,0,0,0.51)"
        : "none",
    };
  }

  function previewLine(box, text, dy, size, color, strokeW, map, karaokeRatio, playedColor, align) {
    const line = document.createElement("div");
    line.className = "pv-line";
    line.style.top = "calc(50% + " + dy + "px)";
    if (align === "left") {
      line.style.left = "8%";
      line.style.right = "auto";
      line.style.transform = "translateY(-50%)";
      line.style.textAlign = "left";
    } else if (align === "right") {
      line.style.left = "auto";
      line.style.right = "8%";
      line.style.transform = "translateY(-50%)";
      line.style.textAlign = "right";
    }
    line.style.fontFamily = map.family;
    line.style.fontWeight = map.weight;
    line.style.fontSize = size + "px";
    line.style.color = color;
    line.style.webkitTextStroke = strokeW > 0 ? strokeW + "px " + map.strokeColor : "0";
    line.style.textShadow = map.shadow;
    if (karaokeRatio !== undefined) {
      const chars = Array.from(text);
      const played = Math.round(chars.length * karaokeRatio);
      chars.forEach((ch, i) => {
        const sp = document.createElement("span");
        sp.textContent = ch;
        sp.style.color = i < played ? playedColor : color;
        line.appendChild(sp);
      });
    } else {
      line.textContent = text;
    }
    box.appendChild(line);
  }

  function renderPreview() {
    const cfg = S.current;
    const box = S.els.preview;
    if (!cfg || !box) return;
    box.style.background = previewBgHex(cfg);
    box.textContent = "";
    const map = makeStyleMap(cfg);
    if (cfg.show_pair) {
      // 双句预览：两句字号相同，左上和右下各跟一句自己的翻译。
      const pairBase = Math.max(12, Math.min(map.base, 28));
      const pairTrans = Math.max(10, Math.round(pairBase * 0.42));
      previewLine(
        box,
        "你说要去很远的地方",
        -map.base * 1.15,
        pairBase,
        LS.rgba(cfg.color_current),
        map.stroke,
        map,
        0.55,
        LS.rgba(cfg.color_played),
        "left"
      );
      previewLine(
        box,
        "下一句歌词",
        map.base * 0.55,
        pairBase,
        LS.rgba(cfg.color_current),
        map.stroke,
        map,
        undefined,
        undefined,
        "right"
      );
      if (cfg.show_trans !== false) {
        previewLine(
          box,
          "歌词翻译预览",
          -map.base * 0.45,
          pairTrans,
          LS.rgba(cfg.color_trans),
          Math.max(0, map.stroke - 1),
          map,
          undefined,
          undefined,
          "left"
        );
        previewLine(
          box,
          "下一句翻译预览",
          map.base * 1.25,
          pairTrans,
          LS.rgba(cfg.color_trans),
          Math.max(0, map.stroke - 1),
          map,
          undefined,
          undefined,
          "right"
        );
      }
      return;
    }
    previewLine(
      box,
      "你说要去很远的地方",
      0,
      map.base,
      LS.rgba(cfg.color_current),
      map.stroke,
      map,
      0.55,
      LS.rgba(cfg.color_played)
    );
    if (cfg.show_trans !== false) {
      previewLine(
        box,
        "歌词翻译预览",
        map.base * 0.95,
        map.trans,
        LS.rgba(cfg.color_trans),
        Math.max(0, map.stroke - 1),
        map
      );
    }
  }

  /* ---------------- 标签页 ---------------- */

  function switchTab(tab) {
    S.activeTab = ["player", "appearance", "hotkeys"].includes(tab) ? tab : "player";
    document.querySelectorAll(".settings-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === S.activeTab);
    });
    const map = {
      appearance: "settingsAppearance",
      player: "settingsPlayer",
      hotkeys: "settingsHotkeys",
    };
    for (const [key, id] of Object.entries(map)) {
      const pane = $(id);
      if (pane) pane.hidden = key !== S.activeTab;
    }
  }

  /* ---------------- 歌词选择记录 ---------------- */

  function updateDeleteButtonState() {
    const checks = Array.from(document.querySelectorAll("#settingsSelBody input.sel-check"));
    const checked = checks.filter((cb) => cb.checked);
    const busy = !!(
      S.exportingLyrics ||
      S.exportingSelections ||
      S.importingSelections
    );
    S.els.btnSelDelete.disabled = checked.length === 0 || busy;
    S.els.btnSelDelete.textContent = checked.length ? "删除选中（" + checked.length + "）" : "删除选中";
    if (S.els.btnSelDownload) {
      S.els.btnSelDownload.disabled = checked.length === 0 || busy;
      S.els.btnSelDownload.textContent = busy
        ? "正在导出…"
        : checked.length ? "下载歌词（" + checked.length + "）" : "下载歌词";
    }
    if (S.els.btnSelExport) {
      S.els.btnSelExport.disabled = busy;
      S.els.btnSelExport.textContent = S.exportingSelections ? "正在导出…" : "导出选择记录";
    }
    if (S.els.btnSelImport) {
      S.els.btnSelImport.disabled = busy;
      S.els.btnSelImport.textContent = S.importingSelections ? "正在导入…" : "导入选择记录";
    }
    S.els.selCheckAll.checked = checks.length > 0 && checked.length === checks.length;
    S.els.selCheckAll.indeterminate = checked.length > 0 && checked.length < checks.length;
  }

  function updateSortButtons() {
    if (!S.els.selSortName) return;
    S.els.selSortName.classList.toggle("active", S.sortField === "name");
    S.els.selSortTime.classList.toggle("active", S.sortField === "time");
    S.els.selSortDir.textContent = S.sortDir === "desc" ? "↓ 倒序" : "↑ 正序";
  }

  function renderSelectionRows() {
    const body = S.els.settingsSelBody;
    const checkedKeys = new Set(
      Array.from(document.querySelectorAll("#settingsSelBody input.sel-check:checked"))
        .map((cb) => cb.closest("tr") && cb.closest("tr").dataset.key)
        .filter(Boolean)
    );
    body.textContent = "";
    updateSortButtons();
    const query = String((S.els.selSearchInput && S.els.selSearchInput.value) || "")
      .trim().toLowerCase();
    const tokens = query.split(/\s+/).filter(Boolean);
    const filtered = S.items.filter((item) => {
      if (!tokens.length) return true;
      const sourceName = SOURCE_NAMES[item.source] || String(item.source || "");
      const hay = [
        item.name, item.singer, item.bvid, item.cid, item.songMid, item.label,
        item.source, sourceName, item.updated_at,
      ].map((value) => String(value || "")).join(" ").toLowerCase();
      return tokens.every((token) => hay.includes(token));
    });
    const nameCompare = (a, b) =>
      selectionNameCollator.compare(String(a.name || ""), String(b.name || "")) ||
      selectionNameCollator.compare(String(a.singer || ""), String(b.singer || ""));
    const visible = filtered.slice().sort((a, b) => {
      let cmp;
      if (S.sortField === "time") {
        cmp = String(a.updated_at || "").localeCompare(String(b.updated_at || ""));
        if (cmp === 0) cmp = nameCompare(a, b);
      } else {
        cmp = nameCompare(a, b);
      }
      return S.sortDir === "desc" ? -cmp : cmp;
    });
    S.els.settingsSelEmpty.hidden = visible.length > 0;
    S.els.settingsSelEmpty.textContent = S.items.length
      ? "没有匹配的歌词选择记录"
      : "还没有歌词选择记录";
    for (const item of visible) {
      const tr = document.createElement("tr");
      tr.dataset.key = item.key;
      tr.title = item.label || item.name || "";

      const tdCheck = document.createElement("td");
      tdCheck.className = "sel-col-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "sel-check";
      cb.checked = checkedKeys.has(item.key);
      cb.addEventListener("change", updateDeleteButtonState);
      tdCheck.appendChild(cb);

      const tdName = document.createElement("td");
      tdName.className = "sel-name";
      tdName.textContent = String(item.name || item.key || "");
      tdName.title = "双击复制歌名";
      tdName.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        copySelectionName(tdName.textContent || "");
      });

      const tdSinger = document.createElement("td");
      tdSinger.textContent = String(item.singer || "");

      const tdSrc = document.createElement("td");
      tdSrc.textContent = SOURCE_NAMES[item.source] || String(item.source || "—");

      const tdBv = document.createElement("td");
      if (item.bvid) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "link-btn";
        link.textContent = item.bvid;
        link.title = "在浏览器打开原视频";
        link.addEventListener("click", (e) => {
          e.stopPropagation();
          window.desktop
            .openExternal("https://www.bilibili.com/video/" + item.bvid)
            .catch(() => {});
        });
        tdBv.appendChild(link);
      } else {
        tdBv.textContent = "—";
        tdBv.className = "sel-muted";
      }

      const tdOff = document.createElement("td");
      tdOff.className = "sel-offset";
      tdOff.textContent = String(Number(item.offset) || 0);

      const tdTime = document.createElement("td");
      tdTime.className = "sel-time";
      tdTime.textContent = String(item.updated_at || "—");

      tr.append(tdCheck, tdName, tdSinger, tdSrc, tdBv, tdOff, tdTime);
      tr.addEventListener("dblclick", (e) => {
        if (e.target.closest("input,button")) return;
        openEditSelection(item);
      });
      body.appendChild(tr);
    }
    S.els.settingsSelCount.textContent = tokens.length
      ? "匹配 " + visible.length + " / 共 " + S.items.length + " 条记录"
      : "共 " + S.items.length + " 条记录";
    S.els.selCheckAll.checked = false;
    S.els.selCheckAll.indeterminate = false;
    updateDeleteButtonState();
  }

  async function refreshSelections() {
    if (!S.bridge || !S.bridge.isOpen()) {
      S.items = [];
      renderSelectionRows();
      S.els.settingsSelCount.textContent = "歌词服务未连接";
      return false;
    }
    try {
      const res = await S.bridge.listSelections();
      S.items = Array.isArray(res.items) ? res.items : [];
      renderSelectionRows();
      return true;
    } catch (err) {
      S.items = [];
      renderSelectionRows();
      S.els.settingsSelCount.textContent = "读取失败：" + String((err && err.message) || err);
      return false;
    }
  }

  async function copySelectionName(text) {
    const name = String(text || "").trim();
    if (!name) return;
    try {
      await window.desktop.copyText(name);
      UI.toast("已复制歌名：" + name, 1800);
    } catch (err) {
      UI.toast("复制歌名失败：" + String((err && err.message) || err));
    }
  }

  function loadVersionInfo() {
    if (!S.els.appVersionText) return;
    window.desktop
      .getInfo()
      .then((info) => {
        S.els.appVersionText.textContent = "v" + String((info && info.version) || "未知");
      })
      .catch(() => {
        S.els.appVersionText.textContent = "未知";
      });
  }

  async function checkForUpdate() {
    const els = S.els;
    if (!els.btnCheckUpdate || els.btnCheckUpdate.disabled) return;
    S.updateUrl = "";
    els.btnOpenUpdatePage.hidden = true;
    els.btnCheckUpdate.disabled = true;
    els.btnCheckUpdate.textContent = "正在检查…";
    els.updateStatus.textContent = "正在检查更新…";
    try {
      const res = await window.desktop.checkForUpdate();
      if (!res || res.ok === false) {
        els.updateStatus.textContent =
          (res && res.message) ||
          (res && res.status === "unconfigured" ? "当前版本还没有内置更新源地址。" : "检查更新失败。");
        return;
      }
      if (res.status === "latest") {
        els.updateStatus.textContent =
          "当前已是最新版本 v" + String(res.latestVersion || res.currentVersion || "");
        return;
      }
      if (res.status === "available") {
        S.updateUrl = res.url || "";
        els.updateStatus.textContent =
          "发现新版本 v" + res.latestVersion + "（当前 v" + res.currentVersion + "）" +
          (S.updateUrl ? "。" : "，但更新源没有提供下载地址。");
        els.btnOpenUpdatePage.hidden = !S.updateUrl;
        return;
      }
      els.updateStatus.textContent = (res && res.message) || "没有可用的更新结果。";
    } catch (err) {
      els.updateStatus.textContent = "检查更新失败：" + String((err && err.message) || err);
    } finally {
      els.btnCheckUpdate.disabled = false;
      els.btnCheckUpdate.textContent = "检查更新";
    }
  }

  function openEditSelection(item) {
    const body = document.createElement("div");
    body.style.display = "flex";
    body.style.flexDirection = "column";
    body.style.gap = "10px";
    const rowName = document.createElement("div");
    rowName.className = "form-row";
    const labelName = document.createElement("label");
    labelName.textContent = "歌名";
    const inputName = document.createElement("input");
    inputName.type = "text";
    inputName.value = item.name || "";
    rowName.append(labelName, inputName);
    const rowSinger = document.createElement("div");
    rowSinger.className = "form-row";
    const labelSinger = document.createElement("label");
    labelSinger.textContent = "歌手";
    const inputSinger = document.createElement("input");
    inputSinger.type = "text";
    inputSinger.value = item.singer || "";
    rowSinger.append(labelSinger, inputSinger);
    body.append(rowName, rowSinger);

    UI.openModal({
      title: "编辑歌词信息",
      narrow: true,
      body: body,
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        {
          text: "确定",
          className: "btn primary",
          onClick: async (close) => {
            const name = inputName.value.trim();
            const singer = inputSinger.value.trim();
            if (!name) {
              UI.toast("歌名不能为空");
              inputName.focus();
              return;
            }
            if (!S.bridge || !S.bridge.isOpen()) {
              UI.toast("歌词服务未连接");
              return;
            }
            try {
              const res = await S.bridge.updateSelection(item.key, name, singer);
              if (!res.ok) {
                UI.toast(res.error || "保存失败");
                return;
              }
              close();
              const cur = getCurrentSong();
              const affected =
                cur &&
                ((item.cid && String(item.cid) === String(cur.cid)) ||
                  (!item.cid && item.bvid && item.bvid === cur.bvid));
              await refreshSelections();
              setStatus("已更新：" + name);
              if (affected && window.Lyrics && window.Lyrics.refresh) window.Lyrics.refresh();
            } catch (err) {
              UI.toast("保存失败：" + String((err && err.message) || err));
            }
          },
        },
      ],
      onOpen: () => setTimeout(() => inputName.focus(), 0),
    });
  }

  function deleteSelected() {
    const keys = Array.from(
      document.querySelectorAll("#settingsSelBody input.sel-check:checked")
    ).map((cb) => cb.closest("tr").dataset.key);
    if (!keys.length) {
      setStatus("先在表格里勾选要删除的行");
      return;
    }
    UI.openModal({
      title: "删除选择记录",
      narrow: true,
      body:
        "确定删除选中的 " +
        keys.length +
        " 条歌词选择记录吗？只删「选了哪条歌词」的记录，下次播放会重新自动匹配。",
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        {
          text: "删除",
          className: "btn danger",
          onClick: async (close) => {
            close();
            if (!S.bridge || !S.bridge.isOpen()) {
              setStatus("歌词服务未连接");
              return;
            }
            const cur = getCurrentSong();
            const affected = S.items.some(
              (it) =>
                keys.includes(it.key) &&
                cur &&
                ((it.cid && String(it.cid) === String(cur.cid)) ||
                  (!it.cid && it.bvid && it.bvid === cur.bvid))
            );
            try {
              const res = await S.bridge.deleteSelections(keys);
              if (res.error) {
                setStatus(res.error);
                return;
              }
              await refreshSelections();
              setStatus("已删除 " + (Number(res.removed) || 0) + " 条记录");
              if (affected && window.Lyrics && window.Lyrics.refresh) window.Lyrics.refresh();
            } catch (err) {
              setStatus("删除失败：" + String((err && err.message) || err));
            }
          },
        },
      ],
    });
  }

  function lyricExportBase(item) {
    const name = String(item.name || item.label || item.cid || "歌词").trim();
    const singer = String(item.singer || "").trim();
    return name + (singer ? " - " + singer : "");
  }

  async function downloadSelectedLyrics() {
    if (S.exportingLyrics) return;
    const keys = Array.from(
      document.querySelectorAll("#settingsSelBody input.sel-check:checked")
    ).map((cb) => cb.closest("tr").dataset.key);
    if (!keys.length) {
      setStatus("先在表格里勾选要下载的歌词行");
      return;
    }
    const items = keys
      .map((key) => S.items.find((item) => item.key === key))
      .filter(Boolean);
    if (!items.length) return;
    if (!S.bridge || !S.bridge.isOpen()) {
      setStatus("歌词服务未连接，无法读取歌词");
      return;
    }
    S.exportingLyrics = true;
    updateDeleteButtonState();
    const files = [];
    const failures = [];
    try {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setStatus(
          "正在读取歌词 " + (i + 1) + " / " + items.length + "：" + (item.name || item.key)
        );
        try {
          const res = await S.bridge.getSelection({
            cid: item.cid,
            name: item.name,
            singer: item.singer,
          });
          const lrc = String((res && res.lrc) || "").trim();
          if (!lrc) {
            failures.push((item.name || item.key) + "：没有取到歌词");
            continue;
          }
          const baseName = lyricExportBase(item);
          files.push({ fileName: baseName + ".lrc", text: lrc });
          const trans = String((res && res.trans) || "").trim();
          if (trans) files.push({ fileName: baseName + ".trans.lrc", text: trans });
        } catch (err) {
          failures.push(
            (item.name || item.key) + "：" + String((err && err.message) || err)
          );
        }
      }
      if (!files.length) {
        setStatus("没有可下载的歌词" + (failures.length ? "：" + failures.join("；") : ""));
        return;
      }
      const exportSink = S.lyricExportSink || window.desktop.saveLyricFiles;
      const saved = await exportSink.call(window.desktop, { files });
      if (saved && saved.canceled) {
        setStatus("已取消下载歌词文件");
        return;
      }
      if (!saved || saved.ok === false) {
        setStatus(
          "下载歌词文件失败：" + String((saved && saved.error) || "未知错误")
        );
        return;
      }
      let msg = "已保存 " + saved.saved + " 个歌词文件到 " + saved.dir;
      if (failures.length) {
        msg += "；" + failures.length + " 首没有取到歌词：" + failures.join("；");
      }
      if (Array.isArray(saved.errors) && saved.errors.length) {
        msg += "；部分文件保存失败：" + saved.errors.join("；");
      }
      setStatus(msg);
      UI.toast("歌词下载完成：保存了 " + saved.saved + " 个文件", 3000);
    } catch (err) {
      setStatus("下载歌词文件失败：" + String((err && err.message) || err));
    } finally {
      S.exportingLyrics = false;
      updateDeleteButtonState();
    }
  }

  function selectionExportRecord(item) {
    const fields = [
      "cid", "bvid", "name", "singer", "source", "songMid", "label",
      "offset", "offset_src", "disabled", "has_lrc", "has_trans",
    ];
    const record = {};
    for (const field of fields) record[field] = item[field];
    record.offset = Number(record.offset) || 0;
    return record;
  }

  function extractSelectionImportRecords(data) {
    if (Array.isArray(data)) {
      return data.filter((item) => item && typeof item === "object" && !Array.isArray(item));
    }
    if (!data || typeof data !== "object") return [];
    if (Array.isArray(data.records)) return data.records;
    if (Array.isArray(data.selections)) return data.selections;
    const out = [];
    for (const [key, value] of Object.entries(data)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      if (typeof value.cid === "string" && value.cid.trim()) {
        out.push(value);
      } else if (key.startsWith("cid:")) {
        out.push(Object.assign({ cid: key.slice(4) }, value));
      } else if (key.startsWith("bv:")) {
        out.push(Object.assign({ bvid: key.slice(3) }, value));
      } else {
        out.push(value);
      }
    }
    return out;
  }

  async function exportSelectionsFile() {
    if (S.exportingSelections || S.importingSelections || S.exportingLyrics) return;
    if (!S.bridge || !S.bridge.isOpen()) {
      setStatus("歌词服务未连接，无法读取选择记录");
      return;
    }
    S.exportingSelections = true;
    updateDeleteButtonState();
    try {
      setStatus("正在读取选择记录…");
      const res = await S.bridge.listSelections();
      const all = Array.isArray(res && res.items) ? res.items : [];
      const records = [];
      let localCount = 0;
      for (const item of all) {
        if (!item || String(item.source || "") === "local") {
          if (item && String(item.source || "") === "local") localCount++;
          continue;
        }
        if (!item.cid || !item.songMid || !["qq", "kugou", "netease"].includes(String(item.source))) {
          continue;
        }
        records.push(selectionExportRecord(item));
      }
      if (!records.length) {
        setStatus("没有可导出的在线歌词选择记录");
        return;
      }
      const payload = {
        format: "dafeiyu-lyric-selections",
        version: 1,
        exportedAt: new Date().toISOString(),
        records,
      };
      const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const saveSink = S.selectionSaveSink || window.desktop.saveSelectionsFile;
      const saved = await saveSink.call(window.desktop, {
        defaultName: "大肥鱼歌词选择记录-" + day + ".json",
        data: payload,
      });
      if (saved && saved.canceled) {
        setStatus("已取消导出选择记录");
        return;
      }
      if (!saved || saved.ok === false) {
        setStatus("导出选择记录失败：" + String((saved && saved.error) || "未知错误"));
        return;
      }
      let msg = "已导出 " + records.length + " 条在线歌词选择记录到 " + saved.path;
      if (localCount) msg += "（" + localCount + " 条本地歌词记录未包含，需单独备份本地 LRC）";
      setStatus(msg);
      UI.toast("已导出 " + records.length + " 条歌词选择记录", 2500);
    } catch (err) {
      setStatus("导出选择记录失败：" + String((err && err.message) || err));
    } finally {
      S.exportingSelections = false;
      updateDeleteButtonState();
    }
  }

  async function importSelectionsFile() {
    if (S.exportingSelections || S.importingSelections || S.exportingLyrics) return;
    if (!S.bridge || !S.bridge.isOpen()) {
      setStatus("歌词服务未连接，无法导入选择记录");
      return;
    }
    S.importingSelections = true;
    updateDeleteButtonState();
    try {
      const pickSink = S.selectionPickSink || window.desktop.pickSelectionsFile;
      const picked = await pickSink.call(window.desktop);
      if (picked && picked.canceled) {
        setStatus("已取消导入选择记录");
        return;
      }
      if (!picked || picked.ok === false) {
        setStatus("读取选择记录文件失败：" + String((picked && picked.error) || "未知错误"));
        return;
      }
      let data;
      try {
        data = JSON.parse(String(picked.text || "").replace(/^\uFEFF/, ""));
      } catch (err) {
        setStatus("导入失败：" + picked.fileName + " 不是有效的 JSON 文件");
        return;
      }
      const records = extractSelectionImportRecords(data);
      if (!records.length) {
        setStatus("导入失败：文件里没有可识别的歌词选择记录");
        return;
      }
      setStatus("正在合并 " + records.length + " 条歌词选择记录…");
      const res = await S.bridge.importSelections(records);
      if (!res || res.ok === false) {
        setStatus("导入失败：" + String((res && (res.error || res.message)) || "未知错误"));
        return;
      }
      const summary = res.summary || {};
      await refreshSelections();
      if (summary.added && window.Lyrics && typeof window.Lyrics.refresh === "function") {
        window.Lyrics.refresh();
      }
      const msg =
        "导入完成：新增 " + (Number(summary.added) || 0) +
        " 条，已存在跳过 " + (Number(summary.skipped_existing) || 0) +
        " 条，文件内重复跳过 " + (Number(summary.skipped_duplicate) || 0) +
        " 条，无效 " + (Number(summary.invalid) || 0) + " 条。";
      setStatus(msg);
      UI.toast("歌词选择记录导入完成", 2500);
    } catch (err) {
      setStatus("导入选择记录失败：" + String((err && err.message) || err));
    } finally {
      S.importingSelections = false;
      updateDeleteButtonState();
    }
  }

  /* ---------------- 打开 / 保存 / 重置 ---------------- */

  function isDirty() {
    if (!S.current || !S.saved) return false;
    readForm();
    try {
      return (
        JSON.stringify(canonicalize(S.current)) !==
        JSON.stringify(canonicalize(S.saved))
      );
    } catch (err) {
      return true;
    }
  }

  function openLyricsData() {
    setStatus("");
    refreshSelections();
  }

  async function open() {
    try {
      if (!S.defaults) S.defaults = await window.desktop.getDefaultConfig();
      const cfg = await window.desktop.getConfig();
      S.saved = clone(cfg);
      S.current = clone(cfg);
    } catch (err) {
      UI.toast("读取设置失败：" + String((err && err.message) || err));
      return;
    }
    S.current.hotkeys = Object.assign(
      {},
      (S.defaults && S.defaults.hotkeys) || {},
      S.current.hotkeys || {}
    );
    fillForm(S.current);
    S.updateUrl = "";
    S.els.btnOpenUpdatePage.hidden = true;
    S.els.btnCheckUpdate.disabled = false;
    S.els.btnCheckUpdate.textContent = "检查更新";
    S.els.updateStatus.textContent = "";
    loadVersionInfo();
    setStatus("");
    switchTab(S.activeTab);
    renderPreview();
  }

async function save() {
  if (!S.current) return;
  readForm();
  const payload = clone(S.current);
  // 锁定开关已移到下方播放条，保存其它设置时不要用旧快照覆盖当前锁定状态。
  delete payload.locked;
    try {
      const res = await window.desktop.saveConfig(payload);
      S.saved = clone(res.config);
      S.current = clone(res.config);
      S.current.hotkeys = Object.assign(
        {},
        (S.defaults && S.defaults.hotkeys) || {},
        S.current.hotkeys || {}
      );
      fillForm(S.current);
      renderPreview();
      let msg = "已保存，桌面歌词窗口已应用。";
      const errs = Array.isArray(res.hotkeyErrors) ? res.hotkeyErrors : [];
      if (errs.length) {
        msg +=
          " 快捷键注册失败：" +
          errs
            .map(
              (e) =>
                (HOTKEY_LABELS[e.name] || e.name) +
                "（" +
                (e.text || e.accelerator) +
                "）"
            )
            .join("、") +
          "，可能被其他程序占用。";
      }
      setStatus(msg);
    } catch (err) {
      UI.toast("保存失败：" + String((err && err.message) || err));
    }
  }

  function reset() {
    if (!S.defaults) return;
    S.current = clone(S.defaults);
    S.current.hotkeys = Object.assign({}, S.defaults.hotkeys || {});
    fillForm(S.current);
    renderPreview();
    setStatus("已恢复默认值，点击保存后生效。");
  }

  /* ---------------- 初始化 ---------------- */

  function init(opts) {
    S.bridge = opts.bridge;
    const els = (S.els = {
      page: $("settingsPage"),
      appearance: $("settingsAppearance"),
      player: $("settingsPlayer"),
      hotkeys: $("settingsHotkeys"),
      preview: $("settingsPreview"),
      cfgPreviewBg: $("cfgPreviewBg"),
      settingsAnchors: $("settingsAnchors"),
      cfgMargin: $("cfgMargin"),
      cfgWidth: $("cfgWidth"),
      cfgFontSize: $("cfgFontSize"),
      cfgFonts: $("cfgFonts"),
      cfgOpacity: $("cfgOpacity"),
      cfgStroke: $("cfgStroke"),
      cfgStrokeColor: $("cfgStrokeColor"),
      cfgStrokeColorHex: $("cfgStrokeColorHex"),
      cfgShadow: $("cfgShadow"),
      cfgPair: $("cfgPair"),
      cfgTrans: $("cfgTrans"),
      cfgCloseToExit: $("cfgCloseToExit"),
      cfgOffsetStep: $("cfgOffsetStep"),
      cfgGlobalOffset: $("cfgGlobalOffset"),
      cfgRoundNoRepeat: $("cfgRoundNoRepeat"),
      cfgCheckUpdates: $("cfgCheckUpdates"),
      appVersionText: $("appVersionText"),
      btnCheckUpdate: $("btnCheckUpdate"),
      btnOpenUpdatePage: $("btnOpenUpdatePage"),
      updateStatus: $("updateStatus"),
      cfgColors: $("cfgColors"),
      settingsSelCount: $("settingsSelCount"),
      selSearchInput: $("selSearchInput"),
      selCheckAll: $("selCheckAll"),
      settingsSelBody: $("settingsSelBody"),
      settingsSelEmpty: $("settingsSelEmpty"),
      btnSelDownload: $("btnSelDownload"),
      btnSelExport: $("btnSelExport"),
      btnSelImport: $("btnSelImport"),
      btnSelDelete: $("btnSelDelete"),
      btnSelRefresh: $("btnSelRefresh"),
      selSortName: $("selSortName"),
      selSortTime: $("selSortTime"),
      selSortDir: $("selSortDir"),
      settingsHotkeyRows: $("settingsHotkeyRows"),
      settingsStatus: $("settingsStatus"),
      lyricsDataStatus: $("lyricsDataStatus"),
      btnSettingsReset: $("btnSettingsReset"),
      btnSettingsSave: $("btnSettingsSave"),
    });

    // 字体按钮
    els.cfgFonts.textContent = "";
    for (const font of LS.FONT_CHOICES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "font-btn";
      btn.textContent = font.label;
      btn.addEventListener("click", () => {
        S.fontPath = font.path;
        updateFontButtons();
        renderPreview();
      });
      S.fontButtons[font.path] = btn;
      els.cfgFonts.appendChild(btn);
    }

    // 位置按钮
    els.settingsAnchors.textContent = "";
    for (const [label, value] of ANCHORS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "anchor-btn";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        S.anchor = value;
        updateAnchorButtons();
        renderPreview();
        schedulePositionLive(100);
      });
      S.anchorButtons[value] = btn;
      els.settingsAnchors.appendChild(btn);
    }

    // 颜色行
    els.cfgColors.textContent = "";
    for (const [label, key] of COLOR_ROWS) {
      const row = document.createElement("div");
      row.className = "color-row";
      const name = document.createElement("span");
      name.textContent = label;
      const input = document.createElement("input");
      input.type = "color";
      input.value = "#ffffff";
      const hex = document.createElement("span");
      hex.className = "hex-label";
      hex.textContent = "#ffffff";
      row.append(name, input, hex);
      els.cfgColors.appendChild(row);
      S.colorInputs[key] = input;
      S.colorHexLabels[key] = hex;
      input.addEventListener("input", () => {
        if (!S.current) return;
        const alpha = S.current[key] && S.current[key][3] !== undefined ? S.current[key][3] : 255;
        S.current[key] = LS.rgbaFromHex(input.value, alpha);
        hex.textContent = input.value;
        renderPreview();
      });
    }

    // 快捷键输入
    els.settingsHotkeyRows.textContent = "";
    for (const [key, label] of HOTKEY_ROWS) {
      const row = document.createElement("div");
      row.className = "field-row hotkey-row";
      const span = document.createElement("span");
      span.textContent = label;
      const input = document.createElement("input");
      input.type = "text";
      input.autocomplete = "off";
      input.readOnly = true;
      input.spellcheck = false;
      input.className = "hotkey-input";
      input.placeholder = "点击后按下组合键";
      input.title = "点击后按下组合键；Esc 取消，Backspace 恢复这一项的默认值";
      input.setAttribute("aria-label", "按下组合键设置：" + label);
      input.addEventListener("focus", () => onHotkeyFocus(key, input));
      input.addEventListener("blur", () => onHotkeyBlur(input));
      input.addEventListener("keydown", (event) => onHotkeyKeydown(key, event));
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "btn hotkey-reset";
      resetBtn.textContent = "恢复默认";
      resetBtn.title = "恢复这一项的默认快捷键";
      resetBtn.setAttribute("aria-label", "恢复默认快捷键：" + label);
      resetBtn.addEventListener("click", () => resetHotkeyDefault(key, input));
      row.append(span, input, resetBtn);
      els.settingsHotkeyRows.appendChild(row);
      S.hotkeyInputs[key] = input;
    }

    // 外观输入事件
    for (const id of ["cfgFontSize", "cfgOpacity", "cfgStroke", "cfgMargin", "cfgWidth", "cfgOffsetStep", "cfgGlobalOffset"]) {
      els[id].addEventListener("input", onFormChange);
      els[id].addEventListener("change", onFormChange);
    }
  for (const id of ["cfgShadow", "cfgPair", "cfgTrans", "cfgCloseToExit", "cfgCheckUpdates", "cfgRoundNoRepeat"]) {
    els[id].addEventListener("change", onFormChange);
  }
    for (const id of ["cfgMargin", "cfgWidth"]) {
      els[id].addEventListener("input", () => schedulePositionLive(160));
      els[id].addEventListener("change", () => schedulePositionLive(80));
    }
    els.cfgStrokeColor.addEventListener("input", onFormChange);

    // 预览背景
    els.cfgPreviewBg.addEventListener("input", () => {
      if (!S.current) return;
      S.current.preview_bg = els.cfgPreviewBg.value;
      renderPreview();
    });

    // 标签页
    document.querySelectorAll(".settings-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // 底部按钮
    els.btnSettingsSave.addEventListener("click", save);
    els.btnSettingsReset.addEventListener("click", reset);

    // 歌词记录
    els.btnSelRefresh.addEventListener("click", async () => {
      const ok = await refreshSelections();
      if (ok) setStatus("已刷新，共 " + S.items.length + " 条记录");
    });
    els.btnSelDelete.addEventListener("click", deleteSelected);
    els.btnSelDownload.addEventListener("click", downloadSelectedLyrics);
    els.btnSelExport.addEventListener("click", exportSelectionsFile);
    els.btnSelImport.addEventListener("click", importSelectionsFile);
    els.selSortName.addEventListener("click", () => {
      S.sortField = "name";
      renderSelectionRows();
    });
    els.selSortTime.addEventListener("click", () => {
      S.sortField = "time";
      renderSelectionRows();
    });
    els.selSortDir.addEventListener("click", () => {
      S.sortDir = S.sortDir === "asc" ? "desc" : "asc";
      renderSelectionRows();
    });
    els.btnCheckUpdate.addEventListener("click", checkForUpdate);
    els.btnOpenUpdatePage.addEventListener("click", () => {
      if (S.updateUrl) window.desktop.openExternal(S.updateUrl).catch(() => {});
    });
    els.selSearchInput.addEventListener("input", renderSelectionRows);
    els.selCheckAll.addEventListener("change", () => {
      const on = els.selCheckAll.checked;
      document
        .querySelectorAll("#settingsSelBody input.sel-check")
        .forEach((cb) => (cb.checked = on));
      updateDeleteButtonState();
    });
  }

  window.SettingsPage = {
    init,
    open,
    save,
    reset,
    isDirty,
    openLyricsData,
    refreshSelections,
    switchTab,
    state: S,
  };
})();

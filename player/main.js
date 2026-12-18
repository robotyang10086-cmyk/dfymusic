/* 大肥鱼播放器 · Electron 主进程
 *
 * 负责：
 *   - 主窗口（歌单、正在播放页、设置页）
 *   - 桌面歌词窗口（透明置顶、鼠标穿透、可拖动）、托盘、全局快捷键
 *   - config.json 读写（外观 / 桌面歌词 / 热键），保存后立即应用到歌词窗口
 *   - 旧扩展歌单数据（library.json）和播放设置（settings.json）读写
 *   - B 站接口请求与本地音频代理（CDN 要 Referer，并支持 Range 拖动）
 *   - 探测 / 拉起 Python 歌词后端（main.py --service，WebSocket 8765）
 */
const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  session,
  Menu,
  Tray,
  screen,
  globalShortcut,
  dialog,
  clipboard,
} = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { refreshPlaylistFromSource } = require("./playlist-refresh");
const { writeLyricFiles } = require("./lyric-export");
const { mergeSeedSelections } = require("./selection-seed");
const { parseM3uLocalPlaylist, resolveRelativeLocalSongs, scanLocalAudioFolder } = require("./local-import");
const http = require("http");
const net = require("net");
const { Readable } = require("stream");
const { spawn } = require("child_process");
const { TextDecoder } = require("util");

const APP_NAME = "大肥鱼播放器";
// 更新清单地址固定由发布版本决定，不在界面里配置；发布后填在这里，
// 也可以用环境变量 DAFEIYU_UPDATE_FEED_URL 指定。
const UPDATE_FEED_URL = String(process.env.DAFEIYU_UPDATE_FEED_URL || "").trim();
const PACKAGED = app.isPackaged;
app.setName(APP_NAME);
const USER_DATA = app.getPath("userData");
const ROOT = PACKAGED ? process.resourcesPath : path.resolve(__dirname, "..");
const DATA_DIR = PACKAGED ? path.join(USER_DATA, "data") : path.join(__dirname, "data");
const LIBRARY_FILE = path.join(DATA_DIR, "library.json");
const DEFAULT_LIBRARY_FILE = path.join(__dirname, "default-library.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const CONFIG_FILE = PACKAGED ? path.join(USER_DATA, "config.json") : path.join(ROOT, "config.json");
const SELECTION_FILE = PACKAGED
  ? path.join(USER_DATA, "lyrics", "selections.json")
  : path.join(ROOT, "lyrics", "selections.json");
const DEFAULT_SELECTIONS_FILE = path.join(__dirname, "default-selections.json");
const DEFAULT_SELECTIONS_BASELINE_FILE = path.join(__dirname, "default-selections-baseline.json");
const SEED_STATE_FILE = path.join(path.dirname(SELECTION_FILE), "seed-state.json");
const BACKEND_DIR = PACKAGED ? path.join(process.resourcesPath, "backend") : ROOT;
const BACKEND_EXE = path.join(BACKEND_DIR, "bilimusic-backend.exe");
const HOTKEY_EXE = path.join(BACKEND_DIR, "hotkey-poll.exe");
const ICON_PATH = path.join(__dirname, "assets", "icon.ico");
try {
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

// 新用户还没有歌词选择记录时，写入随项目发布的一组共享记录。
// 已有记录（包括用户自己选择或删除后的结果）不会被覆盖。
function seedDefaultSelections() {
  try {
    if (!fs.existsSync(DEFAULT_SELECTIONS_FILE)) return;
    const hadLocal = fs.existsSync(SELECTION_FILE);
    let local = null;
    if (hadLocal) {
      try {
        local = JSON.parse(fs.readFileSync(SELECTION_FILE, "utf8"));
      } catch (err) {
        return; // 本地记录损坏时不要覆盖它
      }
      if (!local || typeof local !== "object" || Array.isArray(local)) return;
    }
    let seed;
    try {
      seed = JSON.parse(fs.readFileSync(DEFAULT_SELECTIONS_FILE, "utf8"));
    } catch (err) {
      return;
    }
    if (!seed || typeof seed !== "object" || Array.isArray(seed)) return;
    let baseline = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(DEFAULT_SELECTIONS_BASELINE_FILE, "utf8"));
      if (Array.isArray(parsed)) baseline = parsed;
    } catch (err) {
      /* 没有基线文件时仍可安全合并：只补本地缺少的 CID */
    }
    const hadState = fs.existsSync(SEED_STATE_FILE);
    let applied = [];
    if (hadState) {
      try {
        const state = JSON.parse(fs.readFileSync(SEED_STATE_FILE, "utf8"));
        if (state && Array.isArray(state.applied)) applied = state.applied;
      } catch (err) {
        applied = [];
      }
    } else if (hadLocal) {
      // 旧版本已随包分发过 baseline 里的记录，视为已经提供过，避免把用户删掉的旧种子补回来。
      applied = baseline.slice();
    }
    const merged = mergeSeedSelections({
      local,
      seed,
      applied,
      fresh: !hadLocal,
      now: new Date(),
    });
    if (!hadLocal || merged.summary.added > 0) {
      fs.mkdirSync(path.dirname(SELECTION_FILE), { recursive: true });
      fs.writeFileSync(SELECTION_FILE, JSON.stringify(merged.data, null, 1), "utf8");
    }
    fs.mkdirSync(path.dirname(SEED_STATE_FILE), { recursive: true });
    fs.writeFileSync(
      SEED_STATE_FILE,
      JSON.stringify({ applied: merged.applied, updated_at: new Date().toISOString() }, null, 1),
      "utf8"
    );
  } catch (err) {
    /* 写不了种子文件时，播放器仍可正常自动搜索歌词 */
  }
}
seedDefaultSelections();
} catch {}
const WS_PORT = 8765;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DEFAULT_HOTKEYS = {
  lock: "ctrl+alt+shift+L",
  hide: "ctrl+alt+shift+H",
  bigger: "ctrl+alt+shift+Up",
  smaller: "ctrl+alt+shift+Down",
};

// 旧默认值里有 Ctrl+Alt+方向键，容易被显卡旋转屏幕等系统快捷键占用，启动时迁移到新默认值。
const LEGACY_DEFAULT_HOTKEYS = {
  lock: "ctrl+alt+L",
  hide: "ctrl+alt+H",
  bigger: "ctrl+alt+Right",
  smaller: "ctrl+alt+Left",
};

// 与旧桌面歌词程序（winlyric.py DEFAULT_CONFIG）保持一致
const DEFAULT_CONFIG = {
  font_path: "C:\\Windows\\Fonts\\msyhbd.ttc",
  font_size: 40,
  width: 1100,
  height: 200,
  x: null,
  y: null,
  anchor: "top",
  margin: 100,
  color_current: [255, 255, 255, 255],
  color_played: [255, 214, 90, 255],
  color_trans: [225, 225, 235, 230],
  show_trans: true,
  hotkeys: Object.assign({}, DEFAULT_HOTKEYS),
  stroke: 0,
  stroke_color: [0, 0, 0, 60],
  shadow: true,
  locked: true,
  show_pair: false,
  opacity: 100,
  preview_bg: "#1d2030",
  close_to_exit: true,
  offset_step: 100,
  global_offset: 0,
  round_no_repeat: true,
  check_updates: false,
  ws_port: WS_PORT,
};

let mainWindow = null;
let lyricWindow = null;
let tray = null;
let backgroundTickTimer = null;
let lyricDrag = null;
let globalConfig = null;
let audioServer = null;
let audioPort = 0;
const localAudioRegistry = new Map();
let backendStarting = false;

let lastFrame = null;
let lyricUserHidden = false;
let applyingBounds = false;
let lastAppliedBounds = null;
let movedSaveTimer = null;
let hotkeyErrors = [];
let hotkeyPoller = null;
let quitting = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 通用读写 ---------------- */

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), "utf8");
  fs.renameSync(tmp, file);
}

function decodeLyricBuffer(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.slice(3).toString("utf8");
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buffer.slice(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buffer.slice(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch (err) {
    try {
      return new TextDecoder("gb18030").decode(buffer);
    } catch (err2) {
      return buffer.toString("utf8");
    }
  }
}

/* ---------------- 桌面歌词配置 ---------------- */

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function asInt(v, lo, hi, fallback) {
  return Math.round(clampNum(v, lo, hi, fallback));
}

function colorArr(v, fallback) {
  if (!Array.isArray(v) || v.length < 3) return fallback.slice();
  const rgb = v.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(Number(x) || 0))));
  const a = v.length > 3 ? Math.max(0, Math.min(255, Math.round(Number(v[3]) || 0))) : 255;
  return rgb.concat(a);
}

function sanitizeConfig(raw) {
  const base = raw && typeof raw === "object" ? raw : {};
  const rawHot = base.hotkeys && typeof base.hotkeys === "object" ? base.hotkeys : {};
  const hotkeys = {};
  for (const key of Object.keys(DEFAULT_HOTKEYS)) {
    let val = String(rawHot[key] === undefined ? DEFAULT_HOTKEYS[key] : rawHot[key] || "").trim();
    if (
      val &&
      LEGACY_DEFAULT_HOTKEYS[key] &&
      normalizeAccelerator(val) === normalizeAccelerator(LEGACY_DEFAULT_HOTKEYS[key])
    ) {
      val = DEFAULT_HOTKEYS[key];
    }
    hotkeys[key] = val || DEFAULT_HOTKEYS[key];
  }
  const anchor = ["top", "bottom", "center", "custom"].includes(base.anchor)
    ? base.anchor
    : "top";
  const out = Object.assign({}, DEFAULT_CONFIG, base, {
    font_path: String(base.font_path || DEFAULT_CONFIG.font_path),
    font_size: asInt(base.font_size, 8, 300, DEFAULT_CONFIG.font_size),
    width: asInt(base.width, 200, 5000, DEFAULT_CONFIG.width),
    height: asInt(base.height, 40, 1000, DEFAULT_CONFIG.height),
    anchor,
    margin: asInt(base.margin, 0, 1000, DEFAULT_CONFIG.margin),
    color_current: colorArr(base.color_current, DEFAULT_CONFIG.color_current),
    color_played: colorArr(base.color_played, DEFAULT_CONFIG.color_played),
    color_trans: colorArr(base.color_trans, DEFAULT_CONFIG.color_trans),
    show_trans: base.show_trans !== false,
    hotkeys,
    stroke: asInt(base.stroke, 0, 20, DEFAULT_CONFIG.stroke),
    stroke_color: colorArr(base.stroke_color, DEFAULT_CONFIG.stroke_color),
    shadow: base.shadow !== false,
    locked: base.locked !== false,
    // 兼容旧的“显示上一行和下一行”或“显示下一行”开关；现在统一为双句显示。
    show_pair: base.show_pair !== undefined
      ? !!base.show_pair
      : base.show_next !== undefined
        ? !!base.show_next
        : !!base.show_neighbors,
    opacity: asInt(base.opacity, 10, 100, DEFAULT_CONFIG.opacity),
    preview_bg: /^#[0-9a-fA-F]{6}$/.test(String(base.preview_bg || ""))
      ? base.preview_bg
      : DEFAULT_CONFIG.preview_bg,
    close_to_exit: base.close_to_exit !== false,
    offset_step: asInt(base.offset_step, 10, 1000, DEFAULT_CONFIG.offset_step),
    global_offset: asInt(base.global_offset, -5000, 5000, 0),
    round_no_repeat: base.round_no_repeat !== false,
    check_updates: base.check_updates === true,
    ws_port: asInt(base.ws_port, 1, 65535, WS_PORT),
  });
  delete out.ui_theme;
  delete out.preview_bg_custom;
  delete out.show_neighbors;
  delete out.show_next;
  delete out.color_prev;
  delete out.color_next;
  delete out.update_feed_url;
  const x = base.x === null || base.x === undefined || base.x === "" ? null : Number(base.x);
  const y = base.y === null || base.y === undefined || base.y === "" ? null : Number(base.y);
  out.x = Number.isFinite(x) ? Math.round(x) : null;
  out.y = Number.isFinite(y) ? Math.round(y) : null;
  if (out.anchor !== "custom") {
    out.x = null;
    out.y = null;
  }
  return out;
}

function getConfig() {
  if (!globalConfig) {
    const disk = readJson(CONFIG_FILE, {});
    globalConfig = sanitizeConfig(Object.assign({}, DEFAULT_CONFIG, disk));
  }
  return globalConfig;
}

function persistConfig(cfg) {
  globalConfig = sanitizeConfig(cfg);
  writeJsonAtomic(CONFIG_FILE, globalConfig);
  return globalConfig;
}

function notifyMainWindow(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send(channel, payload);
    } catch (err) {
      /* 忽略 */
    }
  }
}

/* ---------------- 桌面歌词窗口 ---------------- */

function lyricWindowSize(cfg) {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor || 1;
  const configuredHeight = Number(cfg.height) || 200;
  // 单行模式只占一行的高度，边界矩形明显收小；双句模式保持原来的设置高度。
  // 同时给字号留出下限，避免字号调大后单行窗口把歌词裁掉。
  const singleHeight = Math.max(
    Math.round(configuredHeight * 0.7),
    Math.round((Number(cfg.font_size) || 40) * 2.2)
  );
  const heightValue = cfg.show_pair ? configuredHeight : Math.min(configuredHeight, singleHeight);
  return {
    display,
    scale,
    width: Math.max(160, Math.round((Number(cfg.width) || 1100) / scale)),
    height: Math.max(40, Math.round(heightValue / scale)),
  };
}

function constrainLyricBounds(bounds) {
  const width = Math.max(160, Math.round(Number(bounds.width) || 0));
  const height = Math.max(40, Math.round(Number(bounds.height) || 0));
  const display = screen.getDisplayMatching({
    x: Math.round(Number(bounds.x) || 0),
    y: Math.round(Number(bounds.y) || 0),
    width,
    height,
  });
  const area = display.workArea || display.bounds;
  const maxX = area.x + Math.max(0, area.width - width);
  const maxY = area.y + Math.max(0, area.height - height);
  return {
    x: Math.round(Math.min(Math.max(Number(bounds.x) || 0, area.x), maxX)),
    y: Math.round(Math.min(Math.max(Number(bounds.y) || 0, area.y), maxY)),
    width,
    height,
  };
}

function computeLyricBounds() {
  const cfg = getConfig();
  const { display, scale, width, height } = lyricWindowSize(cfg);
  const area = display.workArea || display.bounds;
  const margin = Math.round((Number(cfg.margin) || 0) / scale);
  let x = cfg.x;
  let y = cfg.y;
  if (x === null || x === undefined) x = area.x + Math.round((area.width - width) / 2);
  if (y === null || y === undefined) {
    // 底部居中时再用工作区位置留出一点距离，避免歌词紧贴或被任务栏盖住。
    if (cfg.anchor === "bottom") y = area.y + area.height - height - margin - 12;
    else if (cfg.anchor === "center") y = area.y + Math.round((area.height - height) / 2);
    else y = area.y + margin;
  }
  return constrainLyricBounds({ x: Math.round(x), y: Math.round(y), width, height });
}

function applyLyricLayout() {
  if (!lyricWindow || lyricWindow.isDestroyed()) return;
  const bounds = computeLyricBounds();
  const current = lyricWindow.getBounds();
  if (
    lastAppliedBounds &&
    current.x === bounds.x &&
    current.y === bounds.y &&
    current.width === bounds.width &&
    current.height === bounds.height
  ) {
    return;
  }
  applyingBounds = true;
  lastAppliedBounds = bounds;
  lyricWindow.setBounds(bounds, false);
  setTimeout(() => {
    applyingBounds = false;
  }, 150);
}

function onLyricMoved() {
  if (applyingBounds || !lyricWindow || lyricWindow.isDestroyed()) return;
  clearTimeout(movedSaveTimer);
  movedSaveTimer = setTimeout(() => {
    if (!lyricWindow || lyricWindow.isDestroyed()) return;
    const b = lyricWindow.getBounds();
    if (
      lastAppliedBounds &&
      b.x === lastAppliedBounds.x &&
      b.y === lastAppliedBounds.y &&
      b.width === lastAppliedBounds.width &&
      b.height === lastAppliedBounds.height
    ) {
      return;
    }
    lastAppliedBounds = b;
    const cfg = getConfig();
    if (cfg.anchor === "custom" && cfg.x === b.x && cfg.y === b.y) return;
    cfg.anchor = "custom";
    cfg.x = b.x;
    cfg.y = b.y;
    persistConfig(cfg);
    sendLyricConfig();
    notifyMainWindow("config:changed", getConfig());
  }, 180);
}

function sendLyricConfig() {
  if (lyricWindow && !lyricWindow.isDestroyed()) {
    try {
      lyricWindow.webContents.send("lyric-config", getConfig());
    } catch (err) {
      /* 忽略 */
    }
  }
}

function updateLyricVisibility() {
  if (!lyricWindow || lyricWindow.isDestroyed()) return;
  const want = !lyricUserHidden && !!lastFrame && !!lastFrame.visible;
  if (want) {
    if (!lyricWindow.isVisible()) {
      applyLyricMousePassthrough(!!getConfig().locked);
      lyricWindow.showInactive();
    }
  } else if (lyricWindow.isVisible()) {
    lyricWindow.hide();
  }
}

function applyLyricMousePassthrough(locked) {
  if (!lyricWindow || lyricWindow.isDestroyed()) return;
  if (locked) lyricDrag = null;
  try {
    // 锁定后整个歌词窗口忽略鼠标命中，点击直接落到后面的窗口；
    // 解锁时恢复鼠标事件；窗口始终保持不可聚焦并跳过任务栏，
    // 不让桌面歌词单独占用任务栏按钮，拖动由手动拖动 IPC 完成。
    lyricWindow.setIgnoreMouseEvents(!!locked, { forward: false });
    lyricWindow.setSkipTaskbar(true);
    lyricWindow.setFocusable(false);
    lyricWindow.setMovable(!locked);
  } catch (err) {
    /* 忽略 */
  }
}

function setLocked(locked, persist = true) {
  const cfg = getConfig();
  cfg.locked = !!locked;
  if (persist) persistConfig(cfg);
  applyLyricMousePassthrough(cfg.locked);
  sendLyricConfig();
  rebuildTrayMenu();
  notifyMainWindow("config:changed", getConfig());
}

function toggleLyricHidden() {
  lyricUserHidden = !lyricUserHidden;
  updateLyricVisibility();
  rebuildTrayMenu();
  notifyMainWindow("lyric:visible-changed", { userHidden: lyricUserHidden });
}

function resizeLyricFont(delta) {
  const cfg = getConfig();
  const next = Math.max(16, Math.min(96, (Number(cfg.font_size) || 40) + delta));
  if (next === cfg.font_size) return;
  cfg.font_size = next;
  persistConfig(cfg);
  sendLyricConfig();
  notifyMainWindow("config:changed", getConfig());
}

function createLyricWindow() {
  const cfg = getConfig();
  const { width, height } = lyricWindowSize(cfg);
  lyricWindow = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, "lyric-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  try {
    lyricWindow.setAlwaysOnTop(true);
  } catch (err) {
    /* 忽略 */
  }
  applyLyricMousePassthrough(!!cfg.locked);
  lyricWindow.loadFile(path.join(__dirname, "renderer", "lyric-window.html"));
  lyricWindow.webContents.on("did-finish-load", () => {
    sendLyricConfig();
    if (lastFrame && lyricWindow && !lyricWindow.isDestroyed()) {
      lyricWindow.webContents.send("lyric-frame", lastFrame);
    }
  });
  lyricWindow.on("moved", onLyricMoved);
  lyricWindow.on("show", () => {
    // 有些 Windows/Electron 组合在重新显示后会丢掉穿透状态，这里再设一次
    applyLyricMousePassthrough(!!getConfig().locked);
  });
  lyricWindow.on("closed", () => {
    lyricWindow = null;
  });
  applyLyricLayout();
}

async function applyConfigToRuntime() {
  const cfg = getConfig();
  applyLyricLayout();
  applyLyricMousePassthrough(!!cfg.locked);
  sendLyricConfig();
  rebuildTrayMenu();
  hotkeyErrors = await registerHotkeys();
  return hotkeyErrors;
}

/* ---------------- 托盘与快捷键 ---------------- */

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function openSettingsFromTray() {
  showMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const notify = () => {
    try {
      mainWindow.webContents.send("ui:open-settings");
    } catch (err) {
      /* 忽略 */
    }
  };
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once("did-finish-load", () => setTimeout(notify, 300));
  } else {
    notify();
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const cfg = getConfig();
  const menu = Menu.buildFromTemplate([
    { label: "显示主窗口", click: showMainWindow },
    { label: "设置…", click: openSettingsFromTray },
    {
      label: lyricUserHidden ? "显示歌词" : "隐藏歌词",
      click: toggleLyricHidden,
    },
    { type: "separator" },
    {
      label: "锁定（鼠标穿透）",
      type: "checkbox",
      checked: !!cfg.locked,
      click: (item) => setLocked(!!item.checked),
    },
    { type: "separator" },
    { label: "退出", click: quitApplication },
  ]);
  tray.setContextMenu(menu);
}

function quitApplication() {
  quitting = true;
  app.quit();
}

function createTray() {
  try {
    tray = new Tray(ICON_PATH);
  } catch (err) {
    return;
  }
  tray.setToolTip(APP_NAME);
  tray.on("click", showMainWindow);
  tray.on("double-click", openSettingsFromTray);
  rebuildTrayMenu();
}

function normalizeAccelerator(text) {
  const parts = String(text || "")
    .split(/[+\-]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return "";
  const mods = [];
  let key = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control") mods.push("Control");
    else if (lower === "alt") mods.push("Alt");
    else if (lower === "shift") mods.push("Shift");
    else if (lower === "win" || lower === "super" || lower === "meta") mods.push("Super");
    else key = part;
  }
  if (!key) return "";
  const keyName = key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
  return Array.from(new Set(mods)).concat(keyName).join("+");
}

function stopHotkeyPoller() {
  if (hotkeyPoller) {
    try {
      hotkeyPoller.kill();
    } catch (err) {
      /* 忽略 */
    }
    hotkeyPoller = null;
  }
}

function runHotkeyAction(name) {
  if (name === "lock") setLocked(!getConfig().locked);
  else if (name === "hide") toggleLyricHidden();
  else if (name === "bigger") resizeLyricFont(2);
  else if (name === "smaller") resizeLyricFont(-2);
}

// 系统里被别的程序占用的快捷键（例如 Ctrl+Alt+L）用 Python 轮询按键状态兜底，
// 和旧桌面歌词端一样不依赖 Windows 注册，避免热键失效。
function startHotkeyPoller(specs) {
  stopHotkeyPoller();
  const candidates = [];
  if (PACKAGED) {
    candidates.push({
      exe: HOTKEY_EXE,
      args: [JSON.stringify(specs), String(process.pid)],
      cwd: USER_DATA,
    });
  } else {
    const addPython = (p) => {
      if (!p) return;
      if (/pythonw\.exe$/i.test(p)) addPython(p.replace(/pythonw\.exe$/i, "python.exe"));
      if (!candidates.some((item) => item.exe === p)) {
        candidates.push({
          exe: p,
          args: [path.join(__dirname, "scripts", "hotkey_poll.py"),
            JSON.stringify(specs), String(process.pid)],
          cwd: __dirname,
        });
      }
    };
    addPython(process.env.AZUSA_PYTHON);
    addPython(process.env.AZUSA_PYTHONW);
    addPython("python.exe");
    addPython("python");
  }
  return new Promise((resolve) => {
    let index = 0;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      resolve(ok);
    };
    const tryNext = () => {
      if (index >= candidates.length) {
        finish(false);
        return;
      }
      const candidate = candidates[index++];
      const exe = candidate.exe;
      if (path.isAbsolute(exe) && !fs.existsSync(exe)) {
        tryNext();
        return;
      }
      let proc;
      try {
        const env = Object.assign({}, process.env);
        if (PACKAGED) env.BILIMUSIC_DATA_DIR = USER_DATA;
        proc = spawn(exe, candidate.args, {
          cwd: candidate.cwd,
          env,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch (err) {
        tryNext();
        return;
      }
      let settled = false;
      let buffer = "";
      proc.stdout.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        let idx;
        while ((idx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (line) runHotkeyAction(line);
        }
      });
      proc.once("error", () => {
        if (settled) return;
        settled = true;
        try {
          proc.kill();
        } catch (err) {
          /* 忽略 */
        }
        tryNext();
      });
      proc.once("exit", () => {
        if (hotkeyPoller === proc) hotkeyPoller = null;
      });
      setTimeout(() => {
        if (settled) return;
        settled = true;
        if (proc.exitCode === null) {
          hotkeyPoller = proc;
          try {
            proc.unref();
          } catch (err) {
            /* 忽略 */
          }
          finish(true);
        } else {
          tryNext();
        }
      }, 350);
    };
    tryNext();
  });
}

async function registerHotkeys() {
  globalShortcut.unregisterAll();
  stopHotkeyPoller();
  const cfg = getConfig();
  const names = ["lock", "hide", "bigger", "smaller"];
  const fallback = {};
  for (const name of names) {
    const raw = cfg.hotkeys[name] || DEFAULT_HOTKEYS[name];
    const acc = normalizeAccelerator(raw);
    if (!acc) continue;
    let ok = false;
    try {
      ok = globalShortcut.register(acc, () => runHotkeyAction(name));
    } catch (err) {
      ok = false;
    }
    if (!ok) fallback[name] = raw;
  }
  const errors = [];
  if (Object.keys(fallback).length) {
    const started = await startHotkeyPoller(fallback);
    if (!started) {
      for (const [name, raw] of Object.entries(fallback)) {
        errors.push({ name, accelerator: normalizeAccelerator(raw), text: raw });
      }
    }
  }
  return errors;
}

/* ---------------- B 站接口 ---------------- */

function htmlToText(input) {
  return String(input || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

function httpsUrl(url) {
  const s = String(url || "");
  if (s.startsWith("//")) return "https:" + s;
  return s.replace(/^http:\/\//, "https://");
}

async function biliJson(url, referer = "https://www.bilibili.com/") {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    let json;
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": UA,
          Referer: referer,
          Accept: "application/json, text/plain, */*",
        },
      });
      const text = await res.text();
      try {
        json = JSON.parse(text);
      } catch (err) {
        throw new Error("B 站接口返回了非 JSON 内容（HTTP " + res.status + "）");
      }
      if (
        res.status === 412 ||
        res.status === 429 ||
        (json && (json.code === -412 || json.code === -509 || json.code === -799))
      ) {
        throw new Error("B 站接口被限流（412），稍后再试");
      }
    } catch (err) {
      lastError = err;
      if (attempt < 3) await sleep(800 + attempt * 1000);
      continue;
    }
    return json;
  }
  throw lastError || new Error("B 站接口请求失败");
}

const viewCache = new Map(); // bvid -> { ts, data }
const biliTagCache = new Map(); // bvid -> { ts, data, ok }

async function fetchBiliDetailTags(id) {
  try {
    const res = await fetch(
      "https://api.bilibili.com/x/web-interface/view/detail?bvid=" + encodeURIComponent(id),
      {
        headers: {
          "User-Agent": UA,
          Referer: "https://www.bilibili.com/",
          Accept: "application/json, text/plain, */*",
        },
        signal: AbortSignal.timeout(2500),
      }
    );
    const json = await res.json();
    if (json && json.code === 0) {
      const raw = (json.data && (json.data.Tags || json.data.tags)) || [];
      const tags = Array.isArray(raw)
        ? raw.map((t) => String((t && (t.tag_name || t.name)) || "").trim()).filter(Boolean)
        : [];
      biliTagCache.set(id, { ts: Date.now(), data: tags, ok: true });
      return tags;
    }
  } catch (err) {
    /* 标签接口不可用时仍然返回视频信息。 */
  }
  biliTagCache.set(id, { ts: Date.now(), data: [], ok: false });
  return [];
}

async function fetchBiliTags(bvid) {
  const id = String(bvid || "").trim();
  if (!/^BV[0-9A-Za-z]+$/.test(id)) return [];
  const hit = biliTagCache.get(id);
  if (hit) {
    const ttl = hit.ok ? 30 * 60 * 1000 : 5 * 60 * 1000;
    if (Date.now() - hit.ts < ttl) return hit.data;
  }
  try {
    const res = await fetch(
      "https://api.bilibili.com/x/tag/archive/tags?bvid=" + encodeURIComponent(id),
      {
        headers: {
          "User-Agent": UA,
          Referer: "https://www.bilibili.com/",
          Accept: "application/json, text/plain, */*",
        },
        signal: AbortSignal.timeout(1500),
      }
    );
    const json = await res.json();
    if (json && json.code === 0) {
      const tags = Array.isArray(json.data)
        ? json.data
            .map((t) => String((t && (t.tag_name || t.name)) || "").trim())
            .filter(Boolean)
        : [];
      biliTagCache.set(id, { ts: Date.now(), data: tags, ok: true });
      return tags;
    }
    return await fetchBiliDetailTags(id);
  } catch (err) {
    return await fetchBiliDetailTags(id);
  }
}

async function apiResolve(bvid) {
  const id = String(bvid || "").trim();
  if (!/^BV[0-9A-Za-z]+$/.test(id)) throw new Error("BV 号格式不对");
  const hit = viewCache.get(id);
  if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.data;
  const url =
    "https://api.bilibili.com/x/web-interface/view?bvid=" + encodeURIComponent(id);
  const tagsPromise = fetchBiliTags(id);
  const j = await biliJson(url);
  if (!j || j.code !== 0 || !j.data) {
    throw new Error((j && (j.message || j.msg)) || "读取视频信息失败");
  }
  const tags = await tagsPromise;
  const d = j.data;
  const data = {
    bvid: id,
    aid: d.aid || 0,
    title: String(d.title || ""),
    desc: String(d.desc || ""),
    owner: String((d.owner && d.owner.name) || ""),
    ownerMid: String((d.owner && d.owner.mid) || ""),
    cover: httpsUrl(d.pic),
    duration: Number(d.duration) || 0,
    tags: tags,
    pages: (d.pages || []).map((p) => ({
      cid: String(p.cid || ""),
      part: String(p.part || ""),
      duration: Number(p.duration) || 0,
    })),
  };
  viewCache.set(id, { ts: Date.now(), data });
  return data;
}

/* ---------------- 搜索歌单（BVid / 收藏夹 ID / 合集链接，沿用旧扩展方案） ---------------- */

function parsePlaylistSource(raw) {
  const text = String(raw || "").trim();
  if (!text) return { type: "invalid" };
  if (/^BV[0-9A-Za-z]+$/i.test(text)) return { type: "bvid", bvid: text };
  if (/^\d+$/.test(text)) return { type: "fav", mid: text };
  try {
    const u = new URL(text);
    if (!/(^|\.)bilibili\.com$/i.test(u.hostname)) return { type: "invalid" };
    const video = /\/video\/(BV[0-9A-Za-z]+)/i.exec(u.pathname);
    if (video) return { type: "bvid", bvid: video[1] };
    const lists = /^\/(\d+)\/lists\/(\d+)\/?$/i.exec(u.pathname);
    if (lists) {
      const type =
        String(u.searchParams.get("type") || "").toLowerCase() === "series"
          ? "series"
          : "collection";
      return { type, mid: lists[1], sid: lists[2] };
    }
    const ch = /^\/(\d+)\/channel\/(collectiondetail|seriesdetail)\/?$/i.exec(u.pathname);
    if (ch) {
      const sid = u.searchParams.get("sid") || "";
      if (/^\d+$/.test(sid)) {
        return {
          type: ch[2].toLowerCase() === "seriesdetail" ? "series" : "collection",
          mid: ch[1],
          sid,
        };
      }
    }
    if (/favlist/i.test(u.pathname)) {
      const fid = u.searchParams.get("fid") || u.searchParams.get("media_id") || "";
      if (/^\d+$/.test(fid)) return { type: "fav", mid: fid };
    }
    const sid = u.searchParams.get("sid") || "";
    const mid = u.searchParams.get("mid") || "";
    if (/^\d+$/.test(sid) && /^\d+$/.test(mid)) {
      const type = /series/i.test(u.pathname + " " + u.search) ? "series" : "collection";
      return { type, mid, sid };
    }
  } catch (err) {
    /* 不是合法链接，按无效输入处理 */
  }
  return { type: "invalid" };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const count = Math.max(1, Math.min(limit, items.length));
  async function run() {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: count }, run));
  return results;
}

function favApiUrl(mediaId, page) {
  return (
    "https://api.bilibili.com/x/v3/fav/resource/list?media_id=" +
    encodeURIComponent(mediaId) +
    "&pn=" +
    page +
    "&ps=20&keyword=&order=mtime&type=0&tid=0&platform=web&jsonp=jsonp"
  );
}

async function fetchFavVideoIds(mid, progress) {
  const referer = "https://space.bilibili.com/";
  const first = await biliJson(favApiUrl(mid, 1), referer);
  if (!first || first.code !== 0) {
    if (first && first.code === -403) {
      throw new Error("读取收藏夹失败：访问权限不足（可能是私密收藏夹）");
    }
    throw new Error("读取收藏夹失败：" + ((first && (first.message || first.msg)) || "未知错误"));
  }
  const data = first.data || {};
  const count = Number((data.info && data.info.media_count) || 0);
  const pageSize = 20;
  const totalPages = Math.max(1, Math.ceil(count / pageSize));
  progress({ phase: "list", done: 1, total: totalPages, failed: 0 });
  const pages = [];
  for (let p = 2; p <= totalPages; p++) pages.push(p);
  let done = 1;
  const rest = await mapLimit(pages, 4, async (p) => {
    try {
      const j = await biliJson(favApiUrl(mid, p), referer);
      if (j && j.code === 0) return j.data || {};
    } catch (err) {
      /* 单页失败时继续，最后按实际读到的数量处理 */
    } finally {
      done++;
      progress({ phase: "list", done, total: totalPages, failed: 0 });
    }
    return null;
  });
  const datas = [data].concat(rest.filter(Boolean));
  const out = [];
  const seen = new Set();
  for (const d of datas) {
    for (const m of (d && d.medias) || []) {
      const bvid = String(m.bvid || "");
      if (bvid && !seen.has(bvid)) {
        seen.add(bvid);
        out.push(bvid);
      }
    }
  }
  return out;
}

async function fetchSeriesVideoIds(mid, sid) {
  const url =
    "https://api.bilibili.com/x/series/archives?mid=" +
    encodeURIComponent(mid) +
    "&series_id=" +
    encodeURIComponent(sid) +
    "&only_normal=true&sort=desc&pn=0&ps=30";
  const j = await biliJson(url, "https://space.bilibili.com/");
  if (!j || j.code !== 0) {
    throw new Error("读取 Series 失败：" + ((j && (j.message || j.msg)) || "未知错误"));
  }
  const rows = (j.data && j.data.archives) || [];
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const bvid = String(r.bvid || "");
    if (bvid && !seen.has(bvid)) {
      seen.add(bvid);
      out.push(bvid);
    }
  }
  return out;
}

async function fetchSeasonVideoIds(mid, sid) {
  const urlFor = (page) =>
    "https://api.bilibili.com/x/polymer/web-space/seasons_archives_list?mid=" +
    encodeURIComponent(mid) +
    "&season_id=" +
    encodeURIComponent(sid) +
    "&sort_reverse=false&page_num=" +
    page +
    "&page_size=30";
  const first = await biliJson(urlFor(1), "https://space.bilibili.com/");
  if (!first || first.code !== 0) {
    throw new Error("读取合集失败：" + ((first && (first.message || first.msg)) || "未知错误"));
  }
  const data = first.data || {};
  const total = Number((data.meta && data.meta.total) || 0);
  const pageSize = Number((data.page && data.page.page_size) || 30) || 30;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pages = [];
  for (let p = 2; p <= totalPages; p++) pages.push(p);
  const rest = await mapLimit(pages, 4, async (p) => {
    try {
      const j = await biliJson(urlFor(p), "https://space.bilibili.com/");
      if (j && j.code === 0) return j.data || {};
    } catch (err) {
      /* 忽略单页失败 */
    }
    return null;
  });
  const datas = [data].concat(rest.filter(Boolean));
  const out = [];
  const seen = new Set();
  for (const d of datas) {
    for (const r of (d && d.archives) || []) {
      const bvid = String(r.bvid || "");
      if (bvid && !seen.has(bvid)) {
        seen.add(bvid);
        out.push(bvid);
      }
    }
  }
  return out;
}

// 与旧扩展 DataProcess 的建歌规则一致：单P只在分P名与标题不同时拼「 - 分P名」，
// 多P一律「视频标题 - 分P名」，歌手是 UP 主。
function songsFromVideo(video) {
  const pages = Array.isArray(video.pages) ? video.pages : [];
  const base = {
    bvid: video.bvid,
    singer: video.owner || "",
    singerId: video.ownerMid || "",
    cover: video.cover || "",
  };
  if (!pages.length) return [];
  if (pages.length === 1) {
    const p = pages[0];
    const suffix = p.part && p.part !== video.title ? " - " + p.part : "";
    return [Object.assign({ cid: String(p.cid), name: video.title + suffix }, base)];
  }
  return pages.map((p, i) =>
    Object.assign(
      {
        cid: String(p.cid),
        name: video.title + " - " + (p.part || "P" + (i + 1)),
      },
      base
    )
  );
}

async function searchPlaylistFromInput(rawInput, requestId, sender) {
  const src = parsePlaylistSource(rawInput);
  if (src.type === "invalid") {
    throw new Error(
      "无法识别的搜索输入：支持 BV 号、收藏夹 ID、合集 / Series / Season 链接"
    );
  }
  let lastSent = 0;
  const progress = (payload) => {
    const now = Date.now();
    const isFinal = payload.done === payload.total;
    if (!isFinal && now - lastSent < 120) return;
    lastSent = now;
    try {
      if (sender && !sender.isDestroyed()) {
        sender.send("bili:playlist-progress", Object.assign({ requestId }, payload));
      }
    } catch (err) {
      /* 忽略 */
    }
  };

  if (src.type === "bvid") {
    const video = await apiResolve(src.bvid);
    const songs = songsFromVideo(video);
    if (!songs.length) throw new Error("这个视频没有可用的分P");
    return {
      ok: true,
      title: "搜索歌单 - " + src.bvid,
      source: src,
      songs,
      failed: [],
      totalVideos: 1,
    };
  }

  progress({ phase: "list", done: 0, total: 0, failed: 0 });
  let bvids = [];
  let title = "";
  if (src.type === "fav") {
    title = "搜索歌单 - " + src.mid;
    bvids = await fetchFavVideoIds(src.mid, progress);
  } else if (src.type === "series") {
    title = "搜索合集 - 用户" + src.mid + " / " + src.sid;
    bvids = await fetchSeriesVideoIds(src.mid, src.sid);
  } else if (src.type === "collection") {
    title = "搜索合集 - 用户" + src.mid + " / " + src.sid;
    bvids = await fetchSeasonVideoIds(src.mid, src.sid);
  }
  bvids = Array.from(new Set(bvids.filter(Boolean)));
  if (!bvids.length) throw new Error("这个来源里没有可用的视频");

  const results = new Array(bvids.length);
  const failed = [];
  let done = 0;
  progress({ phase: "resolve", done: 0, total: bvids.length, failed: 0 });
  await mapLimit(bvids, 4, async (bvid, idx) => {
    try {
      const video = await apiResolve(bvid);
      results[idx] = songsFromVideo(video);
    } catch (err) {
      failed.push(bvid);
      results[idx] = [];
    }
    done++;
    progress({ phase: "resolve", done, total: bvids.length, failed: failed.length });
  });
  const songs = [];
  for (const part of results) {
    if (part && part.length) {
      for (const song of part) songs.push(song);
    }
  }
  if (!songs.length) throw new Error("没有读取到可用的歌曲");
  return {
    ok: true,
    title,
    source: src,
    songs,
    failed,
    totalVideos: bvids.length,
  };
}

const audioCache = new Map(); // "cid|bvid" -> { urls, ts }

async function resolveAudioUrls(cid, bvid) {
  const key = cid + "|" + bvid;
  const hit = audioCache.get(key);
  if (hit && Date.now() - hit.ts < 5 * 60 * 1000) return hit.urls;

  const url =
    "https://api.bilibili.com/x/player/playurl?cid=" +
    encodeURIComponent(cid) +
    "&bvid=" +
    encodeURIComponent(bvid) +
    "&qn=64&fnval=16";
  const j = await biliJson(url);
  if (!j || j.code !== 0 || !j.data) {
    throw new Error((j && (j.message || j.msg)) || "获取音频地址失败");
  }
  const audios = (j.data.dash && j.data.dash.audio) || [];
  const urls = [];
  if (audios.length) {
    audios.sort((a, b) => (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0));
    const pick =
      audios.find((a) => String(a.codecs || "").includes("mp4a")) || audios[0];
    for (const u of [
      pick.baseUrl,
      pick.base_url,
      ...(pick.backupUrl || []),
      ...(pick.backup_url || []),
    ]) {
      if (u && !urls.includes(u)) urls.push(u);
    }
  }
  const durl = (j.data.durl || [])[0];
  if (!urls.length && durl) {
    for (const u of [durl.url, ...(durl.backup_url || [])]) {
      if (u && !urls.includes(u)) urls.push(u);
    }
  }
  if (!urls.length) throw new Error("这个视频没有可用的音频流");
  audioCache.set(key, { urls, ts: Date.now() });
  return urls;
}

const STREAM_HEADERS = {
  "User-Agent": UA,
  Referer: "https://www.bilibili.com/",
};

async function openUpstream(streamUrl, range) {
  const headers = { ...STREAM_HEADERS };
  if (range) headers.Range = range;
  const ac = new AbortController();
  let res;
  try {
    res = await fetch(streamUrl, { headers, signal: ac.signal });
  } catch (err) {
    ac.abort();
    throw err;
  }
  if (res.status === 403 || res.status === 404 || res.status === 410) {
    try {
      await res.body?.cancel();
    } catch {}
    ac.abort();
    return null;
  }
  if (!res.ok && res.status !== 206) {
    try {
      await res.body?.cancel();
    } catch {}
    ac.abort();
    return null;
  }
  return { res, ac };
}

function localAudioMimeType(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  const table = {
    ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac",
    ".flac": "audio/flac", ".wav": "audio/wav", ".ogg": "audio/ogg",
    ".opus": "audio/ogg", ".webm": "audio/webm", ".wma": "audio/x-ms-wma",
    ".ape": "audio/ape", ".aif": "audio/aiff", ".aiff": "audio/aiff",
  };
  return table[ext] || "application/octet-stream";
}

function startAudioServer() {
  return new Promise((resolve, reject) => {
    audioServer = http.createServer(async (req, res) => {
try {
const u = new URL(req.url, "http://127.0.0.1");
if (u.pathname === "/local-audio") {
  const localCid = u.searchParams.get("cid") || "";
  const filePath = localAudioRegistry.get(localCid);
  if (!filePath) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
    return;
  }
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("local file not found");
    return;
  }
  if (!stat.isFile() || stat.size <= 0) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("local file not found");
    return;
  }
  const range = req.headers.range || "";
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (!m || (!m[1] && !m[2])) {
      res.writeHead(416, { "Content-Range": "bytes */" + stat.size });
      res.end();
      return;
    }
    if (!m[1]) {
      const suffix = parseInt(m[2], 10);
      start = Math.max(0, stat.size - suffix);
    } else {
      start = parseInt(m[1], 10);
      end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
      res.writeHead(416, { "Content-Range": "bytes */" + stat.size });
      res.end();
      return;
    }
    status = 206;
  }
  const headers = {
    "Content-Type": localAudioMimeType(filePath),
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
    "Cache-Control": "no-store",
  };
  if (status === 206) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + stat.size;
  res.writeHead(status, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on("error", () => {
    try { res.destroy(); } catch {}
  });
  res.on("close", () => {
    try { stream.destroy(); } catch {}
  });
  stream.pipe(res);
  return;
}
if (u.pathname !== "/audio") {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("not found");
          return;
        }
        const cid = u.searchParams.get("cid") || "";
        const bvid = u.searchParams.get("bvid") || "";
        if (!/^\d+$/.test(cid) || !/^BV[0-9A-Za-z]+$/.test(bvid)) {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("bad params");
          return;
        }

        const range = req.headers.range || "";
        let upstream = null;
        for (let attempt = 0; attempt < 2 && !upstream; attempt++) {
          let urls;
          try {
            urls = await resolveAudioUrls(cid, bvid);
          } catch (err) {
            res.writeHead(502, {
              "Content-Type": "text/plain; charset=utf-8",
            });
            res.end("获取音频地址失败：" + String(err.message || err));
            return;
          }
          for (const streamUrl of urls) {
            try {
              upstream = await openUpstream(streamUrl, range);
            } catch (err) {
              upstream = null;
            }
            if (upstream) break;
          }
          if (!upstream) {
            audioCache.delete(cid + "|" + bvid);
            await sleep(300);
          }
        }
        if (!upstream) {
          res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("音频地址已失效");
          return;
        }

        const { res: up, ac } = upstream;
        const closed = () => {
          try {
            ac.abort();
          } catch {}
        };
        req.once("close", closed);

        const headers = {
          "Content-Type": up.headers.get("content-type") || "audio/mp4",
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
        };
        const len = up.headers.get("content-length");
        const cr = up.headers.get("content-range");
        if (len) headers["Content-Length"] = len;
        if (cr) headers["Content-Range"] = cr;
        res.writeHead(up.status, headers);
        if (req.method === "HEAD") {
          try {
            await up.body?.cancel();
          } catch {}
          ac.abort();
          res.end();
          return;
        }
        if (!up.body) {
          ac.abort();
          res.end();
          return;
        }
        const stream = Readable.fromWeb(up.body);
        stream.on("error", () => {
          ac.abort();
          try {
            res.destroy();
          } catch {}
        });
        res.on("close", () => {
          ac.abort();
          try {
            stream.destroy();
          } catch {}
        });
        stream.pipe(res);
      } catch (err) {
        try {
          if (!res.headersSent) {
            res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
          }
          res.end(String((err && err.message) || err));
        } catch {}
      }
    });
    audioServer.once("error", reject);
    audioServer.listen(0, "127.0.0.1", () => {
      audioPort = audioServer.address().port;
      resolve(audioPort);
    });
  });
}

/* ---------------- Python 歌词后端 ---------------- */

function probePort(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch {}
      resolve(ok);
    };
    sock.setTimeout(800, () => finish(false));
    sock.once("connect", () => finish(true));
    sock.once("error", () => finish(false));
  });
}

async function ensureBackend() {
  if (await probePort(WS_PORT)) return { running: true, started: false };
  if (process.env.AZUSA_NO_AUTOSTART === "1") {
    return { running: false, started: false, skipped: true };
  }
  if (backendStarting) {
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      if (await probePort(WS_PORT)) return { running: true, started: false };
    }
    return { running: false, started: false };
  }
  backendStarting = true;
  try {
    const candidates = [];
    if (PACKAGED) {
      candidates.push({
        exe: BACKEND_EXE,
        args: ["--service", "--parent-pid", String(process.pid)],
        cwd: USER_DATA,
      });
    } else {
      const pythons = [
        process.env.AZUSA_PYTHONW,
        process.env.AZUSA_PYTHON,
        "pythonw.exe",
        "python.exe",
        "pythonw",
        "python",
      ].filter(Boolean);
      for (const exe of pythons) {
        candidates.push({
          exe,
          args: [path.join(ROOT, "main.py"), "--service", "--parent-pid", String(process.pid)],
          cwd: ROOT,
        });
      }
    }
    for (const candidate of candidates) {
      const exe = candidate.exe;
      if (path.isAbsolute(exe) && !fs.existsSync(exe)) continue;
      let failed = false;
      let child;
      try {
        // 只跑歌词服务；桌面歌词窗口、托盘和热键由本播放器负责
        const env = Object.assign({}, process.env);
        if (PACKAGED) {
          env.BILIMUSIC_DATA_DIR = USER_DATA;
          for (const [name, file] of [
            ["AZUSA_YTDLP", "yt-dlp.exe"],
            ["AZUSA_FFMPEG", "ffmpeg.exe"],
            ["AZUSA_FFPROBE", "ffprobe.exe"],
          ]) {
            const tool = path.join(BACKEND_DIR, file);
            if (fs.existsSync(tool)) env[name] = tool;
          }
        }
        child = spawn(exe, candidate.args, {
          cwd: candidate.cwd,
          env,
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
      } catch (err) {
        continue;
      }
      child.once("error", () => {
        failed = true;
      });
      await sleep(200);
      if (failed) continue;
      child.unref();
      for (let i = 0; i < 48; i++) {
        await sleep(250);
        if (await probePort(WS_PORT)) return { running: true, started: true };
      }
      return { running: false, started: true };
    }
    return { running: false, started: false };
  } finally {
    backendStarting = false;
  }
}

/* ---------------- 版本更新 ---------------- */

function versionNumberParts(value) {
  return String(value || "").trim().replace(/^v/i, "").split(/[^0-9]+/)
    .filter((part) => part !== "")
    .map((part) => parseInt(part, 10) || 0);
}

function isNewerVersion(latest, current) {
  const a = versionNumberParts(latest);
  const b = versionNumberParts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

async function checkForUpdate() {
  const currentVersion = app.getVersion();
  const url = UPDATE_FEED_URL;
  if (!/^https?:\/\/\S+$/i.test(url)) {
    return { ok: false, status: "unconfigured", currentVersion, message: "当前版本还没有内置更新源地址。" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: { "User-Agent": "DafeiyuPlayer/" + currentVersion },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: "error", currentVersion, message: "更新源返回 HTTP " + res.status };
    }
    const data = await res.json();
    const latestVersion = String(data.version || data.tag_name || "").trim().replace(/^v/i, "");
    if (!latestVersion) {
      return { ok: false, status: "error", currentVersion, message: "更新源缺少 version 字段。" };
    }
    if (!isNewerVersion(latestVersion, currentVersion)) {
      return { ok: true, status: "latest", currentVersion, latestVersion };
    }
    const rawDownload = String(data.url || data.html_url || "").trim();
    const downloadUrl = /^https?:\/\/\S+$/i.test(rawDownload) ? rawDownload : "";
    return {
      ok: true,
      status: "available",
      currentVersion,
      latestVersion,
      url: downloadUrl,
      notes: String(data.notes || data.body || "").trim().slice(0, 1000),
    };
  } catch (err) {
    return {
      ok: false,
      status: "error",
      currentVersion,
      message: "检查更新失败：" + String((err && err.message) || err).slice(0, 160),
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 主窗口 ---------------- */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1080,
    minHeight: 660,
    backgroundColor: "#0b0d12",
    title: APP_NAME,
    icon: ICON_PATH,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#0b0d12",
      symbolColor: "#8f9bb0",
      height: 38,
    },
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  if (backgroundTickTimer) clearInterval(backgroundTickTimer);
  backgroundTickTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      if (mainWindow.isFocused() && mainWindow.isVisible() && !mainWindow.isMinimized()) return;
      mainWindow.webContents.send("app:background-tick");
    } catch (err) {
      /* 忽略 */
    }
  }, 40);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://")) event.preventDefault();
  });
  mainWindow.on("close", (event) => {
    if (quitting) return;
    if (getConfig().close_to_exit === false) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    app.quit();
  });
}

/* ---------------- IPC ---------------- */

function registerIpc() {
  ipcMain.handle("library:load", () => {
    const current = readJson(LIBRARY_FILE, null);
    if (current && Array.isArray(current.favorites)) return current;
    // 首次启动（或歌单文件损坏）时给新用户一个带曲目的默认歌单。
    return readJson(DEFAULT_LIBRARY_FILE, { version: 1, favorites: [] });
  });
  ipcMain.handle("library:save", (_event, library) => {
    if (!library || !Array.isArray(library.favorites)) {
      throw new Error("歌单数据格式不对");
    }
    writeJsonAtomic(LIBRARY_FILE, library);
    return true;
  });
  ipcMain.handle("settings:load", () => readJson(SETTINGS_FILE, null));
  ipcMain.handle("settings:save", (_event, settings) => {
    writeJsonAtomic(SETTINGS_FILE, settings || {});
    return true;
  });

  ipcMain.handle("bili:search-playlist", async (event, payload) => {
    const input = payload && payload.input;
    const requestId = (payload && payload.requestId) || "";
    try {
      return await searchPlaylistFromInput(input, requestId, event.sender);
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
  ipcMain.handle("bili:refresh-playlist", async (event, payload) => {
    const data = payload || {};
    const requestId = data.requestId || "";
    let lastSent = 0;
    const progress = (message) => {
      const now = Date.now();
      const isFinal = message.done === message.total;
      if (!isFinal && now - lastSent < 120) return;
      lastSent = now;
      try {
        if (!event.sender.isDestroyed()) {
          event.sender.send(
            "bili:playlist-progress",
            Object.assign({ requestId }, message)
          );
        }
      } catch (err) {
        /* 窗口已关闭时忽略进度 */
      }
    };
    try {
      return await refreshPlaylistFromSource(data.source, data.songs, {
        fetchFavIds: fetchFavVideoIds,
        fetchSeriesIds: fetchSeriesVideoIds,
        fetchSeasonIds: fetchSeasonVideoIds,
        resolveSongs: async (bvid) => songsFromVideo(await apiResolve(bvid)),
        progress,
        limit: 4,
      });
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
  ipcMain.handle("bili:resolve", async (_event, bvid) => apiResolve(bvid));

  ipcMain.handle("lyrics:export-files", async (_event, payload) => {
    try {
      const files = Array.isArray(payload && payload.files) ? payload.files : [];
      if (!files.length) return { ok: false, error: "没有可下载的歌词文件" };
      const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: "选择歌词保存文件夹",
        buttonLabel: "保存到这里",
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
      const dir = result.filePaths[0];
      const written = writeLyricFiles(dir, files);
      if (!written.saved) {
        return {
          ok: false,
          error: written.errors.length ? written.errors.join("；") : "没有可保存的歌词",
        };
      }
      return { ok: true, ...written };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  ipcMain.handle("lyrics:save-selections", async (_event, payload) => {
    try {
      const data = payload && payload.data && typeof payload.data === "object" ? payload.data : null;
      if (!data) return { ok: false, error: "没有可导出的歌词选择记录" };
      const rawName = String(payload.defaultName || "").trim();
      const defaultName = /^[^\\/:*?"<>|]+\.json$/i.test(rawName)
        ? rawName
        : "大肥鱼歌词选择记录.json";
      const result = await dialog.showSaveDialog(mainWindow || undefined, {
        title: "导出歌词选择记录",
        defaultPath: defaultName,
        filters: [{ name: "JSON 文件", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(result.filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
      return {
        ok: true,
        path: result.filePath,
        count: Array.isArray(data.records) ? data.records.length : 0,
      };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  ipcMain.handle("lyrics:pick-selections", async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: "导入歌词选择记录",
        properties: ["openFile"],
        filters: [
          { name: "JSON 文件", extensions: ["json"] },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
      const filePath = result.filePaths[0];
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return { ok: false, error: "请选择一个 JSON 文件" };
      if (stat.size > 5 * 1024 * 1024) {
        return { ok: false, error: "选择记录文件太大，请选择 5 MB 以内的 JSON 文件" };
      }
      return {
        ok: true,
        fileName: path.basename(filePath),
        text: decodeLyricBuffer(fs.readFileSync(filePath)),
      };
    } catch (err) {
      return { ok: false, error: "读取选择记录文件失败：" + String((err && err.message) || err) };
    }
  });

  ipcMain.handle("lyrics:pick-local-file", async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: "选择本地歌词文件",
        properties: ["openFile"],
        filters: [
          { name: "歌词文件", extensions: ["lrc", "txt"] },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
      const filePath = result.filePaths[0];
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return { ok: false, error: "请选择一个歌词文件" };
      if (stat.size > 1024 * 1024) {
        return { ok: false, error: "歌词文件太大，请选择 1 MB 以内的 LRC 文件" };
      }
      const text = decodeLyricBuffer(fs.readFileSync(filePath));
      if (!text.trim()) return { ok: false, error: "歌词文件是空的" };
      return { ok: true, fileName: path.basename(filePath), text };
    } catch (err) {
      return { ok: false, error: "读取歌词文件失败：" + String((err && err.message) || err) };
    }
  });

  ipcMain.handle("playlists:export", async (_event, payload) => {
    try {
      const data = payload && typeof payload === "object" ? payload : {};
      const rawName = String(data.defaultName || "").trim();
      const defaultName = (/^[^\\/:*?"<>|]+\.json$/i.test(rawName)
        ? rawName
        : "大肥鱼歌单.json");
      const result = await dialog.showSaveDialog(mainWindow || undefined, {
        title: "导出歌单",
        defaultPath: defaultName,
        filters: [{ name: "JSON 歌单文件", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(result.filePath, JSON.stringify(data.json != null ? data.json : {}, null, 1), "utf8");
      return { ok: true, path: result.filePath };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

ipcMain.handle("playlists:import", async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: "导入歌单",
      properties: ["openFile"],
      filters: [
        { name: "歌单文件（JSON / M3U / M3U8）", extensions: ["json", "m3u", "m3u8"] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const filePath = result.filePaths[0];
    const text = decodeLyricBuffer(fs.readFileSync(filePath));
    const trimmed = text.replace(/^\uFEFF/, "").trimStart();
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".m3u" || ext === ".m3u8" || /^#EXTM(3U|3U8)/i.test(trimmed) || /^#EXTINF/i.test(trimmed)) {
      const playlist = parseM3uLocalPlaylist(filePath, text);
      if (!playlist.songs.length) {
        return {
          ok: false,
          error: "歌单里没有找到本机可播放的音频文件；本地歌单只支持 MP3、FLAC、WAV、M4A、AAC、OGG、OPUS 等音频文件",
        };
      }
      return {
        ok: true,
        path: filePath,
        data: { version: 1, favorites: [playlist] },
        localPlaylist: true,
      };
    }
    let data;
    try {
      data = JSON.parse(trimmed);
    } catch (err) {
      return { ok: false, error: "不是有效的 JSON 或 M3U/M3U8 歌单文件" };
    }
    resolveRelativeLocalSongs(data, path.dirname(filePath));
    return { ok: true, path: filePath, data };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
ipcMain.handle("playlists:import-folder", async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: "选择本地歌单文件夹",
      buttonLabel: "导入这个文件夹",
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const dir = result.filePaths[0];
    const scanned = scanLocalAudioFolder(dir, { maxFiles: 5000 });
    if (!scanned.songs.length) {
      return {
        ok: false,
        error: "这个文件夹里没有找到支持的音频文件（支持 MP3、FLAC、WAV、M4A、AAC、OGG、OPUS 等）",
      };
    }
    return {
      ok: true,
      path: dir,
      data: {
        version: 1,
        favorites: [{ title: path.basename(dir) || "本地歌单", source: null, songs: scanned.songs }],
      },
      localPlaylist: true,
      count: scanned.songs.length,
      truncated: scanned.truncated,
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle("audio:url", (_event, cid, bvid) => {
    return (
      "http://127.0.0.1:" +
      audioPort +
      "/audio?cid=" +
      encodeURIComponent(String(cid || "")) +
      "&bvid=" +
      encodeURIComponent(String(bvid || ""))
  );
});

ipcMain.handle("audio:local-url", (_event, payload) => {
  const cid = String((payload && payload.cid) || "").trim();
  const filePath = String((payload && payload.path) || "").trim();
  if (!cid || !filePath) throw new Error("本地音频参数不完整");
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    throw new Error("找不到本地音频文件：" + filePath);
  }
  if (!stat.isFile()) throw new Error("本地音频路径不是文件");
  localAudioRegistry.set(cid, path.resolve(filePath));
  return (
    "http://127.0.0.1:" +
    audioPort +
    "/local-audio?cid=" +
    encodeURIComponent(cid)
  );
});

ipcMain.handle("backend:status", async () => ({
    running: await probePort(WS_PORT),
    wsPort: WS_PORT,
  }));
  ipcMain.handle("backend:ensure", () => ensureBackend());

  ipcMain.handle("app:info", () => ({
    name: APP_NAME,
    version: app.getVersion(),
    wsPort: WS_PORT,
    projectRoot: ROOT,
    dataDir: DATA_DIR,
    configPath: CONFIG_FILE,
  }));

  ipcMain.handle("app:check-update", async () => checkForUpdate());

  ipcMain.handle("shell:open", (_event, url) => {
    if (/^https?:\/\//i.test(String(url || ""))) shell.openExternal(url);
  });
  ipcMain.handle("clipboard:write-text", (_event, text) => {
    clipboard.writeText(String(text || ""));
    return true;
  });

  ipcMain.handle("config:get", () => getConfig());
  ipcMain.handle("config:defaults", () => sanitizeConfig({}));

  ipcMain.handle("lyric:visibility", () => ({ userHidden: lyricUserHidden }));
  ipcMain.handle("lyric:toggle-visible", () => {
    toggleLyricHidden();
    return { userHidden: lyricUserHidden };
  });
  ipcMain.handle("lyric:set-locked", (_event, locked) => {
    setLocked(!!locked);
    return getConfig().locked;
  });

  ipcMain.handle("config:save", async (_event, raw) => {
    const prev = getConfig();
    const incoming = Object.assign({}, raw && typeof raw === "object" ? raw : {});
    if (incoming.anchor !== "custom") {
      incoming.x = null;
      incoming.y = null;
    }
    const merged = Object.assign({}, prev, incoming);
    merged.hotkeys = Object.assign({}, prev.hotkeys, incoming.hotkeys || {});
    persistConfig(merged);
    const errors = await applyConfigToRuntime();
    notifyMainWindow("config:changed", getConfig());
    return { ok: true, config: getConfig(), hotkeyErrors: errors };
  });

  ipcMain.on("lyric:frame", (_event, frame) => {
    lastFrame = frame && typeof frame === "object" ? frame : null;
    if (lyricWindow && !lyricWindow.isDestroyed() && lastFrame) {
      try {
        lyricWindow.webContents.send("lyric-frame", lastFrame);
      } catch (err) {
        /* 忽略 */
      }
    }
    updateLyricVisibility();
  });
  ipcMain.on("lyric:drag-start", (_event, point) => {
    if (!lyricWindow || lyricWindow.isDestroyed() || getConfig().locked) {
      lyricDrag = null;
      return;
    }
    const x = Number(point && point.x);
    const y = Number(point && point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    lyricDrag = { x: x, y: y, bounds: lyricWindow.getBounds() };
  });
  ipcMain.on("lyric:drag-move", (_event, point) => {
    if (!lyricDrag || !lyricWindow || lyricWindow.isDestroyed() || getConfig().locked) return;
    const x = Number(point && point.x);
    const y = Number(point && point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const b = lyricDrag.bounds;
    lyricWindow.setBounds(
      constrainLyricBounds({
        x: Math.round(b.x + x - lyricDrag.x),
        y: Math.round(b.y + y - lyricDrag.y),
        width: b.width,
        height: b.height,
      })
    );
  });
  ipcMain.on("lyric:drag-end", () => {
    if (lyricWindow && !lyricWindow.isDestroyed()) {
      const current = lyricWindow.getBounds();
      const fixed = constrainLyricBounds(current);
      if (fixed.x !== current.x || fixed.y !== current.y) {
        lyricWindow.setBounds(fixed);
      }
    }
    lyricDrag = null;
  });
}

/* ---------------- 启动 ---------------- */

// 本地自动化测试入口（不影响正常功能）
global.__mainDebug = {
  getConfig,
  state: () => ({
    lastFrame,
    userHidden: lyricUserHidden,
    locked: getConfig().locked,
    lyricVisible: !!(lyricWindow && !lyricWindow.isDestroyed() && lyricWindow.isVisible()),
    lyricBounds: lyricWindow && !lyricWindow.isDestroyed() ? lyricWindow.getBounds() : null,
    hotkeyErrors,
    hotkeyPoller: !!hotkeyPoller,
    trayCreated: !!tray,
  }),
  toggleLyricHidden: () => {
    toggleLyricHidden();
    return lyricUserHidden;
  },
  setLocked: (value) => {
    setLocked(!!value);
    return getConfig().locked;
  },
  resizeLyricFont: (delta) => resizeLyricFont(delta),
  openSettingsFromTray,
};

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId("com.dafeiyu.player");
    Menu.setApplicationMenu(null);

    // 封面等 B 站图片也带 Referer，避免个别图片 403
    session.defaultSession.webRequest.onBeforeSendHeaders(
      {
        urls: [
          "https://*.hdslb.com/*",
          "https://*.bilivideo.com/*",
          "https://*.bilivideo.cn/*",
        ],
      },
      (details, callback) => {
        details.requestHeaders["Referer"] = "https://www.bilibili.com/";
        details.requestHeaders["User-Agent"] = UA;
        callback({ requestHeaders: details.requestHeaders });
      }
    );

    try {
      await startAudioServer();
    } catch (err) {
      console.error("音频代理启动失败", err);
    }

    registerIpc();
    createLyricWindow();
    createWindow();
    createTray();
    hotkeyErrors = await registerHotkeys();
    applyLyricLayout();
    screen.on("display-metrics-changed", () => applyLyricLayout());
    screen.on("display-added", () => applyLyricLayout());
    screen.on("display-removed", () => applyLyricLayout());

    // 自动把歌词服务拉起来（环境变量可关闭，测试用）
    if (process.env.AZUSA_NO_AUTOSTART !== "1") {
      setTimeout(() => {
        ensureBackend().catch(() => {});
      }, 800);
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

app.on("before-quit", () => {
  quitting = true;
  if (backgroundTickTimer) {
    clearInterval(backgroundTickTimer);
    backgroundTickTimer = null;
  }
    try {
      globalShortcut.unregisterAll();
    } catch {}
    stopHotkeyPoller();
    try {
      tray?.destroy();
      tray = null;
    } catch {}
    try {
      audioServer?.close();
      audioServer = null;
    } catch {}
  });
}

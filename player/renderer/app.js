/* 播放器主逻辑：歌单、稳定队列、点歌、播放控制、歌词与后端状态 */
(function () {
  const UI = window.UI;
  const LRC = window.LRC;
  const $ = UI.$;
  const bridge = new window.LyricBridge(8765);

  const EQ_HTML = '<span class="eq"><span></span><span></span><span></span></span>';
  const TRASH_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 11v6M14 11v6M9 7l1-2h4l1 2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const OPEN_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 5h6v6M19 5l-8 8M11 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const QUEUE_ADD_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h11M4 12h7M4 17h6M18 7v8M14 11h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const FAV_ADD_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v6M9 14h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RENAME_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4M12 20h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PLAY_SVG = '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>';
  const PAUSE_SVG =
    '<rect x="7" y="5.5" width="3.6" height="13" rx="1.2" fill="currentColor"/><rect x="13.4" y="5.5" width="3.6" height="13" rx="1.2" fill="currentColor"/>';

  const MODES = [
    { id: "order", label: "顺序", title: "顺序播放（列表循环）" },
    { id: "shufflePlay", label: "随机", title: "随机播放" },
    { id: "singleLoop", label: "单曲", title: "单曲循环" },
  ];

  const state = {
    library: { version: 1, favorites: [] },
    settings: {
      volume: 1,
      playMode: "shufflePlay",
      lastFavId: "",
      muted: false,
      lastSong: null,
      lastPosition: 0,
    },
    currentFavId: "",
    playList: [],
    filter: "",
    view: [],
    baseSongs: [],
    shuffleQueue: [],
    shufflePlayed: new Set(),
  roundNoRepeat: true,
  queuePos: -1,
  playHistory: [],
  skipHistoryPush: false,
  current: null,
    isPlaying: false,
    isSeeking: false,
    backendRunning: false,
    backendChecked: false,
  offlineSince: 0,
  desktopLyricEnabled: true,
  lyricLocked: true,
  settingsTimer: null,
    libraryTimer: null,
  };

  const els = {
    backendStatus: $("backendStatus"),
    btnNewFav: $("btnNewFav"),
    btnImportPlaylist: $("btnImportPlaylist"),
    btnImportLocalFolder: $("btnImportLocalFolder"),
    btnExportPlaylist: $("btnExportPlaylist"),
    btnLocateCurrent: $("btnLocateCurrent"),
    btnPlayList: $("btnPlayList"),
    playListPanel: $("playListPanel"),
    playListBody: $("playListBody"),
    playListPanelCount: $("playListPanelCount"),
    btnClosePlayList: $("btnClosePlayList"),
    btnLocatePlayList: $("btnLocatePlayList"),
    btnClearPlayList: $("btnClearPlayList"),
    btnPlayCurrentFav: $("btnPlayCurrentFav"),
    btnRefreshFav: $("btnRefreshFav"),
    playlistSearchInput: $("playlistSearchInput"),
    btnSearchHelp: $("btnSearchHelp"),
    favList: $("favList"),
    favTitle: $("favTitle"),
    favSub: $("favSub"),
    filterInput: $("filterInput"),
    songBody: $("songBody"),
    songEmpty: $("songEmpty"),
    npTitle: $("npTitle"),
    npCover: $("npCover"),
    npCoverWrap: $("npCoverWrap"),
    npLeft: $("npLeft"),
    npCoverFallback: $("npCoverFallback"),
    btnPrev: $("btnPrev"),
    btnPlay: $("btnPlay"),
    playIcon: $("playIcon"),
    btnNext: $("btnNext"),
    timeCur: $("timeCur"),
    timeDur: $("timeDur"),
    progress: $("progress"),
  btnMode: $("btnMode"),
  btnDesktopLyric: $("btnDesktopLyric"),
  btnLyricLock: $("btnLyricLock"),
    volume: $("volume"),
    btnMute: $("btnMute"),
    audio: $("audio"),
    modalRoot: $("modalRoot"),
    nowPlayingPage: $("nowPlayingPage"),
    npBigCover: $("npBigCover"),
    npBigCoverFallback: $("npBigCoverFallback"),
    npBigTitle: $("npBigTitle"),
    npBigSinger: $("npBigSinger"),
    npBigBvid: $("npBigBvid"),
    btnOpenOrigin: $("btnOpenOrigin"),
    settingsPage: $("settingsPage"),
    btnOpenSettings: $("btnOpenSettings"),
    lyricsDataPage: $("lyricsDataPage"),
    btnOpenLyricsData: $("btnOpenLyricsData"),
    btnLyricDataBack: $("btnLyricDataBack"),
    btnSettingsBack: $("btnSettingsBack"),
    btnSettingsCancel: $("btnSettingsCancel"),
  };

let currentPage = "main";
let settingsReturnPage = "main";
let lyricsDataReturnPage = "main";
  let activePlaylistSearch = null;
  let refreshingSource = false;
  let favMenuEl = null;
let lastDesktopFrameKey = "";
let lastDesktopFrameAt = 0;
let lastProgressSaveAt = 0;
let restoringPlayback = false;

  /* ---------------- 队列与歌单 ---------------- */

  function currentFav() {
    return state.library.favorites.find((f) => f.id === state.currentFavId) || null;
  }

  function activeQueue() {
    return state.settings.playMode === "shufflePlay"
      ? state.shuffleQueue
      : state.baseSongs;
  }

  function syncQueuePos() {
    if (!state.current) {
      state.queuePos = -1;
      return;
    }
    state.queuePos = activeQueue().findIndex((s) => s.cid === state.current.cid);
  }

  function cloneSong(song) {
    return song && typeof song === "object" ? Object.assign({}, song) : null;
  }

  function uniqueSongs(songs) {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(songs) ? songs : []) {
      if (!item || !item.cid || seen.has(item.cid)) continue;
      if (item.kind === "local" ? !String(item.path || "").trim() : !item.bvid) continue;
      seen.add(item.cid);
      out.push(cloneSong(item));
    }
    return out;
  }

  function updateQueueBadge() {
    if (!els.btnPlayList) return;
    const count = state.playList.length;
    els.btnPlayList.title = "播放列表（" + count + " 首）";
    els.btnPlayList.setAttribute("aria-label", "播放列表（" + count + " 首）");
  }

  function setPlayQueue(songs, persist) {
    state.playList = uniqueSongs(songs);
    rebuildQueue();
    if (persist) saveSettingsSoon();
  }

  function rebuildQueue() {
    state.baseSongs = state.playList;
    if (state.settings.playMode === "shufflePlay") {
      if (state.roundNoRepeat && state.shuffleQueue.length) {
        const byCid = new Map(state.baseSongs.map((song) => [song.cid, song]));
        const kept = [];
        const seen = new Set();
        for (const old of state.shuffleQueue) {
          const fresh = byCid.get(old.cid);
          if (fresh && !seen.has(fresh.cid)) {
            kept.push(fresh);
            seen.add(fresh.cid);
          }
        }
        const added = state.baseSongs.filter((song) => !seen.has(song.cid));
        state.shuffleQueue = kept.concat(UI.shuffleCopy(added));
        if (!state.shufflePlayed) state.shufflePlayed = new Set();
        for (const cid of Array.from(state.shufflePlayed)) {
          if (!byCid.has(cid)) state.shufflePlayed.delete(cid);
        }
      } else {
        state.shuffleQueue = UI.shuffleCopy(state.baseSongs);
        state.shufflePlayed = new Set();
      }
    } else {
      state.shuffleQueue = [];
      state.shufflePlayed = new Set();
    }
    syncQueuePos();
    updateQueueBadge();
    if (els.playListPanel && !els.playListPanel.hidden) renderPlayListPanel();
  }

  function saveSettingsSoon() {
    clearTimeout(state.settingsTimer);
    state.settingsTimer = setTimeout(() => {
      window.desktop
        .saveSettings(Object.assign({}, state.settings, { playList: state.playList }))
        .catch(() => {});
    }, 300);
  }

  function persistSettingsNow() {
    try {
      window.desktop
        .saveSettings(Object.assign({}, state.settings, { playList: state.playList }))
        .catch(() => {});
    } catch (err) {
      /* 退出瞬间写盘失败不影响关闭 */
    }
  }

  function rememberPlayback(immediate) {
    const song = state.current;
    if (!song || !song.cid) return;
    state.settings.lastSong = cloneSong(song);
    const pos = Number(els.audio.currentTime);
    if (!immediate && (restoringPlayback || els.audio.readyState < 1)) return;
    if (els.audio.readyState >= 1 && Number.isFinite(pos) && pos >= 0) {
      state.settings.lastPosition = pos;
    }
    lastProgressSaveAt = Date.now();
    if (immediate) persistSettingsNow();
    else saveSettingsSoon();
  }

  async function restoreLastPlayback() {
    const savedSong = state.settings.lastSong;
    if (!savedSong || typeof savedSong !== "object") return;
    if (!String(savedSong.cid || "").trim()) return;
    if (savedSong.kind === "local") {
      if (!String(savedSong.path || "").trim()) return;
    } else if (!String(savedSong.bvid || "").trim()) {
      return;
    }
    const song = cloneSong(savedSong);
    if (!state.playList.some((item) => item.cid === song.cid)) {
      state.playList = [song].concat(state.playList);
      rebuildQueue();
    }
    let startAt = Number(state.settings.lastPosition);
    if (!Number.isFinite(startAt) || startAt < 0) startAt = 0;
    // Player.load 会同步触发 song 回调并把 lastPosition 归零，这里在拿到
    // 加载 Promise 后立刻把之前的进度放回去；await 完成后再次对齐实际进度。
    restoringPlayback = true;
    const loading = window.Player.load(song, { autoplay: false, startAt });
    state.settings.lastSong = cloneSong(song);
    state.settings.lastPosition = startAt;
    saveSettingsSoon();
    try {
      await loading;
    } catch (err) {
      /* 加载失败时保留上次歌曲信息，刷新后可重新尝试 */
    } finally {
      restoringPlayback = false;
    }
    const cur = Number(els.audio.currentTime);
    state.settings.lastPosition = Number.isFinite(cur) && cur > 0 ? cur : startAt;
    saveSettingsSoon();
  }

  function saveLibrarySoon() {
    clearTimeout(state.libraryTimer);
    state.libraryTimer = setTimeout(() => {
      window.desktop
        .saveLibrary({ version: 1, favorites: state.library.favorites })
        .catch((err) => UI.toast("保存歌单失败：" + String((err && err.message) || err)));
    }, 200);
  }

  function selectFav(id) {
    if (!id || id === state.currentFavId) return;
    const fav = state.library.favorites.find((f) => f.id === id);
    if (!fav) return;
    state.currentFavId = id;
    state.settings.lastFavId = id;
    state.filter = "";
    els.filterInput.value = "";
    renderFavs();
    renderSongs();
    saveSettingsSoon();
  }

  function renderFavs() {
    els.favList.textContent = "";
    for (const fav of state.library.favorites) {
      const item = document.createElement("div");
      item.className = "fav-item" + (fav.id === state.currentFavId ? " active" : "");
      item.setAttribute("role", "button");
      item.tabIndex = 0;
      item.title = fav.title;
      const name = document.createElement("span");
      name.className = "fav-name";
      name.textContent = fav.title;
      const count = document.createElement("span");
      count.className = "fav-count";
      count.textContent = String(fav.songs.length);
      const more = document.createElement("button");
      more.type = "button";
      more.className = "fav-more";
      more.title = "歌单操作";
      more.setAttribute("aria-label", "歌单操作：" + fav.title);
      more.textContent = "⋯";
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        openFavActionsMenu(fav, more);
      });
      more.addEventListener("keydown", (e) => e.stopPropagation());
      item.append(name, count, more);
      item.addEventListener("click", () => selectFav(fav.id));
      item.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectFav(fav.id);
        }
      });
      els.favList.appendChild(item);
    }
  }

  function closeFavActionsMenu() {
    if (favMenuEl) {
      favMenuEl.remove();
      favMenuEl = null;
    }
  }

  function playPlaylist(fav) {
    if (!fav) return;
    if (!fav.songs.length) {
      UI.toast("这个歌单是空的");
      return;
    }
    setPlayQueue(fav.songs, true);
    playQueuedSong(fav.songs[0]);
    UI.toast("正在播放歌单「" + fav.title + "」", 2200);
  }

  function addPlaylistToQueue(fav) {
    if (!fav) return;
    if (!fav.songs.length) {
      UI.toast("这个歌单是空的");
      return;
    }
    const before = state.playList.length;
    setPlayQueue(state.playList.concat(fav.songs), true);
    const added = state.playList.length - before;
    UI.toast(
      added
        ? "已把 " + added + " 首加入播放列表"
        : "这些歌曲已经在播放列表里了"
    );
  }

  function openFavActionsMenu(fav, anchor) {
    closeFavActionsMenu();
    const menu = document.createElement("div");
    menu.className = "fav-menu";
    menu.setAttribute("role", "menu");
    const entries = [
      ["播放歌单", () => playPlaylist(fav)],
      ["加入播放列表", () => addPlaylistToQueue(fav)],
      ["添加到歌单", () => openAddPlaylistToFavModal(fav)],
      ["重命名歌单", () => openRenameFavModal(fav)],
      ["删除歌单", () => confirmDeleteFav(fav), "danger"],
    ];
    for (const [label, run, kind] of entries) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      if (kind) btn.className = kind;
      btn.textContent = label;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeFavActionsMenu();
        run();
      });
      menu.appendChild(btn);
    }
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - m.width - 8));
    let top = r.bottom + 4;
    if (top + m.height > window.innerHeight - 8) {
      top = Math.max(8, r.top - m.height - 4);
    }
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    favMenuEl = menu;
  }

  function openRenameFavModal(fav) {
    if (!fav) return;
    const body = document.createElement("div");
    body.className = "add-target-row";
    const hint = document.createElement("div");
    hint.className = "modal-hint";
    hint.textContent = "修改歌单名称，不会改变歌单 ID 和歌曲。";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 60;
    input.value = fav.title || "";
    input.id = "renameFavInput";
    body.append(hint, input);
    const save = () => {
      const name = input.value.trim();
      if (!name) {
        UI.toast("歌单名称不能为空");
        input.focus();
        return;
      }
      if (state.library.favorites.some((item) => item.id !== fav.id && item.title === name)) {
        UI.toast("已经有同名歌单");
        input.focus();
        return;
      }
      fav.title = name;
      saveLibrarySoon();
      renderFavs();
      if (state.currentFavId === fav.id) renderHeader();
      UI.closeModal();
      UI.toast("已重命名为「" + name + "」");
    };
    UI.openModal({
      title: "重命名歌单",
      narrow: true,
      body,
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        { text: "保存", className: "btn primary", onClick: () => save() },
      ],
      onOpen: () =>
        setTimeout(() => {
          input.focus();
          input.select();
        }, 0),
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        save();
      }
    });
  }

  function openAddPlaylistToFavModal(sourceFav) {
    if (!sourceFav) return;
    if (!sourceFav.songs.length) {
      UI.toast("这个歌单是空的");
      return;
    }
    const targets = state.library.favorites.filter((fav) => fav.id !== sourceFav.id);
    if (!targets.length) {
      UI.toast("还没有其它歌单，请先新建歌单");
      return;
    }
    const body = document.createElement("div");
    body.className = "add-target-row";
    const hint = document.createElement("div");
    hint.className = "modal-hint";
    hint.textContent =
      "把歌单「" + sourceFav.title + "」的 " + sourceFav.songs.length + " 首歌添加到：";
    const select = document.createElement("select");
    select.id = "addPlaylistTargetFav";
    for (const fav of targets) {
      const option = document.createElement("option");
      option.value = fav.id;
      option.textContent = fav.title + "（" + fav.songs.length + " 首）";
      select.appendChild(option);
    }
    body.append(hint, select);
    UI.openModal({
      title: "添加到歌单",
      narrow: true,
      body,
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        {
          text: "添加",
          className: "btn primary",
          onClick: (close) => {
            const target = state.library.favorites.find((fav) => fav.id === select.value);
            if (!target) {
              UI.toast("目标歌单不存在");
              return;
            }
            const added = addSongsToFav(target.id, sourceFav.songs);
            close();
            UI.toast(
              added
                ? "已把 " + added + " 首添加到「" + target.title + "」"
                : "这些歌曲都已经在「" + target.title + "」里了"
            );
          },
        },
      ],
      onOpen: () => setTimeout(() => select.focus(), 0),
    });
  }

  function deleteFavorite(favId) {
    const index = state.library.favorites.findIndex((fav) => fav.id === favId);
    if (index < 0) return;
    const removed = state.library.favorites[index];
    state.library.favorites.splice(index, 1);
    if (state.currentFavId === favId) {
      const next = state.library.favorites[Math.min(index, state.library.favorites.length - 1)] || null;
      state.currentFavId = next ? next.id : "";
      state.settings.lastFavId = state.currentFavId;
      state.filter = "";
      els.filterInput.value = "";
      saveSettingsSoon();
    }
    saveLibrarySoon();
    renderFavs();
    rebuildQueue();
    renderSongs();
    UI.toast("已删除歌单「" + removed.title + "」");
  }

  function confirmDeleteFav(fav) {
    if (!fav) return;
    UI.openModal({
      title: "删除歌单",
      narrow: true,
      body:
        "确定删除歌单「" + fav.title + "」吗？只删除歌单本身，当前播放列表和已加入队列的歌曲不受影响。",
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        {
          text: "删除",
          className: "btn danger",
          onClick: (close) => {
            close();
            deleteFavorite(fav.id);
          },
        },
      ],
    });
  }

  function updateRefreshButton() {
    if (!els.btnRefreshFav) return;
    const fav = currentFav();
    const source = fav && fav.source;
    els.btnRefreshFav.hidden = !(source && typeof source === "object" && source.type);
    els.btnRefreshFav.disabled = !!refreshingSource;
    els.btnRefreshFav.textContent = refreshingSource ? "刷新中…" : "刷新来源";
  }

  function updatePlayFavButton() {
    if (!els.btnPlayCurrentFav) return;
    const fav = currentFav();
    els.btnPlayCurrentFav.hidden = !fav;
    els.btnPlayCurrentFav.disabled = !(fav && fav.songs.length);
    els.btnPlayCurrentFav.title = fav
      ? (fav.songs.length ? "播放歌单「" + fav.title + "」" : "这个歌单是空的")
      : "没有歌单";
  }

  function renderHeader() {
    const fav = currentFav();
    els.favTitle.textContent = fav ? fav.title : "歌单";
    const total = fav ? fav.songs.length : 0;
    if (state.filter) {
      els.favSub.textContent = "共 " + total + " 首 · 筛选出 " + state.view.length + " 首";
    } else {
      els.favSub.textContent = "共 " + total + " 首";
    }
    updateQueueBadge();
    updateRefreshButton();
    updatePlayFavButton();
  }

  function renderSongs() {
    const fav = currentFav();
    const all = fav ? fav.songs : [];
    const kw = state.filter.trim().toLowerCase();
    state.view = kw
      ? all.filter(
          (s) =>
          (s.name || "").toLowerCase().includes(kw) ||
          (s.singer || "").toLowerCase().includes(kw) ||
          (s.bvid || "").toLowerCase().includes(kw) ||
          (s.path || "").toLowerCase().includes(kw) ||
          (s.fileName || "").toLowerCase().includes(kw)
        )
      : all;

    els.songBody.textContent = "";
    const frag = document.createDocumentFragment();
    state.view.forEach((song, index) => {
      const tr = document.createElement("tr");
      tr.className = "song-row";
      tr.dataset.cid = song.cid;
      const isCur = state.current && state.current.cid === song.cid;
      if (isCur) {
        tr.classList.add("playing");
        if (!state.isPlaying) tr.classList.add("paused");
      }
      tr.title = [song.name, song.singer, song.bvid || (song.kind === "local" ? "本地文件" : "")].filter(Boolean).join("\n");

      const tdIdx = document.createElement("td");
      tdIdx.className = "song-idx";
      if (isCur) tdIdx.innerHTML = EQ_HTML;
      else tdIdx.textContent = String(index + 1);

      const tdName = document.createElement("td");
      const nameSpan = document.createElement("span");
      nameSpan.className = "song-name";
      nameSpan.textContent = song.name || "(无标题)";
      tdName.appendChild(nameSpan);

      const tdSinger = document.createElement("td");
      tdSinger.className = "col-singer";
      const singerSpan = document.createElement("span");
      singerSpan.className = "song-singer";
      singerSpan.textContent = song.singer || "";
      tdSinger.appendChild(singerSpan);

      const tdAct = document.createElement("td");
      tdAct.className = "song-act";
      const queueBtn = document.createElement("button");
      queueBtn.type = "button";
      queueBtn.className = "row-open row-action";
      queueBtn.dataset.action = "queue";
      queueBtn.title = "加入播放列表";
      queueBtn.setAttribute("aria-label", "加入播放列表");
      queueBtn.innerHTML = QUEUE_ADD_SVG;
      queueBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        addToPlayList(song);
      });
      const addFavBtn = document.createElement("button");
      addFavBtn.type = "button";
      addFavBtn.className = "row-open row-action";
      addFavBtn.dataset.action = "add-to-fav";
      addFavBtn.title = "添加到歌单";
      addFavBtn.setAttribute("aria-label", "添加到歌单");
      addFavBtn.innerHTML = FAV_ADD_SVG;
      addFavBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openAddToFavModal(song);
      });
      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "row-open row-action";
      renameBtn.dataset.action = "rename";
      renameBtn.title = "重命名歌曲";
      renameBtn.setAttribute("aria-label", "重命名歌曲");
      renameBtn.innerHTML = RENAME_SVG;
      renameBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openRenameSongModal(song);
      });
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "row-open";
      openBtn.title = "在浏览器打开原视频";
      openBtn.setAttribute("aria-label", "在浏览器打开原视频");
      openBtn.innerHTML = OPEN_SVG;
      openBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openOrigin(song);
      });
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "row-remove";
      rm.title = "从歌单移除";
      rm.setAttribute("aria-label", "从歌单移除");
      rm.innerHTML = TRASH_SVG;
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        removeSong(song.cid);
      });
      tdAct.append(queueBtn, addFavBtn, renameBtn);
      if (song.bvid) tdAct.appendChild(openBtn);
      tdAct.appendChild(rm);

      tr.append(tdIdx, tdName, tdSinger, tdAct);
      tr.addEventListener("click", () => playFromList(song));
      frag.appendChild(tr);
    });
    els.songBody.appendChild(frag);
    els.songEmpty.hidden = state.view.length > 0;
    renderHeader();
  }

  function markPlayingRow() {
    const rows = els.songBody.children;
    for (let i = 0; i < rows.length; i++) {
      const tr = rows[i];
      const isCur = !!state.current && tr.dataset.cid === state.current.cid;
      tr.classList.toggle("playing", isCur);
      tr.classList.toggle("paused", isCur && !state.isPlaying);
      const idxTd = tr.firstElementChild;
      if (idxTd) {
        if (isCur) {
          if (!idxTd.querySelector(".eq")) idxTd.innerHTML = EQ_HTML;
        } else if (idxTd.querySelector(".eq")) {
          idxTd.textContent = String(i + 1);
        }
      }
    }
  }

  function removeSong(cid) {
    const fav = currentFav();
    if (!fav) return;
    const i = fav.songs.findIndex((s) => s.cid === cid);
    if (i < 0) return;
    fav.songs.splice(i, 1);
    saveLibrarySoon();
    rebuildQueue();
    renderFavs();
    renderSongs();
    UI.toast("已从歌单移除");
  }

  function addToPlayList(song) {
    if (!song || !song.cid) return;
    if (state.playList.some((item) => item.cid === song.cid)) {
      UI.toast("这首歌已经在播放列表里了");
      return;
    }
    setPlayQueue(state.playList.concat([song]), true);
    UI.toast("已加入播放列表");
  }

  function playQueuedSong(song) {
    if (!song || !song.cid) return;
    let queue = activeQueue();
    let pos = queue.findIndex((item) => item.cid === song.cid);
    if (pos < 0) {
      rebuildQueue();
      queue = activeQueue();
      pos = queue.findIndex((item) => item.cid === song.cid);
    }
    if (pos < 0) return;
    state.queuePos = pos;
    window.Player.load(queue[pos]);
  }

  function renderPlayListPanel() {
    const list = els.playListBody;
    if (!list) return;
    const previousScroll = list.scrollTop;
    if (els.playListPanelCount) {
      els.playListPanelCount.textContent = state.playList.length + " 首";
    }
    list.textContent = "";
    if (!state.playList.length) {
      const empty = document.createElement("div");
      empty.className = "queue-empty";
      empty.textContent = "播放列表为空。在歌单里点「加入播放列表」，或直接点一首歌开始播放。";
      list.appendChild(empty);
      return;
    }
    state.playList.forEach((song, index) => {
      const isCurrent = !!(state.current && state.current.cid === song.cid);
      const row = document.createElement("div");
      row.className = "queue-row" + (isCurrent ? " playing" : "");
      row.dataset.cid = song.cid;
      row.setAttribute("role", "button");
      if (isCurrent) row.setAttribute("aria-current", "true");
      row.tabIndex = 0;

      const num = document.createElement("span");
      num.className = "queue-num";
      num.textContent = isCurrent ? "▶" : String(index + 1);
      const meta = document.createElement("div");
      meta.className = "queue-meta";
      const name = document.createElement("span");
      name.className = "queue-name";
      name.textContent = song.name || "(无标题)";
      const singer = document.createElement("span");
      singer.className = "queue-singer";
      singer.textContent = song.singer || "未知UP主";
      meta.append(name, singer);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "queue-remove";
      remove.title = "从播放列表移除";
      remove.setAttribute("aria-label", "从播放列表移除");
      remove.innerHTML = TRASH_SVG;
      remove.addEventListener("click", (e) => {
        e.stopPropagation();
        state.playList = state.playList.filter((item) => item.cid !== song.cid);
        rebuildQueue();
        saveSettingsSoon();
      });
      row.append(num, meta, remove);
      row.addEventListener("click", () => playQueuedSong(song));
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          playQueuedSong(song);
        }
      });
      list.appendChild(row);
    });
    list.scrollTop = previousScroll;
  }

  function refreshPlayListPlaying() {
    if (els.playListPanel && !els.playListPanel.hidden) renderPlayListPanel();
  }

  function locateCurrentInPlayList(silent) {
    const cur = state.current;
    if (!cur) {
      if (!silent) UI.toast("当前没有正在播放的歌曲");
      return;
    }
    const row = Array.from(els.playListBody.querySelectorAll(".queue-row"))
      .find((item) => item.dataset.cid === String(cur.cid));
    if (!row) {
      if (!silent) UI.toast("当前歌曲不在播放列表中");
      return;
    }
    const list = els.playListBody;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const target = list.scrollTop + (rowRect.top - listRect.top) -
      (list.clientHeight - rowRect.height) / 2;
    // 目标离当前位置很远时直接跳过去，避免长列表里滚动动画走好几秒。
    const behavior = Math.abs(target - list.scrollTop) > list.clientHeight * 3
      ? "auto"
      : "smooth";
    list.scrollTo({ top: Math.max(0, target), behavior });
    row.classList.add("located");
    setTimeout(() => row.classList.remove("located"), 800);
  }

  function closePlayListPanel() {
    if (!els.playListPanel) return;
    els.playListPanel.hidden = true;
    if (els.btnPlayList) els.btnPlayList.setAttribute("aria-expanded", "false");
  }

  function togglePlayListPanel() {
    if (!els.playListPanel) return;
    if (els.playListPanel.hidden) {
      renderPlayListPanel();
      els.playListPanel.hidden = false;
      if (els.btnPlayList) els.btnPlayList.setAttribute("aria-expanded", "true");
      requestAnimationFrame(() => {
        if (els.playListPanel && !els.playListPanel.hidden) {
          locateCurrentInPlayList(true);
        }
      });
    } else {
      closePlayListPanel();
    }
  }

  function clearPlayList() {
    if (!state.playList.length) {
      UI.toast("播放列表已经是空的");
      return;
    }
    state.playList = [];
    rebuildQueue();
    saveSettingsSoon();
  }

  function openAddToFavModal(song) {
    if (!song || !song.cid) return;
    const targets = state.library.favorites.filter((fav) => fav.id !== state.currentFavId);
    if (!targets.length) {
      UI.toast("还没有其它歌单，请先新建歌单");
      return;
    }
    const body = document.createElement("div");
    body.className = "add-target-row";
    const hint = document.createElement("div");
    hint.className = "modal-hint";
    hint.textContent = "把「" + (song.name || "这首歌") + "」添加到：";
    const select = document.createElement("select");
    select.id = "addTargetFav";
    for (const fav of targets) {
      const option = document.createElement("option");
      option.value = fav.id;
      option.textContent = fav.title + "（" + fav.songs.length + " 首）";
      select.appendChild(option);
    }
    body.append(hint, select);
    UI.openModal({
      title: "添加到歌单",
      narrow: true,
      body,
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        {
          text: "添加",
          className: "btn primary",
          onClick: (close) => {
            const target = state.library.favorites.find((fav) => fav.id === select.value);
            if (!target) {
              UI.toast("目标歌单不存在");
              return;
            }
            if (target.songs.some((item) => item.cid === song.cid)) {
              UI.toast("这首歌已经在「" + target.title + "」里了");
              return;
            }
            target.songs.push(cloneSong(song));
            saveLibrarySoon();
            renderFavs();
            if (state.currentFavId === target.id) renderSongs();
            close();
            UI.toast("已添加到「" + target.title + "」");
          },
        },
      ],
      onOpen: () => setTimeout(() => select.focus(), 0),
    });
  }

  function openRenameSongModal(song) {
    const fav = currentFav();
    if (!fav || !song) return;
    const body = document.createElement("div");
    body.className = "add-target-row";
    const hint = document.createElement("div");
    hint.className = "modal-hint";
    hint.textContent = "只修改这首歌在「" + fav.title + "」里的显示名称；如果它在播放列表里，同步更新名称。";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 200;
    input.value = song.name || "";
    input.id = "renameSongInput";
    body.append(hint, input);

    const save = () => {
      const newName = input.value.trim();
      if (!newName) {
        UI.toast("歌名不能为空");
        input.focus();
        return;
      }
      const cid = song.cid;
      for (const item of fav.songs) {
        if (item && item.cid === cid) item.name = newName;
      }
      for (const list of [state.playList, state.baseSongs, state.shuffleQueue]) {
        for (const item of list || []) {
          if (item && item.cid === cid) item.name = newName;
        }
      }
      if (state.current && state.current.cid === cid) {
        state.current.name = newName;
        updateNowPlaying();
      }
      saveLibrarySoon();
      saveSettingsSoon();
      if (els.playListPanel && !els.playListPanel.hidden) renderPlayListPanel();
      renderSongs();
      UI.closeModal();
      UI.toast("已重命名");
    };

    UI.openModal({
      title: "重命名歌曲",
      narrow: true,
      body,
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        { text: "保存", className: "btn primary", onClick: () => save() },
      ],
      onOpen: () =>
        setTimeout(() => {
          input.focus();
          input.select();
        }, 0),
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        save();
      }
    });
  }

  async function refreshCurrentFavSource() {
    const fav = currentFav();
    if (!fav || !fav.source || refreshingSource) return;
    const favId = fav.id;
    const requestId = "rf" + Date.now() + "_" + Math.floor(Math.random() * 1e6);
    refreshingSource = true;
    activePlaylistSearch = {
      requestId,
      onProgress(p) {
        if (p.requestId !== requestId || !els.btnRefreshFav || els.btnRefreshFav.hidden) return;
        els.btnRefreshFav.textContent = p.total
          ? "刷新中 " + p.done + "/" + p.total
          : "刷新中…";
      },
    };
    updateRefreshButton();
    try {
      const res = await window.desktop.refreshPlaylist(fav.source, fav.songs, requestId);
      if (!res || !res.ok) throw new Error((res && res.error) || "刷新来源失败");
      const target = state.library.favorites.find((item) => item.id === favId);
      if (!target) throw new Error("歌单已经不存在");
      target.songs = res.songs;
      saveLibrarySoon();
      renderFavs();
      if (state.currentFavId === favId) renderSongs();
      const failed = Array.isArray(res.failed) ? res.failed.length : 0;
      UI.toast(
        failed
          ? "刷新完成，但有 " + failed + " 个视频读取失败，已跳过"
          : "已从来源刷新，共 " + target.songs.length + " 首",
        failed ? 4200 : 2600
      );
    } catch (err) {
      UI.toast("刷新来源失败，已保留原歌单：" + String((err && err.message) || err), 4200);
    } finally {
      refreshingSource = false;
      if (activePlaylistSearch && activePlaylistSearch.requestId === requestId) {
        activePlaylistSearch = null;
      }
      updateRefreshButton();
    }
  }

  /* ---------------- 点歌与播放 ---------------- */

  function playFromList(song) {
    if (!song || !song.cid) return;
    let queue = activeQueue();
    let pos = queue.findIndex((item) => item.cid === song.cid);
    if (pos < 0) {
      // 点一首不在播放列表里的歌，等同于播当前歌单；之后仍可单独管理播放列表。
      const fav = currentFav();
      setPlayQueue(fav ? fav.songs : [], true);
      queue = activeQueue();
      pos = queue.findIndex((item) => item.cid === song.cid);
    }
    if (pos < 0) return;
    state.queuePos = pos;
    window.Player.load(queue[pos]);
  }

  function playNext(auto) {
    const q = activeQueue();
    if (!q.length) return;
    if (state.settings.playMode === "singleLoop" && auto) {
      window.Player.replay();
      return;
    }
    if (!state.current || state.queuePos < 0) {
      state.queuePos = 0;
      window.Player.load(q[0]);
      return;
    }
    if (state.settings.playMode === "shufflePlay") {
      if (!state.roundNoRepeat) {
        // 关闭一轮不重复：每次独立随机，允许和刚听过的歌重复。
        const pool = state.baseSongs.length ? state.baseSongs : q;
        const next = pool[Math.floor(Math.random() * pool.length)];
        if (next) window.Player.load(next);
        return;
      }
      // 开启一轮不重复：从当前歌曲之后按队列顺序找本轮还没听过的歌，
      // 绕一圈仍未听完就继续找；全部听过才开始新一轮。
      if (!state.shufflePlayed) state.shufflePlayed = new Set();
      state.shufflePlayed.add(state.current.cid);
      const start = state.queuePos + 1;
      for (let step = 0; step < q.length; step++) {
        const idx = (start + step) % q.length;
        const candidate = q[idx];
        if (!state.shufflePlayed.has(candidate.cid)) {
          state.queuePos = idx;
          window.Player.load(candidate);
          return;
        }
      }
      state.shufflePlayed = new Set();
      state.shuffleQueue = UI.shuffleCopy(state.baseSongs);
      if (
        state.shuffleQueue.length > 1 &&
        state.current &&
        state.shuffleQueue[0].cid === state.current.cid
      ) {
        const j = 1 + Math.floor(Math.random() * (state.shuffleQueue.length - 1));
        const tmp = state.shuffleQueue[0];
        state.shuffleQueue[0] = state.shuffleQueue[j];
        state.shuffleQueue[j] = tmp;
      }
      state.queuePos = 0;
      if (state.shuffleQueue[0]) window.Player.load(state.shuffleQueue[0]);
      return;
    }
    let pos = state.queuePos + 1;
    if (pos >= q.length) {
      pos = 0;
    }
    state.queuePos = pos;
    window.Player.load(activeQueue()[pos]);
  }

  function playPrev() {
    const q = activeQueue();
    if (!q.length) return;
    if (state.settings.playMode === "shufflePlay") {
      let previous = null;
      while (state.playHistory.length) {
        const item = state.playHistory.pop();
        if (!item || !item.cid) continue;
        if (state.current && item.cid === state.current.cid) continue;
        const fresh =
          q.find((song) => song.cid === item.cid) ||
          state.baseSongs.find((song) => song.cid === item.cid);
        previous = fresh || item;
        break;
      }
      if (previous) {
        state.skipHistoryPush = true;
        window.Player.load(previous);
        return;
      }
      // 没有历史记录时重播当前歌曲，不再从随机队列里挑一个“上一首”。
      if (state.current) {
        els.audio.currentTime = 0;
        return;
      }
    } else if (state.current && els.audio.currentTime > 3) {
      els.audio.currentTime = 0;
      return;
    }
    if (!state.current || state.queuePos < 0) {
      state.queuePos = 0;
      window.Player.load(q[0]);
      return;
    }
    const pos = (state.queuePos - 1 + q.length) % q.length;
    state.queuePos = pos;
    window.Player.load(q[pos]);
  }

  function togglePlay() {
    if (!state.current) {
      const first = state.view[0] || state.baseSongs[0];
      if (first) playFromList(first);
      return;
    }
    window.Player.toggle();
  }

  function updateNowPlaying() {
    const song = state.current;
    document.title = song && song.name ? song.name + " - 大肥鱼播放器" : "大肥鱼播放器";
    if (!song) {
      els.npTitle.textContent = "未在播放";
      els.npCover.hidden = true;
      els.npCover.removeAttribute("src");
      els.npCoverFallback.hidden = false;
      els.npBigTitle.textContent = "未在播放";
      els.npBigSinger.textContent = "";
      els.npBigBvid.textContent = "";
      els.npBigCover.hidden = true;
      els.npBigCover.removeAttribute("src");
      els.npBigCoverFallback.hidden = false;
      els.btnOpenOrigin.disabled = true;
      return;
    }
    els.npTitle.textContent = song.name || "(无标题)";
    els.npTitle.title = song.name || "";
    if (song.cover) {
      els.npCover.onerror = () => {
        els.npCover.hidden = true;
        els.npCoverFallback.hidden = false;
      };
      els.npCover.src = song.cover;
      els.npCover.hidden = false;
      els.npCoverFallback.hidden = true;
    } else {
      els.npCover.hidden = true;
      els.npCoverFallback.hidden = false;
    }
    els.npBigTitle.textContent = song.name || "(无标题)";
    els.npBigTitle.title = song.name || "";
    els.npBigSinger.textContent = song.singer || "未知UP主";
    if (song.kind === "local") {
      els.npBigBvid.textContent = "本地文件" + (song.fileName ? " · " + song.fileName : "");
    } else {
      els.npBigBvid.textContent = song.bvid ? "B 站视频 " + song.bvid : "";
    }
    els.btnOpenOrigin.disabled = song.kind === "local" || !song.bvid;
    if (song.cover) {
      els.npBigCover.onerror = () => {
        els.npBigCover.hidden = true;
        els.npBigCoverFallback.hidden = false;
      };
      els.npBigCover.src = song.cover;
      els.npBigCover.hidden = false;
      els.npBigCoverFallback.hidden = true;
    } else {
      els.npBigCover.hidden = true;
      els.npBigCoverFallback.hidden = false;
    }
  }

  function updatePlayButton() {
    els.playIcon.innerHTML = state.isPlaying ? PAUSE_SVG : PLAY_SVG;
    const label = state.isPlaying ? "暂停" : "播放";
    els.btnPlay.title = label;
    els.btnPlay.setAttribute("aria-label", label);
  }

  function updateModeButton() {
    const mode =
      MODES.find((m) => m.id === state.settings.playMode) || MODES[1];
    els.btnMode.textContent = mode.label;
    els.btnMode.title = mode.title + "（点击切换）";
  }

  function setMode(id) {
    if (!MODES.some((m) => m.id === id)) return;
    if (state.settings.playMode === id) return;
    state.settings.playMode = id;
    if (id === "shufflePlay") {
      state.shuffleQueue = UI.shuffleCopy(state.baseSongs);
      state.shufflePlayed = new Set();
    } else {
      state.shuffleQueue = [];
      state.shufflePlayed = new Set();
    }
    syncQueuePos();
    updateModeButton();
    saveSettingsSoon();
  }

function applyPlayerConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  setLyricLockedEnabled(cfg.locked !== false);
  const enabled = cfg.round_no_repeat !== false;
    if (enabled === state.roundNoRepeat) return;
    state.roundNoRepeat = enabled;
    state.shufflePlayed = new Set(state.current ? [state.current.cid] : []);
    if (!enabled && state.settings.playMode === "shufflePlay") rebuildQueue();
  }

  function cycleMode() {
    const i = MODES.findIndex((m) => m.id === state.settings.playMode);
    const next = MODES[(i + 1 + MODES.length) % MODES.length];
    setMode(next.id);
  }

  function applyVolumeToUi() {
    const v = UI.clamp(Number(state.settings.volume) || 0, 0, 1);
    els.audio.volume = v;
    els.audio.muted = !!state.settings.muted;
    els.volume.value = String(Math.round(v * 100));
    els.btnMute.classList.toggle("is-muted", !!state.settings.muted);
    els.btnMute.title = state.settings.muted ? "取消静音" : "静音";
    els.btnMute.setAttribute("aria-label", els.btnMute.title);
  }

  /* ---------------- 进度与歌词同步 ---------------- */

  function updateProgress() {
    const a = els.audio;
    const dur = Number(a.duration);
    const cur = Number(a.currentTime) || 0;
    if (!state.isSeeking) {
      if (isFinite(dur) && dur > 0) {
        els.progress.value = String(Math.round((cur / dur) * 1000));
      } else {
        els.progress.value = "0";
      }
      const curText = UI.formatTime(cur);
      if (els.timeCur.textContent !== curText) els.timeCur.textContent = curText;
    }
    const durText = UI.formatTime(isFinite(dur) ? dur : 0);
    if (els.timeDur.textContent !== durText) els.timeDur.textContent = durText;
    window.Lyrics.sync(cur);
    if (
      state.current &&
      !a.paused &&
      cur > 0 &&
      Date.now() - lastProgressSaveAt >= 5000
    ) {
      rememberPlayback();
    }
  }

  function startTicker() {
    function tick() {
      updateProgress();
      updateDesktopLyric(performance.now());
    }
    function raf() {
      tick();
      requestAnimationFrame(raf);
    }
    requestAnimationFrame(raf);
    // 主窗口隐藏、最小化或被其他窗口盖住时，Chromium 可能暂停 requestAnimationFrame；
    // 主进程在窗口失焦/不可见时发来心跳，保证桌面歌词仍按音频进度刷新。
    if (window.desktop && typeof window.desktop.onBackgroundTick === "function") {
      window.desktop.onBackgroundTick(tick);
    }
  }

  /* ---------------- 页面切换 / 原视频 / 桌面歌词帧 ---------------- */

  function openOrigin(song) {
    if (song && song.kind === "local") {
      UI.toast("本地歌曲没有原视频");
      return;
    }
    const bvid = song && song.bvid;
    if (!bvid) {
      UI.toast("这首歌没有 B 站视频号");
      return;
    }
    window.desktop
      .openExternal("https://www.bilibili.com/video/" + bvid)
      .catch((err) => UI.toast("打开失败：" + String((err && err.message) || err)));
  }

  function setPage(page) {
    currentPage = page;
    els.nowPlayingPage.hidden = page !== "now";
    els.settingsPage.hidden = page !== "settings";
    if (els.lyricsDataPage) els.lyricsDataPage.hidden = page !== "lyricsData";
    if (els.btnOpenSettings) els.btnOpenSettings.classList.toggle("active", page === "settings");
    if (els.btnOpenLyricsData) {
      els.btnOpenLyricsData.classList.toggle("active", page === "lyricsData");
    }
    els.npLeft.classList.toggle("active", page === "now");
    els.npLeft.setAttribute("aria-expanded", page === "now" ? "true" : "false");
  }

  function openNowPlaying() {
    setPage("now");
  }

  function closeNowPlaying() {
    if (currentPage === "now") setPage("main");
  }

  function toggleNowPlaying() {
    if (currentPage === "now") closeNowPlaying();
    else if (currentPage === "main") openNowPlaying();
  }

function setDesktopLyricEnabled(enabled) {
  state.desktopLyricEnabled = !!enabled;
    els.btnDesktopLyric.setAttribute("aria-checked", enabled ? "true" : "false");
    els.btnDesktopLyric.title = enabled
      ? "桌面歌词已打开（点击隐藏）"
    : "桌面歌词已关闭（点击打开）";
}

function setLyricLockedEnabled(locked) {
  state.lyricLocked = !!locked;
  if (!els.btnLyricLock) return;
  els.btnLyricLock.classList.toggle("is-active", state.lyricLocked);
  els.btnLyricLock.setAttribute("aria-pressed", state.lyricLocked ? "true" : "false");
  const text = state.lyricLocked
    ? "歌词已锁定并自动鼠标穿透（点击解锁）"
    : "歌词未锁定，可拖动（点击锁定并穿透鼠标）";
  els.btnLyricLock.title = text;
  els.btnLyricLock.setAttribute("aria-label", text);
}

function openSettings() {
    if (currentPage === "settings") return;
    settingsReturnPage = currentPage;
    setPage("settings");
    if (window.SettingsPage && typeof window.SettingsPage.open === "function") {
      window.SettingsPage.open();
    }
  }

  function confirmLeaveSettings(action) {
    if (currentPage !== "settings") {
      action();
      return;
    }
    const dirty =
      window.SettingsPage &&
      typeof window.SettingsPage.isDirty === "function" &&
      window.SettingsPage.isDirty();
    if (!dirty) {
      action();
      return;
    }
    UI.openModal({
      title: "有未保存的设置",
      narrow: true,
      body: "设置里还有修改没有保存，离开后这些修改会丢失。",
      footer: [
        { text: "继续编辑", className: "btn", onClick: (close) => close() },
        {
          text: "不保存并离开",
          className: "btn danger",
          onClick: (close) => {
            close();
            action();
          },
        },
      ],
    });
  }

  function closeSettings() {
    if (currentPage !== "settings") return;
    confirmLeaveSettings(() => {
      const back =
        settingsReturnPage === "now" || settingsReturnPage === "lyricsData"
          ? settingsReturnPage
          : "main";
      setPage(back);
    });
  }

  function toggleSettings() {
    if (currentPage === "settings") closeSettings();
    else openSettings();
  }

  function openLyricsData() {
    if (currentPage === "lyricsData") return;
    const go = () => {
      lyricsDataReturnPage = currentPage === "now" ? "now" : "main";
      setPage("lyricsData");
      if (window.SettingsPage && typeof window.SettingsPage.openLyricsData === "function") {
        window.SettingsPage.openLyricsData();
      }
    };
    if (currentPage === "settings") confirmLeaveSettings(go);
    else go();
  }

  function closeLyricsData() {
    if (currentPage !== "lyricsData") return;
    setPage(lyricsDataReturnPage === "now" ? "now" : "main");
  }

  function toggleLyricsData() {
    if (currentPage === "lyricsData") closeLyricsData();
    else openLyricsData();
  }

  window.AppPages = {
    openNowPlaying,
    closeNowPlaying,
    toggleNowPlaying,
    openSettings,
    closeSettings,
    toggleSettings,
    openLyricsData,
    closeLyricsData,
    toggleLyricsData,
  };

  function updateDesktopLyric(now) {
    if (now - lastDesktopFrameAt < 33) return;
    const audio = els.audio;
    const time = Number(audio.currentTime) || 0;
    const f = window.Lyrics.frame(time);
    const visible = !!(state.current && f.visible && !(audio.paused && time < 1));
    const pair = Array.isArray(f.pair) ? f.pair : [];
    const frame = {
      visible: visible,
      prev: f.prev || "",
      cur: f.cur || "",
      next: f.next || "",
      trans: f.trans || "",
      ratio: Number((Number(f.ratio) || 0).toFixed(4)),
      words: Array.isArray(f.words) ? f.words : [],
      wordPlayed: Number(f.wordPlayed) || 0,
      pair,
    };
    const wordsKey = frame.words
      .map((word) => word.text + "\u0003" + word.t + "\u0003" + word.end)
      .join("\u0002");
    const key = [
      frame.visible ? "1" : "0",
      frame.prev,
      frame.cur,
      frame.next,
      frame.trans,
      frame.ratio,
      frame.wordPlayed,
      wordsKey,
      JSON.stringify(pair),
    ].join("\u0001");
    if (key === lastDesktopFrameKey) return;
    lastDesktopFrameKey = key;
    lastDesktopFrameAt = now;
    try {
      window.desktop.sendLyricFrame(frame);
    } catch (err) {
      /* 忽略 */
    }
  }

  /* ---------------- 后端状态 ---------------- */

  function updateStatusPill() {
    const el = els.backendStatus;
    const connected = bridge.status === "connected";
    if (connected) {
      state.offlineSince = 0;
      el.hidden = true;
      return;
    }
    if (!state.offlineSince) state.offlineSince = Date.now();
    const offlineFor = Date.now() - state.offlineSince;
    const knownDown = state.backendChecked && !state.backendRunning;
    // 启动和短暂重连时不显示；服务没起来或连接掉线一会儿后才给提示
    const grace = knownDown ? 1500 : 6000;
    if (offlineFor < grace) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    if (knownDown) {
      el.dataset.state = "off";
      el.textContent = "歌词服务未启动 · 点击启动";
    } else {
      el.dataset.state = "wait";
      el.textContent = "歌词服务连接中…";
    }
    el.title = "桌面歌词与歌词搜索由本地 Python 程序提供，点击可重新连接或启动";
  }

  async function refreshBackend() {
    try {
      const st = await window.desktop.backendStatus();
      state.backendRunning = !!(st && st.running);
    } catch (err) {
      state.backendRunning = false;
    }
    state.backendChecked = true;
    updateStatusPill();
  }

  function startStatePush() {
    setInterval(() => {
      if (!bridge.isOpen()) return;
      const song = state.current;
      bridge.send({
        source: "player",
        cid: song ? String(song.cid) : "",
        audio: {
          currentTime: Number(els.audio.currentTime) || 0,
          duration: Number(els.audio.duration) || 0,
          paused: !!els.audio.paused,
        },
        song: song
          ? {
              name: song.name || "",
              singer: song.singer || "",
              cover: song.cover || "",
              bvid: String(song.bvid || ""),
            }
          : null,
        lyric: {
          lrc: song ? window.Lyrics.currentLrc() : "",
          offset: song ? window.Lyrics.currentOffset() : 0,
        },
      });
    }, 250);
  }

  /* ---------------- 搜索歌单 / 添加歌曲（沿用旧扩展方案） ---------------- */

  function addSongsToFav(favId, songs) {
    const fav = state.library.favorites.find((f) => f.id === favId);
    if (!fav) return 0;
    const existing = new Set(fav.songs.map((s) => s.cid));
    let added = 0;
    for (const s of songs) {
      if (!s || !s.cid || existing.has(s.cid)) continue;
      existing.add(s.cid);
      fav.songs.push(s);
      added++;
    }
    if (added) {
      saveLibrarySoon();
      rebuildQueue();
      renderFavs();
      renderSongs();
    }
    return added;
  }

  function makeFavId() {
    return (
      "FavList-" +
      (crypto.randomUUID
        ? crypto.randomUUID()
        : String(Date.now()) + Math.random().toString(16).slice(2))
    );
  }

  function uniqueFavTitle(baseTitle, favorites) {
    const titles = new Set(favorites.map((f) => f.title));
    let title = String(baseTitle || "").trim() || "导入的歌单";
    if (!titles.has(title)) return title;
    let i = 2;
    while (titles.has(title + "（" + i + "）")) i++;
    return title + "（" + i + "）";
  }

  function playlistHelpHtml() {
    return (
      '<div class="pl-help">' +
      "<p>目前支持以下输入：</p>" +
      "<ul>" +
      "<li>BVID：<code>BV1wr4y1v7TA</code></li>" +
      "<li>收藏夹 ID：<code>1793186881</code></li>" +
      "<li>Collection / Season 链接：<code>https://space.bilibili.com/&lt;uid&gt;/lists/&lt;sid&gt;?type=season</code></li>" +
      "<li>Series 链接：<code>https://space.bilibili.com/&lt;uid&gt;/lists/&lt;sid&gt;?type=series</code></li>" +
      "<li>Season 链接：<code>https://space.bilibili.com/&lt;uid&gt;/lists/&lt;sid&gt;?type=season</code></li>" +
      "</ul>" +
      "<p>搜到的视频会按分P全部列出，歌名为「视频名 - 分P名」，UP主为视频作者；可以添加到已有歌单或保存为新歌单。私密收藏夹可能读取不到。</p>" +
      "</div>"
    );
  }

  function showPlaylistSearchHelp() {
    UI.openModal({
      title: "搜索说明",
      body: playlistHelpHtml(),
      footer: [{ text: "关闭", className: "btn", onClick: (close) => close() }],
    });
  }

  function openPlaylistSearchModal(initialQuery) {
    const body =
      '<div class="pl-search-body">' +
      '<div class="pl-search-row">' +
      '<input id="plSearchInput" type="text" placeholder="BVid / 收藏夹ID / 合集链接" autocomplete="off" />' +
      '<button id="plSearchBtn" class="btn primary" type="button">搜索</button>' +
      '<button id="plHelpBtn" class="btn" type="button">搜索说明</button>' +
      "</div>" +
      '<div id="plHelp" hidden>' +
      playlistHelpHtml() +
      "</div>" +
      '<div id="plSearchStatus" class="pl-status"></div>' +
      '<div id="plSearchResult" class="pl-result" hidden>' +
      '<div class="pl-result-head"><div id="plResultTitle" class="pl-result-title"></div><div id="plResultSub" class="pl-result-sub"></div></div>' +
      '<div class="pl-result-actions">' +
      "<label>目标歌单 <select id=\"plTargetFav\"></select></label>" +
      '<button id="plAddBtn" class="btn" type="button">添加到歌单</button>' +
      '<label>保存为 <input id="plNewFavName" type="text" maxlength="60" /></label>' +
      '<button id="plSaveBtn" class="btn primary" type="button">保存为新歌单</button>' +
      "</div>" +
      '<div id="plSongList" class="pl-song-list"></div>' +
      "</div>" +
      "</div>";

    const ref = UI.openModal({
      title: "搜索歌单",
      body: body,
      footer: [{ text: "关闭", className: "btn", onClick: (close) => close() }],
    });
    const root = ref.body;
    const input = root.querySelector("#plSearchInput");
    const searchBtn = root.querySelector("#plSearchBtn");
    const helpBtn = root.querySelector("#plHelpBtn");
    const helpBox = root.querySelector("#plHelp");
    const status = root.querySelector("#plSearchStatus");
    const resultBox = root.querySelector("#plSearchResult");
    const resultTitle = root.querySelector("#plResultTitle");
    const resultSub = root.querySelector("#plResultSub");
    const targetSelect = root.querySelector("#plTargetFav");
    const addBtn = root.querySelector("#plAddBtn");
    const newNameInput = root.querySelector("#plNewFavName");
    const saveBtn = root.querySelector("#plSaveBtn");
    const songList = root.querySelector("#plSongList");

    let currentResult = null;
    let searching = false;

    function fillTargets(preferredId) {
      const keep = preferredId || targetSelect.value || state.currentFavId;
      targetSelect.textContent = "";
      for (const fav of state.library.favorites) {
        const opt = document.createElement("option");
        opt.value = fav.id;
        opt.textContent = fav.title + "（" + fav.songs.length + "）";
        targetSelect.appendChild(opt);
      }
      if (!targetSelect.options.length) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "（没有歌单，先保存为新歌单）";
        targetSelect.appendChild(opt);
      } else if (keep && state.library.favorites.some((f) => f.id === keep)) {
        targetSelect.value = keep;
      }
    }

    function updateButtons() {
      searchBtn.disabled = searching;
      addBtn.disabled = searching || !currentResult || !currentResult.songs.length;
      saveBtn.disabled = searching || !currentResult || !currentResult.songs.length;
    }

    function renderResult(res) {
      currentResult = res;
      resultBox.hidden = false;
      resultTitle.textContent = res.title || "";
      resultSub.textContent =
        "共 " + res.songs.length + " 首" +
        (res.failed && res.failed.length
          ? " · " + res.failed.length + " 个视频读取失败"
          : "");
      newNameInput.value = res.title || "";
      fillTargets();
      songList.textContent = "";
      const preview = res.songs.slice(0, 200);
      for (const song of preview) {
        const row = document.createElement("div");
        row.className = "pl-song-row";
        const img = document.createElement("img");
        img.className = "pl-song-cover";
        img.alt = "";
        img.loading = "lazy";
        if (song.cover) {
          img.src = song.cover;
          img.addEventListener("error", () => {
            img.style.visibility = "hidden";
          });
        } else {
          img.style.visibility = "hidden";
        }
        const info = document.createElement("div");
        info.className = "pl-song-info";
        const name = document.createElement("div");
        name.className = "pl-song-name";
        name.textContent = song.name || "(无标题)";
        name.title = song.name || "";
        const meta = document.createElement("div");
        meta.className = "pl-song-meta";
        meta.textContent =
          (song.singer || "未知 UP 主") + (song.bvid ? " · " + song.bvid : "");
        info.append(name, meta);
        row.append(img, info);
        songList.appendChild(row);
      }
      if (res.songs.length > preview.length) {
        const note = document.createElement("div");
        note.className = "pl-more-note";
        note.textContent =
          "只预览前 " + preview.length + " 首；添加到歌单 / 保存时会包含全部 " +
          res.songs.length + " 首。";
        songList.appendChild(note);
      }
      updateButtons();
    }

    async function runSearch() {
      const q = input.value.trim();
      if (!q) {
        UI.toast("先输入 BVid / 收藏夹ID / 合集链接");
        input.focus();
        return;
      }
      if (searching) return;
      searching = true;
      currentResult = null;
      resultBox.hidden = true;
      updateButtons();
      status.textContent = "正在搜索…";
      const requestId = "pl" + Date.now() + "_" + Math.floor(Math.random() * 1e6);
      activePlaylistSearch = {
        requestId: requestId,
        onProgress(p) {
          if (p.requestId !== requestId || !status.isConnected) return;
          if (p.phase === "list") {
            status.textContent = p.total
              ? "正在读取收藏夹 / 合集列表 " + p.done + "/" + p.total + " 页…"
              : "正在读取收藏夹 / 合集列表…";
          } else if (p.phase === "resolve") {
            status.textContent =
              "正在读取视频信息 " + p.done + "/" + p.total +
              (p.failed ? "（失败 " + p.failed + "）" : "") + "…";
          }
        },
      };
      try {
        const res = await window.desktop.searchPlaylist(q, requestId);
        if (!root.isConnected) return;
        if (!res || !res.ok) throw new Error((res && res.error) || "搜索失败");
        renderResult(res);
        status.textContent = "搜索完成，共 " + res.songs.length + " 首。";
      } catch (err) {
        if (!root.isConnected) return;
        resultBox.hidden = true;
        status.textContent = "搜索失败：" + String((err && err.message) || err);
      } finally {
        searching = false;
        if (root.isConnected) updateButtons();
        if (activePlaylistSearch && activePlaylistSearch.requestId === requestId) {
          activePlaylistSearch = null;
        }
      }
    }

    searchBtn.addEventListener("click", runSearch);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runSearch();
      }
    });
    helpBtn.addEventListener("click", () => {
      helpBox.hidden = !helpBox.hidden;
    });
    addBtn.addEventListener("click", () => {
      if (!currentResult) return;
      const favId = targetSelect.value;
      if (!favId) {
        UI.toast("先选一个目标歌单");
        return;
      }
      const fav = state.library.favorites.find((f) => f.id === favId);
      const added = addSongsToFav(favId, currentResult.songs);
      if (added) UI.toast("已添加 " + added + " 首到「" + (fav ? fav.title : "") + "」");
      else UI.toast("这些歌曲都已经在目标歌单里了");
      fillTargets(favId);
    });
    saveBtn.addEventListener("click", () => {
      if (!currentResult) return;
      const desired = newNameInput.value.trim() || currentResult.title || "导入的歌单";
      const title = uniqueFavTitle(desired, state.library.favorites);
      const fav = {
        id: makeFavId(),
        title: title,
        source: currentResult.source || null,
        songs: currentResult.songs.map((s) => Object.assign({}, s)),
      };
      state.library.favorites.push(fav);
      state.currentFavId = fav.id;
      state.settings.lastFavId = fav.id;
      state.filter = "";
      els.filterInput.value = "";
      saveLibrarySoon();
      saveSettingsSoon();
      rebuildQueue();
      renderFavs();
      renderSongs();
      ref.close();
      UI.toast("已保存新歌单「" + title + "」（" + fav.songs.length + " 首）");
    });

    fillTargets();
    updateButtons();
    input.value = initialQuery || "";
    setTimeout(() => {
      input.focus();
      if (initialQuery) runSearch();
    }, 0);
  }

  /* ---------------- 定位当前播放歌曲 ---------------- */

  function locateCurrentSong() {
    const song = state.current;
    if (!song) {
      UI.toast("当前没有正在播放的歌曲");
      return;
    }
    if (currentPage !== "main") setPage("main");
    const contains = (fav) => fav && fav.songs.some((s) => s.cid === song.cid);
    if (!contains(currentFav())) {
      const targetFav = state.library.favorites.find((fav) => contains(fav));
      if (!targetFav) {
        UI.toast("当前歌曲不在任何歌单里");
        return;
      }
      selectFav(targetFav.id);
    } else {
      selectFav(state.currentFavId);
    }
    let row = null;
    try {
      row = els.songBody.querySelector(
        '.song-row[data-cid="' + (window.CSS && CSS.escape ? CSS.escape(song.cid) : song.cid) + '"]'
      );
    } catch (err) {
      row = null;
    }
    if (!row) {
      state.filter = "";
      els.filterInput.value = "";
      renderSongs();
      try {
        row = els.songBody.querySelector(
          '.song-row[data-cid="' + (window.CSS && CSS.escape ? CSS.escape(song.cid) : song.cid) + '"]'
        );
      } catch (err) {
        row = null;
      }
    }
    if (!row) {
      UI.toast("在当前歌单里没有找到这首歌");
      return;
    }
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.add("located");
    setTimeout(() => {
      if (row.isConnected) row.classList.remove("located");
    }, 2200);
  }

  /* ---------------- 导入 / 导出歌单 ---------------- */

  function normalizeImportedSong(raw) {
    if (!raw || typeof raw !== "object") return null;
    const cid = String(raw.cid || raw.id || "").trim();
    if (raw.kind === "local" || raw.mediaType === "local" || raw.type === "local") {
      const filePath = String(raw.path || raw.localPath || raw.file || "").trim();
      if (!cid || !filePath) return null;
      const fileName = String(raw.fileName || filePath.split(/[\\/]/).pop() || "").trim();
      return {
        kind: "local",
        cid: cid,
        bvid: "",
        name: String(raw.name || raw.title || fileName.replace(/\.[^.]+$/, "") || "(无标题)").trim(),
        singer: String(raw.singer || raw.artist || "本地文件").trim(),
        path: filePath,
        fileName: fileName,
        fileSize: Number(raw.fileSize) || 0,
        cover: String(raw.cover || "").trim(),
      };
    }
    const bvid = String(raw.bvid || "").trim();
    if (!cid || !bvid) return null;
    return {
      cid: cid,
      bvid: bvid,
      name: String(raw.name || raw.title || "").trim() || "(无标题)",
      singer: String(
        raw.singer ||
          raw.artist ||
          (raw.uploader && raw.uploader.name) ||
          (raw.owner && raw.owner.name) ||
          ""
      ).trim(),
      singerId:
        raw.singerId ||
        raw.ownerMid ||
        (raw.owner && raw.owner.mid) ||
        (raw.uploader && raw.uploader.mid) ||
        "",
      cover: String(raw.cover || raw.pic || raw.picSrc || "").trim(),
    };
  }

  function normalizeImportedPlaylist(obj, index) {
    if (!obj || typeof obj !== "object") return null;
    const songsRaw = Array.isArray(obj.songs)
      ? obj.songs
      : Array.isArray(obj.songList)
      ? obj.songList
      : null;
    if (!songsRaw) return null;
    const title = String(
      obj.title || obj.name || (obj.info && obj.info.title) || "导入歌单 " + (index + 1)
    ).trim();
    const seen = new Set();
    const songs = [];
    for (const raw of songsRaw) {
      const song = normalizeImportedSong(raw);
      if (!song || seen.has(song.cid)) continue;
      seen.add(song.cid);
      songs.push(song);
    }
    return {
      title: title || "导入歌单 " + (index + 1),
      source: obj.source || (obj.info && obj.info.source) || null,
      songs: songs,
    };
  }

  function parseImportedPlaylists(data) {
    const out = [];
    const pushPlaylist = (obj, index) => {
      const p = normalizeImportedPlaylist(obj, index);
      if (p) out.push(p);
    };
    if (!data) return out;
    if (Array.isArray(data)) {
      if (data.some((x) => x && (Array.isArray(x.songs) || Array.isArray(x.songList)))) {
        data.forEach((x, i) => pushPlaylist(x, out.length));
      } else if (data.some((x) => x && (x.cid || x.id) && (x.bvid || x.kind === "local" || x.localPath || x.path))) {
        pushPlaylist({ title: "导入歌单", songs: data }, 0);
      }
      return out;
    }
    if (typeof data !== "object") return out;
    if (Array.isArray(data.favorites)) {
      data.favorites.forEach((x, i) => pushPlaylist(x, out.length));
      return out;
    }
    if (Array.isArray(data.playlists)) {
      data.playlists.forEach((x, i) => pushPlaylist(x, out.length));
      return out;
    }
    const favKeys = Object.keys(data).filter((k) => k.startsWith("FavList-"));
    if (favKeys.length) {
      const order = Array.isArray(data.MyFavList)
        ? data.MyFavList.filter((k) => favKeys.includes(k))
        : [];
      for (const k of favKeys) {
        if (!order.includes(k)) order.push(k);
      }
      for (const k of order) {
        const obj = data[k];
        if (!obj || !Array.isArray(obj.songList)) continue;
        pushPlaylist(
          {
            title: (obj.info && obj.info.title) || k,
            source: (obj.info && obj.info.source) || null,
            songs: obj.songList,
          },
          out.length
        );
      }
      return out;
    }
    pushPlaylist(data, 0);
    return out;
  }

  function finishImport(pushFn, successText) {
    const count = pushFn();
    if (count > 0) {
      saveLibrarySoon();
      saveSettingsSoon();
      rebuildQueue();
      renderFavs();
      renderSongs();
      UI.toast(successText);
    }
  }

  function importAppend(playlists) {
    finishImport(() => {
      const firstNew = makeFavId();
      let index = 0;
      for (const p of playlists) {
        const id = index === 0 ? firstNew : makeFavId();
        index++;
        const title = uniqueFavTitle(p.title, state.library.favorites);
        state.library.favorites.push({
          id: id,
          title: title,
          source: p.source || null,
          songs: p.songs,
        });
      }
      state.currentFavId = firstNew;
      state.settings.lastFavId = firstNew;
      state.filter = "";
      els.filterInput.value = "";
      return playlists.length;
    }, "已追加导入 " + playlists.length + " 个歌单");
  }

  function importReplace(playlists) {
    finishImport(() => {
      state.library.favorites = playlists.map((p) => ({
        id: makeFavId(),
        title: p.title,
        source: p.source || null,
        songs: p.songs,
      }));
      state.currentFavId =
        state.library.favorites.length > 0 ? state.library.favorites[0].id : "";
      state.settings.lastFavId = state.currentFavId;
      state.filter = "";
      els.filterInput.value = "";
      return state.library.favorites.length;
    }, "已导入 " + playlists.length + " 个歌单（替换了原有歌单）");
  }

  async function handleExportPlaylists() {
    try {
      const date = new Date().toISOString().slice(0, 10);
      const payload = {
        app: "大肥鱼播放器",
        type: "playlists",
        version: 1,
        exportedAt: new Date().toISOString(),
        favorites: state.library.favorites,
      };
      const res = await window.desktop.exportPlaylists({
        defaultName: "大肥鱼歌单_" + date + ".json",
        json: payload,
      });
      if (res && res.ok) {
        UI.toast(
          "已导出 " + state.library.favorites.length + " 个歌单到 " + res.path,
          3200
        );
      } else if (res && !res.canceled) {
        UI.toast("导出失败：" + (res.error || "未知错误"));
      }
    } catch (err) {
      UI.toast("导出失败：" + String((err && err.message) || err));
    }
  }

  async function handleImportPlaylists() {
    let res;
    try {
      res = await window.desktop.importPlaylists();
    } catch (err) {
      UI.toast("导入失败：" + String((err && err.message) || err));
      return;
    }
    showImportedPlaylistsResult(res);
  }

  function showImportedPlaylistsResult(res) {
    if (!res || res.canceled) return;
    if (!res.ok) {
      UI.toast(res.error || "导入失败");
      return;
    }
    const playlists = parseImportedPlaylists(res.data);
    if (!playlists.length) {
      UI.toast("文件里没有找到可导入的歌单");
      return;
    }
    const totalSongs = playlists.reduce((n, p) => n + p.songs.length, 0);
    const localSongs = playlists.reduce(
      (n, p) => n + p.songs.filter((song) => song.kind === "local").length,
      0
    );
    const fileName = String(res.path || "").split(/[\\/]/).pop() || "文件";
    const body = document.createElement("div");
    body.className = "modal-hint";
    body.textContent =
      "从「" + fileName + "」识别到 " + playlists.length + " 个歌单，共 " +
      totalSongs + " 首歌曲。" +
      (localSongs ? "其中 " + localSongs + " 首是本地文件，播放时读取原文件路径；文件移动或删除后需要重新导入。" : "") +
      "追加导入会保留现有歌单；替换全部会清掉现有歌单，只保留文件里的歌单。";
    UI.openModal({
      title: "导入歌单",
      narrow: true,
      body: body,
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        {
          text: "追加导入",
          className: "btn primary",
          onClick: (close) => {
            close();
            importAppend(playlists);
          },
        },
        {
          text: "替换全部歌单",
          className: "btn danger",
          onClick: (close) => {
            close();
            importReplace(playlists);
          },
        },
      ],
    });
  }

  async function handleImportLocalFolder() {
    let res;
    try {
      res = await window.desktop.importLocalFolder();
    } catch (err) {
      UI.toast("导入本地歌单文件夹失败：" + String((err && err.message) || err));
      return;
    }
    applyImportLocalFolderResult(res);
  }

  function applyImportLocalFolderResult(res) {
    if (!res || res.canceled) return;
    if (!res.ok) {
      UI.toast(res.error || "导入本地歌单文件夹失败", 3600);
      return;
    }
    const playlists = parseImportedPlaylists(res.data);
    if (!playlists.length) {
      UI.toast("文件夹里没有找到可导入的音频文件", 3600);
      return;
    }
    const p = playlists[0];
    const id = makeFavId();
    const title = uniqueFavTitle(p.title, state.library.favorites);
    state.library.favorites.push({ id: id, title: title, source: null, songs: p.songs });
    state.currentFavId = id;
    state.settings.lastFavId = id;
    state.filter = "";
    els.filterInput.value = "";
    saveLibrarySoon();
    saveSettingsSoon();
    rebuildQueue();
    renderFavs();
    renderSongs();
    UI.toast(
      "已从文件夹导入本地歌单「" + title + "」，共 " + p.songs.length + " 首" +
      (res.truncated ? "（音频超过 5000 首，只导入前 5000 首）" : ""),
      3800
    );
  }

  /* ---------------- 新建歌单 ---------------- */


  function openNewFavModal() {
    const body = document.createElement("div");
    const row = document.createElement("div");
    row.className = "form-row";
    const label = document.createElement("label");
    label.textContent = "歌单名称";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 40;
    input.placeholder = "例如：晚上听的歌";
    row.append(label, input);
    const hint = document.createElement("div");
    hint.className = "modal-hint";
      hint.textContent = "新歌单建好后，可以用左侧搜索框按 BVid / 收藏夹ID / 合集链接搜索歌单，或导入 JSON / M3U / M3U8 歌单文件（M3U8 里的本地音频路径会直接识别）。";
    body.append(row, hint);

    let create;
    create = () => {
      const name = input.value.trim();
      if (!name) {
        UI.toast("先填歌单名称");
        input.focus();
        return;
      }
      const id =
        "FavList-" +
        (crypto.randomUUID
          ? crypto.randomUUID()
          : String(Date.now()) + Math.random().toString(16).slice(2));
      state.library.favorites.push({ id: id, title: name, source: null, songs: [] });
      state.currentFavId = id;
      state.settings.lastFavId = id;
      state.filter = "";
      els.filterInput.value = "";
      saveLibrarySoon();
      rebuildQueue();
      renderFavs();
      renderSongs();
      saveSettingsSoon();
      UI.closeModal();
      UI.toast("已创建歌单「" + name + "」");
    };

    UI.openModal({
      title: "新建歌单",
      narrow: true,
      body: body,
      footer: [
        { text: "取消", className: "btn", onClick: (close) => close() },
        { text: "创建", className: "btn primary", onClick: () => create() },
      ],
      onOpen: () => setTimeout(() => input.focus(), 0),
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") create();
    });
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindEvents() {
    els.btnPrev.addEventListener("click", playPrev);
    els.btnNext.addEventListener("click", () => playNext(false));
    els.btnPlay.addEventListener("click", togglePlay);
    els.filterInput.addEventListener("input", () => {
      state.filter = els.filterInput.value;
      renderSongs();
    });
    els.btnMode.addEventListener("click", cycleMode);
    els.btnMute.addEventListener("click", () => {
      state.settings.muted = !state.settings.muted;
      applyVolumeToUi();
      saveSettingsSoon();
    });
    els.volume.addEventListener("input", () => {
      state.settings.volume = UI.clamp(Number(els.volume.value) / 100, 0, 1);
      els.audio.volume = state.settings.volume;
      saveSettingsSoon();
    });
    els.btnNewFav.addEventListener("click", openNewFavModal);
    els.btnImportPlaylist.addEventListener("click", handleImportPlaylists);
    els.btnImportLocalFolder.addEventListener("click", handleImportLocalFolder);
    els.btnExportPlaylist.addEventListener("click", handleExportPlaylists);
    els.btnLocateCurrent.addEventListener("click", locateCurrentSong);
    els.btnPlayList.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePlayListPanel();
    });
    els.btnClosePlayList.addEventListener("click", closePlayListPanel);
    els.btnClearPlayList.addEventListener("click", clearPlayList);
    els.btnLocatePlayList.addEventListener("click", locateCurrentInPlayList);
    document.addEventListener("click", (e) => {
      if (!els.playListPanel || els.playListPanel.hidden) return;
      if (els.playListPanel.contains(e.target) || els.btnPlayList.contains(e.target)) return;
      closePlayListPanel();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && els.playListPanel && !els.playListPanel.hidden) {
        closePlayListPanel();
      }
    });
    document.addEventListener("click", (e) => {
      if (favMenuEl && !favMenuEl.contains(e.target)) closeFavActionsMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeFavActionsMenu();
    });
    els.btnPlayCurrentFav.addEventListener("click", () => playPlaylist(currentFav()));
    els.btnRefreshFav.addEventListener("click", refreshCurrentFavSource);
    els.btnSearchHelp.addEventListener("click", showPlaylistSearchHelp);
    els.playlistSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        openPlaylistSearchModal(els.playlistSearchInput.value.trim());
      }
    });
    els.btnOpenSettings.addEventListener("click", toggleSettings);
    els.btnOpenLyricsData.addEventListener("click", toggleLyricsData);
    els.btnLyricDataBack.addEventListener("click", closeLyricsData);
    els.btnSettingsBack.addEventListener("click", closeSettings);
    els.btnSettingsCancel.addEventListener("click", closeSettings);
    els.audio.addEventListener("pause", () => rememberPlayback());
    els.audio.addEventListener("seeked", () => rememberPlayback());
    els.npLeft.addEventListener("click", toggleNowPlaying);
    els.npLeft.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        toggleNowPlaying();
      }
    });
els.btnDesktopLyric.addEventListener("click", async () => {
      try {
        const r = await window.desktop.toggleLyricVisible();
        if (r && typeof r.userHidden === "boolean") {
          setDesktopLyricEnabled(!r.userHidden);
        }
      } catch (err) {
        UI.toast("切换桌面歌词失败：" + String((err && err.message) || err));
  }
});
els.btnLyricLock.addEventListener("click", async () => {
  try {
    const locked = await window.desktop.setLyricLocked(!state.lyricLocked);
    setLyricLockedEnabled(!!locked);
  } catch (err) {
    UI.toast("切换歌词锁定失败：" + String((err && err.message) || err));
  }
});
els.btnOpenOrigin.addEventListener("click", () => openOrigin(state.current));
    els.backendStatus.addEventListener("click", async () => {
      if (bridge.isOpen()) {
        UI.toast("歌词服务已连接");
        return;
      }
      UI.toast("正在启动桌面歌词服务…", 2000);
      try {
        await window.desktop.ensureBackend();
        await refreshBackend();
        bridge.connect();
      } catch (err) {
        UI.toast("启动失败：" + String((err && err.message) || err));
      }
    });

    els.progress.addEventListener("input", () => {
      state.isSeeking = true;
      const dur = Number(els.audio.duration);
      if (isFinite(dur) && dur > 0) {
        const sec = (Number(els.progress.value) / 1000) * dur;
        els.timeCur.textContent = UI.formatTime(sec);
      }
    });
    const finishSeek = () => {
      const dur = Number(els.audio.duration);
      if (state.isSeeking && isFinite(dur) && dur > 0) {
        els.audio.currentTime = (Number(els.progress.value) / 1000) * dur;
      }
      state.isSeeking = false;
    };
    els.progress.addEventListener("change", finishSeek);
    els.progress.addEventListener("pointerup", finishSeek);

    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName ? e.target.tagName : "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button") return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowRight") {
        const d = Number(els.audio.duration);
        if (state.current && isFinite(d)) {
          els.audio.currentTime = Math.min(d, els.audio.currentTime + 5);
        }
      } else if (e.code === "ArrowLeft") {
        if (state.current) {
          els.audio.currentTime = Math.max(0, els.audio.currentTime - 5);
        }
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const modal = $("modalRoot");
      if (modal && !modal.hidden) return;
      if (currentPage === "settings") {
        e.preventDefault();
        closeSettings();
      } else if (currentPage === "lyricsData") {
        e.preventDefault();
        closeLyricsData();
      } else if (currentPage === "now") {
        e.preventDefault();
        closeNowPlaying();
      }
    });
  }

  /* ---------------- 初始化 ---------------- */

  async function init() {
    let library = { version: 1, favorites: [] };
    let saved = null;
    try {
      library = await window.desktop.loadLibrary();
      saved = await window.desktop.loadSettings();
    } catch (err) {
      UI.toast("读取本地歌单失败：" + String((err && err.message) || err));
    }
    state.library = {
      version: 1,
      favorites: Array.isArray(library.favorites) ? library.favorites : [],
    };
    state.settings = Object.assign(
      {
        volume: 1,
        playMode: "shufflePlay",
        lastFavId: "",
        muted: false,
        lastSong: null,
        lastPosition: 0,
      },
      library.settings || {},
      saved || {}
    );
    if (!MODES.some((m) => m.id === state.settings.playMode)) {
      state.settings.playMode = "shufflePlay";
    }
    const favIds = new Set(state.library.favorites.map((f) => f.id));
    if (!favIds.has(state.settings.lastFavId)) {
      state.settings.lastFavId =
        state.library.favorites.length > 0 ? state.library.favorites[0].id : "";
    }
    state.currentFavId = state.settings.lastFavId;
    const savedPlayList = saved && Array.isArray(saved.playList) ? saved.playList : null;
    const initialPlayList = savedPlayList || (currentFav() ? currentFav().songs : []);
    state.playList = uniqueSongs(initialPlayList);

    window.Player.init({
      song(song) {
        const previous = state.current;
        if (state.skipHistoryPush) {
          state.skipHistoryPush = false;
        } else if (previous && previous.cid !== song.cid) {
          state.playHistory.push(cloneSong(previous));
          if (state.playHistory.length > 200) state.playHistory.shift();
        }
        state.current = song;
        if (state.settings.playMode === "shufflePlay" && state.roundNoRepeat) {
          if (!state.shufflePlayed) state.shufflePlayed = new Set();
          state.shufflePlayed.add(song.cid);
        }
        state.settings.lastSong = cloneSong(song);
        state.settings.lastPosition = 0;
        lastProgressSaveAt = Date.now();
        saveSettingsSoon();
        syncQueuePos();
        updateNowPlaying();
        markPlayingRow();
        refreshPlayListPlaying();
        window.Lyrics.onSong(song);
      },
      playing(flag) {
        state.isPlaying = !!flag;
        updatePlayButton();
        markPlayingRow();
        if (!flag) rememberPlayback();
      },
      ended() {
        playNext(true);
      },
      error(msg) {
        UI.toast(msg, 3200);
      },
    });

    window.Lyrics.init({ bridge: bridge, getAudio: () => els.audio });
    if (window.SettingsPage && typeof window.SettingsPage.init === "function") {
      window.SettingsPage.init({ bridge: bridge });
    }
    window.desktop.onOpenSettings(() => openSettings());
    window.desktop.onConfigChanged((cfg) => applyPlayerConfig(cfg));
    window.desktop
      .getConfig()
      .then((cfg) => applyPlayerConfig(cfg))
      .catch(() => {});
    window.desktop
      .lyricVisibility()
      .then((r) => setDesktopLyricEnabled(!(r && r.userHidden)))
      .catch(() => {});
    window.desktop.onLyricVisibility((r) => {
      if (r && typeof r.userHidden === "boolean") setDesktopLyricEnabled(!r.userHidden);
    });
    window.desktop.onPlaylistProgress((p) => {
      if (activePlaylistSearch && typeof activePlaylistSearch.onProgress === "function") {
        activePlaylistSearch.onProgress(p);
      }
    });

    bridge.on("status", () => {
      updateStatusPill();
    });
    bridge.on("message", (msg) => {
      // offset_set 由 Lyrics 自己监听；这里只保留给未来扩展
      void msg;
    });

    bindEvents();
    renderFavs();
    rebuildQueue();
    renderSongs();
    applyVolumeToUi();
    updateModeButton();
    updateNowPlaying();
    updatePlayButton();

    startTicker();
    startStatePush();
    bridge.connect();
    refreshBackend();
    setInterval(refreshBackend, 3000);
    restoreLastPlayback().catch(() => {});
    // 只有配置了更新源并且开启自动检查时才会静默联网；没有更新源就不发请求。
    setTimeout(() => {
      window.desktop
        .getConfig()
        .then((cfg) => {
          if (cfg.check_updates !== true) return null;
          return window.desktop.checkForUpdate();
        })
        .then((res) => {
          if (res && res.ok && res.status === "available") {
            UI.toast(
              "发现新版本 v" + res.latestVersion + "，可在 设置 → 播放器 → 版本更新 查看。",
              6000
            );
          }
        })
        .catch(() => {});
    }, 2500);

    window.addEventListener("beforeunload", () => {
      try {
        rememberPlayback(true);
      } catch (err) {
        /* 忽略 */
      }
      try {
        window.desktop.sendLyricFrame({
          visible: false,
          prev: "",
          cur: "",
          next: "",
          trans: "",
          ratio: 0,
        });
      } catch (err) {
        /* 忽略 */
      }
      bridge.send({
        source: "player",
        cid: "",
        audio: { currentTime: 0, duration: 0, paused: true },
        song: null,
        lyric: { lrc: "", offset: 0 },
      });
    });
  }

  // 调试 / 自动化测试入口（本地应用，无安全风险）
  window.__player = {
    state,
    els,
    bridge,
    selectFav,
    rebuildQueue,
    renderSongs,
    playFromList,
    playNext,
    playPrev,
    normalizeImportedSong,
    parseImportedPlaylists,
    showImportedPlaylistsResult,
    applyImportLocalFolderResult,
    addSongsToFav,
    openNowPlaying,
    closeNowPlaying,
    toggleNowPlaying,
    openSettings,
    closeSettings,
  };

  window.addEventListener("DOMContentLoaded", () => {
    init().catch((err) => {
      console.error(err);
      UI.toast("启动出错：" + String((err && err.message) || err));
    });
  });
})();

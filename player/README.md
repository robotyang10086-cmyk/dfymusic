# 大肥鱼播放器 · Electron 端

界面、播放、歌单、桌面歌词、设置和全局快捷键都在这个目录的 Electron 程序里。项目根目录的 Python 进程只负责歌词搜索、选择记录和可选的自动偏移；使用说明、安装要求和截图见根目录 [README.md](../README.md)。

![正在播放页](docs/screenshot.png)

## 运行与依赖

- Windows 10/11 x64；Node.js 22.12 或更高；Python 3.10 或更高。
- 在 `player` 目录运行 `npm install` 安装 Electron，再运行 `npm start`。根目录的 `启动播放器.bat` 在安装后也可以直接双击。
- 播放器会自动启动根目录的 `main.py --service`。Python 默认从 PATH 查找；可以用 `AZUSA_PYTHONW` 指定歌词服务的 `pythonw.exe`，用 `AZUSA_PYTHON` 指定快捷键轮询的 `python.exe`。
- 歌词搜索和歌词展示只依赖 Python 标准库。可选的自动偏移还需要 `faster-whisper`、`yt-dlp`、`ffmpeg` 和 Whisper 模型，安装方法见根目录 README。
- Electron 下载慢时，可以设置 `$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"` 后再执行 `npm install`。

## 目录

| 路径 | 作用 |
| --- | --- |
| `main.js` | Electron 主进程：主窗口、桌面歌词窗口、托盘、全局快捷键、`config.json`、B 站接口、音频代理、启动 Python 服务 |
| `playlist-refresh.js` | 歌单来源校验、按来源顺序刷新歌曲、复用旧歌曲记录；不依赖 Electron，可单独测试 |
| `default-library.json` | 新用户没有歌单文件时载入的「默认歌单」种子数据 |
| `default-selections.json` | 新用户没有歌词选择文件时载入的共享歌词选择记录（脱敏） |
| `preload.js` / `lyric-preload.js` | 主窗口与桌面歌词窗口的 IPC 桥 |
| `renderer/index.html` | 主界面、正在播放页、设置页结构 |
| `renderer/styles.css` | 主界面与设置页样式 |
| `renderer/app.js` | 歌单、独立播放列表、歌曲操作、播放控制、页面切换、原视频入口、桌面歌词帧发送 |
| `renderer/settings.js` | 设置页和独立歌词数据页的逻辑 |
| `renderer/player.js` | 音频元素加载与事件 |
| `renderer/lyrics.js` | 歌词面板、搜索选择、偏移、桌面歌词帧计算、逐词高亮 |
| `renderer/lrc.js` | LRC / 增强 LRC 解析、逐词行归一化、卡拉 OK 比例、翻译配对 |
| `renderer/lyric-bridge.js` | 到 Python 服务 8765 的 WebSocket 客户端 |
| `renderer/lyric-window.*` | 桌面歌词窗口界面与渲染 |
| `renderer/lyric-style.js` | 歌词字体、颜色工具（歌词窗口和设置页预览共用） |
| `scripts/hotkey_poll.py` | 全局快捷键被占用时的按键轮询兜底 |
| `scripts/create-shortcut.ps1` | 创建桌面快捷方式 |
| `launch.vbs` / `start.ps1` | 无控制台启动器 |
| `assets/` | 播放器与托盘图标 |
| `docs/` | 界面截图 |

项目根目录的 Python 端：

| 文件 | 作用 |
| --- | --- |
| `main.py` | 歌词服务入口，只启动 WebSocket 服务 |
| `lyricserver.py` | 本地 WebSocket 服务（默认 8765），处理播放状态、歌词搜索、选择记录和偏移广播 |
| `lyric_finder.py` | QQ、酷狗、网易云的歌词搜索和下载；普通 LRC 与逐词歌词解析 |
| `qrc_decode.py` | QQ QRC 的纯 Python 解密（GPL-3.0，来自 KevinllBin/qrc-decoder） |
| `selection_store.py` | 歌词选择记录读写（`lyrics/selections.json`） |
| `auto_offset.py` | 可选的自动偏移：yt-dlp、ffmpeg、faster-whisper |
| `requirements-optional.txt` | 自动偏移所需的 Python 包 |

## 启动流程

1. `main.js` 创建主窗口，检查 `127.0.0.1:8765`，没有歌词服务时启动 `main.py --service`。
2. 渲染进程通过 `lyric-bridge.js` 连接歌词服务，歌曲状态由渲染进程发给服务。
3. 选择歌词后，服务返回 `lrc`、`trans` 和可选的 `word_lines`；客户端优先使用逐词行，没有逐词数据时使用普通 LRC。
4. 渲染进程每帧把当前行、翻译、偏移后的进度和逐词状态通过 `lyric:frame` 发给主进程，再转发给桌面歌词窗口。
5. 自动偏移由服务在后台按需执行，结果通过 WebSocket 广播回播放器。

歌词服务只监听 `127.0.0.1`。WebSocket 没有用户鉴权，只允许本地播放器页面、旧扩展和本地 HTTP 来源连接；不要把 8765 端口暴露到公网。

## 歌单与播放列表

- 每首歌的行尾按钮：加入播放列表、添加到歌单、重命名歌曲、打开原视频、从歌单移除。前三个按钮会阻止行点击，不会顺带开始播放。
- 每个歌单右侧的「⋯」按钮打开歌单操作菜单：播放歌单（用该歌单的歌曲替换并开始播放当前播放列表）、加入播放列表（整张歌单的歌曲追加到当前播放列表并按 CID 去重）、添加到歌单（选择其它歌单并批量追加）、重命名歌单（检查重名和空名称）、删除歌单（确认后删除；删除当前歌单会自动切到相邻歌单，当前播放列表保持独立）。
- 当前歌单标题栏右上角有「▶ 播放歌单」快捷按钮，调用同一个播放歌单逻辑；空歌单时按钮禁用。
- 播放列表是 `state.playList`，持久化在 `settings.json` 的 `playList` 字段里，和歌单的 `library.json` 分开。播放条右下角的列表按钮打开同位置浮层，浮层标题显示首数，可以点歌、用每行的删除按钮移除单曲或清空整个列表。当前播放歌曲在浮层里高亮并显示为 ▶，浮层标题栏的定位按钮会把它滚动到中间；在正在播放页也能打开浮层。切换左侧歌单只改变正在浏览的列表，不会替换播放列表；在歌单里点一首不在播放列表里的歌，会用当前歌单重载播放列表。
- 「添加到歌单」只显示当前歌单之外的目标，按 CID 去重，添加的歌曲追加到目标歌单末尾。重命名修改当前歌单里的显示名称，并同步更新播放列表、随机队列和正在播放栏中 CID 相同的歌曲。
- 「刷新来源」只对保存了 `source` 的歌单显示。刷新会保留原歌单标题和来源，按来源中的视频顺序重建歌曲：已有 BVID 直接复用旧歌曲记录（因此保留改名和分P），只解析新增 BVID；单个视频失败会跳过并提示，若一个可用视频都没有则保留原歌单。来源里的视频被删除后，刷新会把对应歌曲移出歌单。网络不可用时不会修改原歌单。
- 需要联网的刷新请求走 `bili:refresh-playlist`，实现在 `playlist-refresh.js`；来源校验和合并逻辑有离线单元测试 `tests/js/playlist-refresh.test.cjs`。
- 播放条左侧只保留封面，标题左对齐、单行省略，放在进度条上方；上一首/播放/下一首按钮在标题和进度条右侧。设置页的导航是「播放器 / 样式 / 快捷键」，默认打开「播放器」；歌词数据已移出设置，成为顶栏上的独立页面 `lyricsDataPage`，入口图标 `btnOpenLyricsData` 在设置齿轮左边；明暗主题切换、预览背景的「跟随主题」按钮、歌词数据里的当前播放块都已移除，退出程序快捷键也不再注册。样式「位置」第一行是「锁定歌词」；歌词行设置只保留「双句显示」，开启后每两句一组，两句同字号、同颜色、都带翻译、左上右下排布，唱完两句才换下两句，设置预览同步更新。「下一行」颜色设置已取消，双句统一使用当前行颜色和已播放颜色。播放器的「关闭后退出」默认勾选；取消后主窗口的 `close` 事件会被拦截并调用 `hide()`，应用继续在托盘运行，托盘左键、托盘菜单「显示主窗口」或双击托盘可以恢复窗口；托盘菜单的「退出」、`before-quit` 和强制退出不受这个设置影响。「偏移步长」也在这个分类里，默认 100 ms，范围 10–1000；`offsetInput` 的 `step` 和偏移输入框上下键的每次调整量会随配置更新（`config:changed` 时立即生效）。「版本更新」卡片显示 `app.getVersion()`，包含「自动检查」勾选（`check_updates`，默认关闭）和「检查更新」按钮，不再提供可编辑的更新源输入。更新源由主进程常量 `UPDATE_FEED_URL` 内置（可用环境变量 `DAFEIYU_UPDATE_FEED_URL` 覆盖），为 JSON 清单（`version` 必填，下载地址用 `url` 或 `html_url`，可选 `notes`）；未内置时检查直接返回未配置且不联网。可通过 `app:check-update` IPC 查询，启动时只有开启自动检查才静默查询，发现新版本只弹提示并可打开下载页，不会自动下载安装，也不会改动本地数据（检查只读版本清单）。样式 → 位置的锁定歌词、四个位置预设、边距、宽度在点击/输入后立即调用 `config:save` 应用（`applyPositionLive` 只提交位置相关字段，底稿取主进程当前配置，避免顺带保存其它未保存的编辑；`positionLiveSeq` 防止旧请求覆盖新结果），其它样式仍需点保存。重启恢复上次播放：`state.settings.lastSong` 保存上次播放的完整歌曲对象，`lastPosition` 保存秒数，随 `player/data/settings.json` 落盘；歌曲切换时先归零再由实际进度更新，播放中约每 5 秒、`pause`、`seeked` 以及 `beforeunload` 都会保存（退出时直接发 IPC 写盘）。启动初始化末尾异步调用 `restoreLastPlayback()`，用 `Player.load(song, { autoplay: false, startAt })` 在不自动播放的情况下加载歌曲并等待元数据后定位到上次进度，点播放即可继续；原歌曲不在播放列表时补回队首。恢复期间用 `restoringPlayback` 避免加载中的 `pause` 事件把保存的进度覆盖成 0。快捷键输入框是只读的：focus 时记录原值并显示提示，keydown 用 `event.code` 映射字母、数字、方向键和 Space，必须带 ctrl / alt / shift 中的一个；Esc 恢复原值、Backspace/Delete 或每项右侧的「恢复默认」按钮恢复该项默认值、重复组合会被拒绝，普通 Tab/Shift+Tab 允许移动焦点并由 blur 恢复原值；录制后仍点保存，由主进程统一注册。`lrc.js` 的 `cleanKeyword` 去掉 `「」『』“”‘’"` 时替换为空格，避免引号两边的词粘连。
- 设置未保存提示：`SettingsPage.isDirty()` 会先 `readForm()` 再用键名排序后的规范 JSON 比较 `S.current` 与 `S.saved`。`app.js` 的 `confirmLeaveSettings(action)` 在返回、取消、Esc、点击设置图标或切到歌词数据页前检查，有改动就弹「有未保存的设置」，可选继续编辑或不保存并离开；位置实时保存（`applyPositionLive`）成功后更新的 `S.saved` 不会把其它未保存的编辑算作已保存。歌词数据页由 `setPage("lyricsData")` 控制，`openLyricsData` 调用 `SettingsPage.openLyricsData()` 刷新列表，返回按钮 `btnLyricDataBack` 回到进入前的页面（主页或正在播放页）；设置页与歌词数据页互不从属。
- 歌词搜索关键词标签：正在播放页 `.lyric-search-block` 内，`label[for="lyricSearchInput"]` 显示「搜索关键词」，位于输入框和「搜索/重置」按钮这一行的上方；输入框仍在 `lyrics.js` 中通过 `#lyricSearchInput` 读写。
- 一轮不重复：设置 → 播放器的 `cfgRoundNoRepeat` 控制 `config.json` 的 `round_no_repeat`，默认开启。`app.js` 读取配置到 `state.roundNoRepeat`，`song` 回调把当前 CID 加入 `state.shufflePlayed`；`playNext` 在随机模式下从 `queuePos + 1` 开始循环查找第一个本轮未播过的歌，手跳到已播过的歌后也会绕回并取未播过的；全部播完后清空 `shufflePlayed`，重新洗牌并从非当前歌曲开始新一轮。`rebuildQueue` 在开启时会保留已有 `shuffleQueue` 顺序、移除失效歌曲并把新歌追加洗牌，不再整队重排。关闭时 `playNext` 从 `baseSongs` 独立随机抽取，允许重复。单曲循环的自动下一首仍直接重播当前歌。
- 全局偏移：设置 → 播放器的 `cfgGlobalOffset` 控制 `config.json` 的 `global_offset`，默认 0，范围 -5000～5000 ms，叠加在单曲 `offset` 之上。`lyrics.js` 的 `effectiveOffset()` 返回两者之和，`frame()`、`sync()` 和点击歌词行定位都使用它；主歌词、逐词进度与桌面歌词都会同步变化。`config:changed` 时会立即调用 `applyGlobalOffset()` 并重新 `sync()`；正数让歌词提前，负数延后，单曲偏移输入框和选择记录仍只显示/保存单曲自己的值。
- 歌词选择记录导出 / 导入：独立歌词数据页的「导出选择记录」「导入选择记录」按钮调用主进程 `lyrics:save-selections` / `lyrics:pick-selections` 选择文件（最多 5 MB）。导出为 `{format:"dafeiyu-lyric-selections",version:1,exportedAt,records:[...]}`，只导出 qq/kugou/netease 在线记录，字段白名单不含 `legacy`、本机路径、更新时间或歌词正文；本地来源记录跳过。导入在渲染端解析信封、`records`/`selections` 数组或 `cid:...` 映射，再经 `LyricBridge.importSelections` 发给歌词服务 `import_selections`。`selection_store.import_records` 在锁内清洗来源（QQMusic/KG/163 等归一）、校验 CID/歌名/songMid、丢弃本地路径类字段、限制偏移范围，并按 CID 去重：本地已有的跳过且不覆盖，同一文件内重复的只取第一条，无效条目计数；返回 `selections_imported` 和新增/已存在/重复/无效统计，界面显示在状态栏并刷新表格、必要时刷新当前歌词。
- 共享种子更新合并：`player/selection-seed.js` 的 `mergeSeedSelections` 以 CID 为键，本地已有优先，`applied` 中的 CID 不再补回（尊重用户删除），只加入新的种子 CID；新装的 `fresh` 模式复制所有种子。`main.js` 的 `seedDefaultSelections` 读取 `default-selections.json`、`default-selections-baseline.json`（早先随包提供的旧 CID）和 `lyrics/seed-state.json`（已提供 CID 清单）：旧用户第一次运行以 baseline 作为已提供集合，保留本地记录且不复活旧删除；后续更新只补真正新增的 CID。当前共享种子 88 条，baseline 57 条。
- 本地音频音源：`local-import.js` 的 `localSongFromPath`、`parseM3uLocalPlaylist`、`resolveRelativeLocalSongs` 负责本地歌曲与 M3U/M3U8 解析；支持 MP3/FLAC/WAV/M4A/AAC/OGG/OPUS/WEBM/WMA/APE/AIFF 等扩展名，跳过网络 URL、不存在和非音频文件，`#EXTINF` 可提供「歌手 - 歌名」，本地歌曲 `kind: "local"`、`cid: "local-<sha1(path|size)>"`、`bvid: ""`，保存绝对 `path`、`fileName`、`fileSize`。主进程 `playlists:import` 支持 `.json`/`.m3u`/`.m3u8` 并对 JSON 本地相对路径做解析；渲染进程 `normalizeImportedSong`、`uniqueSongs`、`restoreLastPlayback`、歌曲行操作和 `updateNowPlaying` 已区分本地/B 站歌曲，本地行不显示打开原视频，本地文件歌曲的歌词自动偏移被禁用（歌词搜索、本地 LRC 上传和手动偏移仍可用）。`player.js` 对本地歌曲调用 `window.desktop.localAudioUrl(cid, path)`；主进程 `audio:local-url` 把路径登记到 `localAudioRegistry` 后返回 `/local-audio?cid=...`，本地 HTTP 音频服务按登记表读取文件并支持 HEAD、单段 Range（206/416）和流式响应；未登记的 CID 返回 404，不接受 URL 直接传路径。旧的 B 站 `cid/bvid` 逻辑保持不变。当前上传/导入只读取文件路径与 `#EXTINF`，不解析 ID3/FLAC 标签或内嵌封面，歌单导出仍写应用 JSON（未提供 M3U8 导出）。
- 本地歌单文件夹入口：侧栏 `btnImportLocalFolder` 调用 `window.desktop.importLocalFolder()`（主进程 `playlists:import-folder`），弹出目录选择框后用 `local-import.js` 的 `scanLocalAudioFolder` 递归扫描音频文件（跳过以 `.` 开头的隐藏项、符号链接和非音频文件，最多 5000 首），生成一个以文件夹命名的本地歌单；渲染端 `handleImportLocalFolder` / `applyImportLocalFolderResult` 新建歌单、设为当前歌单、保存歌单和设置并提示导入数量，不弹追加/替换确认，因为只会新建一张歌单。与文件级导入（JSON/M3U/M3U8，每份文件可包含多首歌）并存。
- B 站视频标题/简介/标签关键词：`renderer/bili-keyword.js`（UMD，浏览器和 Node 都可加载）导出 `extractSongInfo(song, meta, selection)`、`parseSelectionLabel(input)`。`extractSongInfo` 输入 `{name, singer}` 视频标题/UP 主、可选 `meta`（`{title, desc, owner, tags}`）和已有歌词选择记录 `selection`，返回 `{title, artist, artists, aliases, queries}`；`queries` 按优先级最多 10 条。标题规则：`「」『』` 内标题优先；中文弯引号 `“”` 只作为弱候选；`《》` 中等优先，避免 B 站标题里的描述性中文引号抢占真正歌名；` ` 内假名候选优先于中文/英文译名；括号里的译名和 `Official Music Video`、`VOCALOID ver.`、`produced by ...`、`Remix`、`Explicit` 等版本说明不抢主标题；`feat.` 内容取作歌手；`A - B` 通常 A 是歌手、B 是标题，`A / B` 通常 A 是标题、B 是歌手；`Dance Lesson` 等说明会被过滤；引号前最近的人名、`【Silent Siren】`/`【初音ミク/SHIKI】`/`【wotaku】` 等演出者、`feat.` 后的艺人作为歌手候选；UP 主名称只在较可信时进入候选。简介解析 `作词/作詞/作曲/编曲/演唱/原唱/歌手/歌/Vocal/Singer/Artist/Arrangement/Producing/Produced by/Words&Music/Music/Lyrics` 等角色，`歌/演唱/歌手/Vocal` 优先于作词/作曲等；取角色后的值并去掉 URLs、@handle，括号别名放在主艺人之后（`CV：` 等前缀会清理）；独立的「歌名 (译名) - 歌手(译名)」行只接受不含冒号的短行。标签处理：去掉 `发现《...》` 外壳并记录为 `auto`；同名自动标签与手动标签并存时保留手动标签；`auto` 标签只在视频标题本身是纯中文/噪声标题且标签含假名时以较高权重参与主标题，其他情况不覆盖视频标题，而是把标签里的歌名加入 `aliases`/后备查询；过滤 `MV/字幕/日语/完整版/歌单/BGM/推荐/分享/路上` 等泛用标签；含空格的标签不抢主标题；视频标题来源的候选有额外基础加分，简介标题分和标签相似加分低于标题；视频标题横杠前的歌手段会作为已知歌手、不参与标签歌名竞争；视频标题已有假名标题或只有干净拉丁标题（如 `No.1`、`Primastella`、`Lucky Strike`）时不用标签覆盖；纯汉字标签需与现有标题相似度 ≥0.6 才采用（如 `愛言葉` 修正 `愛言叶`）；标签里的演出者（如 `結束バンド`、`トゲナシトゲアリ`）进入歌手候选。`cleanFragment` 会先取出括号内的 `feat.`、循环去掉嵌套括号并清掉孤立括号，保留 `!!` 等标题末尾标点。`lrc.js` 的 `buildKeyword` 在没有明确简介 `歌名` 字段时改用 `extractSongInfo(s, meta, null).queries[0]`；简介有明确字段或新提取器已给出歌手时不再执行旧的“删掉 UP 主名”步骤，避免官方频道本人就是歌手时被删掉。`lyrics.js` 的 `fetchMetaKeyword` 已把 `biliResolve` 返回的 `desc` 与 `tags` 一起传入。主进程 `apiResolve` 并行拉取 `/x/tag/archive/tags`（1500ms 超时、一次请求；非 0 或异常时用 `/x/web-interface/view/detail` 的 `Tags` 兜底，2500ms 超时），标签缓存成功 30 分钟/失败 5 分钟；实测首曲约 0.1～0.4 秒，命中缓存约 0.1ms。`aliases` 同时包含视频标题里的中文/英文译名和括号译名、`发现《...》` 中的原名以及其它标题候选；`queries` 会生成原名和译名两套组合（原名优先），例如 `マリーゴールド 爱缪` 与 `金盏花 爱缪` 同时在候选里。`selection` 传入现有歌词选择记录时，会把 `label` 按 QQ 的 `歌名 / 歌手` 和酷狗/网易云的 `歌名 - 歌手` 解析后作为第一条查询。`tests/js/bili-keyword.test.cjs` 包含原有规则样例、简介/标签样例，以及用户反馈后新增的 7 类回归场景（`Lucky Strike`、`与你同行`、`ふわり`、`さよなら`、`まってるよ`、`No.1`、`星座になれたら`、自动标签覆盖、嵌套括号等），均通过。限制：标题、简介、标签里完全没有日文原题时无法凭空还原；历史 `label` 错误、翻唱、Live、混音版本仍需人工审核。
- 本地歌词上传：`btnLyricUpload` 与 `btnLyricRefresh` 并排。Electron 主进程用文件选择框读取 `.lrc`/`.txt`（按 BOM、UTF-8、GB18030 兼容解码），通过 `save_local_lyric` 发给歌词服务；服务把文本保存到 `lyrics/local/local-<cid>.lrc`，写入 `source: "local"`、`local_file` 字段的选择记录。`lyricserver.py` 的 `get_selection` 会直接读取这个文件，设置页把来源显示为「本地」，手动偏移和自动偏移都可用。自动偏移对本地记录直接读取 LRC 的时间轴，再按记录的 `bvid`/`cid` 下载同一 B 站视频的音频；本地歌词不需要在线歌词平台（QQ/酷狗/网易云）的 `songMid`。清除歌词或在「歌词数据」删除记录时会同时删除对应的本地文件。
- 「歌词数据」页的搜索框会按歌名、歌手、BV 号、CID、歌词来源 ID、来源名称、标签和更新时间筛选记录，支持空格分隔多个关键词；筛选只影响表格显示，不会改变记录或删除范围。表格默认按歌名 `Intl.Collator("zh-Hans-CN")` 正排序，`S.sortField` 在 `name` / `time` 之间切换（时间按 `updated_at` 字符串），`S.sortDir` 在 `asc` / `desc` 间切换；排序和筛选后保留仍可见行的勾选状态。表头新增「更新时间」列。勾选记录后点「下载歌词」会逐条通过 `LyricBridge.getSelection` 取歌词（本地记录读本地 LRC），收集 `.lrc` 和可选的 `.trans.lrc`，再调用主进程 `lyrics:export-files` 弹出文件夹选择框保存：写入 UTF-8、文件名清洗非法字符、同名或已存在时自动加序号不覆盖；歌词原始时间不应用播放器偏移。`downloadSelectedLyrics` 会逐条记录读取失败原因，读取期间禁用删除和下载按钮。

## 逐词歌词

- 网易云从 `/api/song/lyric/v1` 的 `yrc` 字段读取 YRC，格式是 `[行起点,行时长](词起点,词时长,0)词`。
- 酷狗通过歌词下载接口的 `fmt=krc` 获取 KRC，进行固定的 XOR 和 zlib 解压后解析 `<词偏移,词时长,0>词`。
- QQ 音乐先通过歌曲详情接口把 `songmid` 换成数字 id，再用 `lyric_download.fcg` 下载 QRC，由 `qrc_decode.py` 解密后解析 `词(词起点,词时长)`。
- 服务端返回 `word_lines: [{ t, end, text, words: [{ text, t, end }] }]`。`selection` 消息总是尽量带上逐词数据；`fetch_lyric` 只有在请求里带 `with_words` 时才获取，避免拖慢歌词候选预览。
- 主歌词面板和桌面歌词窗口都只在词拼接结果与当前行文字完全一致时启用逐词显示；普通 LRC 和增强 LRC 继续走原有高亮逻辑。
- 逐词数据在服务端内存缓存 10 分钟；缓存只存在当前进程内，不写入磁盘。

## 配置与数据

源码运行时，下面这些文件位于仓库根目录或 `player/data/`。安装版和便携版使用 `%APPDATA%\大肥鱼播放器\` 下的相同结构（`config.json`、`data/library.json`、`lyrics/selections.json`、`logs/`）。

- `config.json`：桌面歌词样式、位置、锁定状态、快捷键。文件缺失时使用内置默认值；保存设置后会写回当前数据目录。
- `player/data/library.json`：本地歌单。
- `player/data/settings.json`：音量、播放模式、上次选择的歌单和当前播放列表。
- `lyrics/selections.json`：歌词选择记录与偏移。
- `lyrics/local/`：用户上传的本地 LRC 文件（`local-<cid>.lrc`）。这些文件属于本机数据，不进入版本库。
- `logs/`：歌词服务和自动偏移日志。

这些运行文件已在仓库的 `.gitignore` 中排除。项目不附带个人歌单或浏览器配置；首次运行且本地没有 `library.json` 时，会从 `default-library.json` 载入「默认歌单」作为新用户的初始内容。首次运行且本地没有 `lyrics/selections.json` 时，会把 `default-selections.json` 复制为本地选择记录；已有本地记录不会被覆盖。首次启动的写入由 `main.js` 完成，种子记录只保留 CID、歌词来源 ID、偏移等可移植字段，不含歌词正文、本机路径或更新时间。

桌面歌词的字体默认使用 Windows 自带的微软雅黑；可以设置环境变量或在设置页选择其他已安装字体。

## 调试

```powershell
cd player
npm start -- --remote-debugging-port=9333 --mute-audio
# 主进程 inspect 端口可选：--inspect=9334
```

页面和桌面歌词窗口会出现在 `http://127.0.0.1:9333/json` 的调试目标里。当前仓库不包含依赖个人歌单的端到端测试脚本；不依赖个人数据的离线单元测试在根目录 `tests/`，运行方法见根目录 README。手动测试请使用自己的歌单，测试前备份 `player/data/library.json`、`lyrics/selections.json` 和 `config.json`，避免把个人数据提交到版本库。

## 许可

Electron 端和根目录 Python 服务以 GPL-3.0-only 发布，见根目录 [LICENSE](../LICENSE)。

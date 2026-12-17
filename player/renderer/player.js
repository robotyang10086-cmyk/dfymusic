/* 音频播放器：只负责加载当前曲目和转发 audio 事件；
 * 队列、播放模式由 app.js 管理，点歌时按 cid 定位，不依赖行号。
 */
(function () {
  window.Player = {
    audio: null,
    current: null,
    loadToken: 0,
    callbacks: {},

    init(callbacks) {
      this.audio = document.getElementById("audio");
      this.callbacks = callbacks || {};
      const a = this.audio;

      a.addEventListener("playing", () => this.emit("playing", true));
      a.addEventListener("play", () => this.emit("playing", true));
      a.addEventListener("pause", () => this.emit("playing", false));
      a.addEventListener("ended", () => this.emit("ended"));
      a.addEventListener("durationchange", () => this.emit("duration", a.duration));
      a.addEventListener("error", () => {
        if (!this.current || !a.getAttribute("src")) return;
        const code = a.error ? a.error.code : 0;
        this.emit(
          "error",
          "音频加载失败（错误码 " + code + "），可能是音频地址失效或视频不可用"
        );
      });
    },

    emit(name, data) {
      const fn = this.callbacks[name];
      if (typeof fn === "function") {
        try {
          fn(data);
        } catch (err) {
          console.error("player callback error", err);
        }
      }
    },

    async load(song, options) {
      if (!song) return;
      const opts = options && typeof options === "object" ? options : {};
      const autoplay = opts.autoplay !== false;
      const startAt = Math.max(0, Number(opts.startAt) || 0);
      const token = ++this.loadToken;
      this.current = song;
      const audio = this.audio;

      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      this.emit("song", song);
      this.emit("playing", false);

      let url = "";
      try {
        if (song.kind === "local") {
          url = await window.desktop.localAudioUrl(song.cid, song.path);
        } else {
          url = await window.desktop.audioUrl(song.cid, song.bvid);
        }
      } catch (err) {
        if (token === this.loadToken) {
          this.emit("error", "获取音频地址失败：" + String((err && err.message) || err));
        }
        return;
      }
      if (token !== this.loadToken) return;

      audio.src = url;
      audio.load();
      if (!autoplay) {
        if (startAt > 0) {
          const applyStart = () => {
            try {
              const duration = Number(audio.duration);
              const target =
                Number.isFinite(duration) && duration > 0
                  ? Math.min(startAt, Math.max(0, duration - 0.25))
                  : startAt;
              audio.currentTime = target;
            } catch (err) {
              /* 无法定位时从头开始，不影响已加载的歌曲 */
            }
          };
          if (audio.readyState >= 1) {
            applyStart();
          } else {
            await new Promise((resolve) => {
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                audio.removeEventListener("loadedmetadata", finish);
                audio.removeEventListener("error", finish);
                clearTimeout(timer);
                resolve();
              };
              const timer = setTimeout(finish, 4000);
              audio.addEventListener("loadedmetadata", finish);
              audio.addEventListener("error", finish);
            });
            if (token !== this.loadToken) return;
            applyStart();
          }
        }
        return;
      }
      try {
        await audio.play();
      } catch (err) {
        if (token === this.loadToken && err && err.name !== "AbortError") {
          this.emit("error", "播放失败：" + String(err.message || err.name));
        }
      }
    },

    replay() {
      if (!this.current || !this.audio) return;
      this.audio.currentTime = 0;
      const p = this.audio.play();
      if (p && p.catch) {
        p.catch((err) => {
          if (err && err.name !== "AbortError") {
            this.emit("error", "播放失败：" + String(err.message || err.name));
          }
        });
      }
    },

    toggle() {
      if (!this.current || !this.audio) return false;
      if (this.audio.paused) {
        const p = this.audio.play();
        if (p && p.catch) {
          p.catch((err) => {
            if (err && err.name !== "AbortError") {
              this.emit("error", "播放失败：" + String(err.message || err.name));
            }
          });
        }
      } else {
        this.audio.pause();
      }
      return true;
    },

    stop() {
      this.loadToken++;
      this.current = null;
      if (this.audio) {
        this.audio.pause();
        this.audio.removeAttribute("src");
        this.audio.load();
      }
    },
  };
})();

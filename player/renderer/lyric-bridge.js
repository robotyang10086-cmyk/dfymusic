/* 与 Python 桌面歌词后端（ws://127.0.0.1:8765/lyric）通信的客户端 */
(function () {
  // 请求类型 -> 期望的回复类型；旧版本服务端个别回复不带 nonce 时按类型兜底配对
  const REPLY_TYPES = {
    search: "search_result",
    fetch_lyric: "lyric_data",
    get_selection: "selection",
    get_offset: "offset",
    save_mapping: "save_done",
    save_local_lyric: "local_lyric_done",
    clear_lyric: "clear_done",
    recalc_offset: "offset_result",
    list_selections: "selections",
  update_selection: "selection_updated",
  delete_selections: "selection_deleted",
  import_selections: "selections_imported",
  };

  class LyricBridge {
    constructor(port) {
      this.port = port || 8765;
      this.ws = null;
      this.status = "disconnected"; // disconnected | connecting | connected
      this.listeners = { message: [], status: [] };
      this.pending = new Map();
      this.seq = 0;
      this.connectTimer = null;
    }

    on(event, cb) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(cb);
      return this;
    }

    emit(event, data) {
      for (const cb of this.listeners[event] || []) {
        try {
          cb(data);
        } catch (err) {
          console.error("bridge listener error", err);
        }
      }
    }

    setStatus(status) {
      if (this.status === status) return;
      this.status = status;
      this.emit("status", status);
    }

    isOpen() {
      return !!this.ws && this.ws.readyState === 1;
    }

    connect() {
      if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
      let ws;
      try {
        ws = new WebSocket("ws://127.0.0.1:" + this.port + "/lyric");
      } catch (err) {
        this.scheduleReconnect();
        return;
      }
      this.ws = ws;
      this.setStatus("connecting");

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.setStatus("connected");
      };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.rejectPending("连接已断开");
        this.setStatus("disconnected");
        this.scheduleReconnect();
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch (err) {
          /* 忽略 */
        }
      };
      ws.onmessage = (ev) => {
        let msg = null;
        try {
          msg = JSON.parse(ev.data);
        } catch (err) {
          return;
        }
        if (!msg || typeof msg !== "object") return;
        if (msg.nonce && this.pending.has(msg.nonce)) {
          const p = this.pending.get(msg.nonce);
          this.pending.delete(msg.nonce);
          clearTimeout(p.timer);
          p.resolve(msg);
        } else if (msg.type) {
          // 没带 nonce 的回复：找最早一个等待这个回复类型的请求
          for (const [nonce, p] of this.pending) {
            if (p.replyType !== msg.type) continue;
            this.pending.delete(nonce);
            clearTimeout(p.timer);
            p.resolve(msg);
            break;
          }
        }
        this.emit("message", msg);
      };
    }

    scheduleReconnect() {
      clearTimeout(this.connectTimer);
      this.connectTimer = setTimeout(() => this.connect(), 2000);
    }

    send(payload) {
      if (!this.isOpen()) return false;
      try {
        this.ws.send(JSON.stringify(payload));
        return true;
      } catch (err) {
        return false;
      }
    }

    request(payload, timeoutMs) {
      return new Promise((resolve, reject) => {
        if (!this.isOpen()) {
          reject(new Error("歌词服务未连接"));
          return;
        }
        const nonce = "p" + ++this.seq + "_" + Date.now();
        const timer = setTimeout(() => {
          if (this.pending.has(nonce)) {
            this.pending.delete(nonce);
            reject(new Error("等待歌词服务回复超时"));
          }
        }, timeoutMs || 15000);
        this.pending.set(nonce, {
          resolve,
          reject,
          timer,
          replyType: REPLY_TYPES[payload.type] || "",
        });
        try {
          this.ws.send(JSON.stringify(Object.assign({}, payload, { nonce })));
        } catch (err) {
          clearTimeout(timer);
          this.pending.delete(nonce);
          reject(err);
        }
      });
    }

    rejectPending(reason) {
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        try {
          p.reject(new Error(reason));
        } catch (err) {
          /* 忽略 */
        }
      }
      this.pending.clear();
    }

    getOffset(song) {
      return this.request(
        { type: "get_offset", cid: String(song.cid), name: song.name || "" },
        6000
      );
    }

    getSelection(song) {
      return this.request(
        {
          type: "get_selection",
          cid: String(song.cid),
          name: song.name || "",
          singer: song.singer || "",
        },
        25000
      );
    }

    search(keyword, song) {
      const msg = { type: "search", q: keyword, source: "all", with_trans: true };
      if (song) {
        msg.name = song.name || "";
        msg.singer = song.singer || "";
      }
      return this.request(msg, 60000);
    }

    fetchLyric(id, name, singer) {
      return this.request(
        { type: "fetch_lyric", id: id, name: name || "", singer: singer || "" },
        25000
      );
    }

    saveMapping(payload) {
      return this.request(
        Object.assign({ type: "save_mapping" }, payload),
        25000
      );
    }

    saveLocalLyric(payload) {
      return this.request(
        Object.assign({ type: "save_local_lyric" }, payload),
        12000
      );
    }

    setOffset(song, offset) {
      return this.send({
        type: "set_offset",
        cid: String(song.cid),
        name: song.name || "",
        offset: offset,
        src: "manual",
      });
    }

    recalcOffset(cid) {
      return this.request({ type: "recalc_offset", cid: String(cid) }, 200000);
    }

    clearLyric(cid) {
      return this.request({ type: "clear_lyric", cid: String(cid) }, 12000);
    }

    listSelections() {
      return this.request({ type: "list_selections" }, 8000);
    }

    updateSelection(key, name, singer) {
      return this.request(
        { type: "update_selection", key: key, name: name, singer: singer || "" },
        8000
      );
    }

  deleteSelections(keys) {
      return this.request(
        { type: "delete_selections", keys: Array.isArray(keys) ? keys : [] },
        8000
    );
  }

  importSelections(records) {
    return this.request(
      { type: "import_selections", records: Array.isArray(records) ? records : [] },
      15000
    );
  }
}

  window.LyricBridge = LyricBridge;
})();

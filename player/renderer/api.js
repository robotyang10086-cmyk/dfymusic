/* 界面通用工具（经典脚本，挂在 window.UI / window.Api） */
(function () {
  window.Api = window.desktop;

  let toastTimer = null;
  let modalState = null;

  function $(id) {
    return document.getElementById(id);
  }

  function clamp(n, a, b) {
    return Math.min(b, Math.max(a, n));
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) return "0:00";
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, "0");
    if (h > 0) return h + ":" + String(m).padStart(2, "0") + ":" + s;
    return m + ":" + s;
  }

  function shuffleCopy(arr) {
    const a = Array.from(arr);
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function toast(message, ms) {
    const el = $("toast");
    if (!el) return;
    el.textContent = String(message || "");
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, ms || 2600);
  }

  function closeModal() {
    const root = $("modalRoot");
    if (!root) return;
    root.hidden = true;
    root.innerHTML = "";
    modalState = null;
    document.removeEventListener("keydown", onModalKey);
  }

  function onModalKey(e) {
    if (e.key === "Escape" && modalState) {
      if (typeof modalState.onEscape === "function") modalState.onEscape();
      else closeModal();
    }
  }

  function openModal(opts) {
    const root = $("modalRoot");
    closeModal();
    const modal = document.createElement("div");
    modal.className = "modal" + (opts.narrow ? " narrow" : "");

    const head = document.createElement("div");
    head.className = "modal-head";
    const title = document.createElement("span");
    title.textContent = opts.title || "";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-btn";
    closeBtn.title = "关闭";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => closeModal());
    head.append(title, closeBtn);

    const body = document.createElement("div");
    body.className = "modal-body";
    if (opts.body instanceof Node) body.appendChild(opts.body);
    else if (typeof opts.body === "string") body.innerHTML = opts.body;

    modal.append(head, body);

    if (Array.isArray(opts.footer) && opts.footer.length) {
      const foot = document.createElement("div");
      foot.className = "modal-foot";
      if (opts.footNote) {
        const note = document.createElement("span");
        note.className = "foot-note";
        note.textContent = opts.footNote;
        foot.appendChild(note);
      }
      for (const item of opts.footer) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = item.className || "btn";
        btn.textContent = item.text || "";
        if (item.disabled) btn.disabled = true;
        if (typeof item.onClick === "function") {
          btn.addEventListener("click", () => item.onClick(closeModal, btn, modal));
        }
        foot.appendChild(btn);
      }
      modal.appendChild(foot);
    }

    root.appendChild(modal);
    root.hidden = false;
    modalState = { close: closeModal, onEscape: opts.onEscape };
    root.onclick = (e) => {
      if (e.target === root) {
        if (typeof opts.onEscape === "function") opts.onEscape();
        else closeModal();
      }
    };
    document.addEventListener("keydown", onModalKey);
    if (typeof opts.onOpen === "function") opts.onOpen({ close: closeModal, modal, body });
    return { close: closeModal, modal, body };
  }

  window.UI = {
    $,
    clamp,
    formatTime,
    shuffleCopy,
    toast,
    openModal,
    closeModal,
  };
})();

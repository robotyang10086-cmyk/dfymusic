/* 桌面歌词样式工具：字体、颜色（经典脚本，挂在 window.LyricStyle） */
(function () {
  const FONT_CHOICES = [
    { label: "微软雅黑 粗体", path: "C:\\Windows\\Fonts\\msyhbd.ttc" },
    { label: "微软雅黑", path: "C:\\Windows\\Fonts\\msyh.ttc" },
    { label: "黑体", path: "C:\\Windows\\Fonts\\simhei.ttf" },
    { label: "等线 粗体", path: "C:\\Windows\\Fonts\\Dengb.ttf" },
    { label: "宋体", path: "C:\\Windows\\Fonts\\simsun.ttc" },
  ];

  const FONT_STYLES = {
    "msyhbd.ttc": { family: '"Microsoft YaHei", "Microsoft YaHei UI", "Noto Sans SC", sans-serif', weight: "700" },
    "msyh.ttc": { family: '"Microsoft YaHei", "Microsoft YaHei UI", "Noto Sans SC", sans-serif', weight: "400" },
    "simhei.ttf": { family: '"SimHei", "Heiti SC", "Microsoft YaHei UI", sans-serif', weight: "400" },
    "dengb.ttf": { family: '"DengXian", "Microsoft YaHei UI", "Noto Sans SC", sans-serif', weight: "700" },
    "simsun.ttc": { family: '"SimSun", "Songti SC", "Microsoft YaHei UI", serif', weight: "400" },
  };

  function fontFor(cfg) {
    const raw = String((cfg && cfg.font_path) || "").toLowerCase().replace(/\//g, "\\");
    const base = raw.split("\\").pop();
    return FONT_STYLES[base] || FONT_STYLES["msyhbd.ttc"];
  }

  function clampByte(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(255, Math.round(n)));
  }

  function rgba(arr, fallback) {
    const c = Array.isArray(arr) && arr.length >= 3 ? arr : fallback || [255, 255, 255, 255];
    const a = c.length > 3 ? clampByte(c[3]) / 255 : 1;
    return "rgba(" + clampByte(c[0]) + "," + clampByte(c[1]) + "," + clampByte(c[2]) + "," + a + ")";
  }

  function hexFromRgba(arr, fallback) {
    const c = Array.isArray(arr) && arr.length >= 3 ? arr : fallback || [255, 255, 255, 255];
    const h = (n) => clampByte(n).toString(16).padStart(2, "0");
    return "#" + h(c[0]) + h(c[1]) + h(c[2]);
  }

  function rgbaFromHex(hex, alpha) {
    const s = String(hex || "").replace("#", "");
    const r = parseInt(s.slice(0, 2), 16);
    const g = parseInt(s.slice(2, 4), 16);
    const b = parseInt(s.slice(4, 6), 16);
    return [
      Number.isFinite(r) ? r : 0,
      Number.isFinite(g) ? g : 0,
      Number.isFinite(b) ? b : 0,
      alpha === undefined ? 255 : clampByte(alpha),
    ];
  }

  window.LyricStyle = { FONT_CHOICES, fontFor, rgba, hexFromRgba, rgbaFromHex };
})();

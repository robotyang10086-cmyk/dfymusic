# -*- coding: utf-8 -*-
"""大肥鱼播放器歌词服务（默认端口 8765，只监听 127.0.0.1）。

桌面歌词窗口、托盘、设置页和快捷键都在 Electron 播放器里；这个进程只负责：
    - 歌词搜索 / 获取（QQ 音乐等）
    - 歌词选择记录 lyrics\\selections.json 的读写
    - 自动偏移（auto_offset.py，按需在后台运行）

原来的 Python 桌面歌词窗口、托盘和设置窗口已经移除。
用法：pythonw main.py [--service] [--ws-port 8765]
"""
import argparse
import ctypes
import json
import os
import sys
import time

import runtime_paths
CONFIG_FILE = runtime_paths.CONFIG_FILE

import lyricserver  # noqa: E402


def _auto_offset_enabled():
    try:
        data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        return bool(data.get("auto_offset", True))
    except (OSError, ValueError):
        return True


def _log(text):
    try:
        runtime_paths.LOGS_DIR.mkdir(parents=True, exist_ok=True)
        with open(runtime_paths.LOGS_DIR / "run.log", "a", encoding="utf-8") as fh:
            fh.write(text)
    except OSError:
        pass


def _process_alive(pid):
    """父进程（Electron）退出后，服务也退出，避免安装/升级时留下后台进程。"""
    pid = int(pid or 0)
    if pid <= 0:
        return True
    if os.name == "nt":
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenProcess.restype = ctypes.c_void_p
        kernel32.GetExitCodeProcess.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ulong)]
        kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
        handle = kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        code = ctypes.c_ulong()
        ok = kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
        kernel32.CloseHandle(handle)
        return bool(ok and code.value == 259)  # STILL_ACTIVE
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def main():
    parser = argparse.ArgumentParser(description="大肥鱼播放器歌词服务")
    parser.add_argument("--service", action="store_true",
                        help="兼容旧启动参数；现在始终只提供歌词服务")
    parser.add_argument("--ws-port", type=int, default=8765, help="本地监听端口")
    parser.add_argument("--parent-pid", type=int, default=0,
                        help="Electron 父进程 PID；父进程退出后自动结束")
    parser.add_argument("--check", action="store_true",
                        help="只检查运行依赖是否可导入，然后退出（打包自检用）")
    args = parser.parse_args()

    if args.check:
        import importlib
        ok = True
        for module in ("lyric_finder", "lyricserver", "selection_store",
                       "auto_offset", "qrc_decode", "faster_whisper"):
            try:
                importlib.import_module(module)
                print(module + ": ok")
            except Exception as exc:
                ok = False
                print(module + ": FAIL " + str(exc))
        return 0 if ok else 1

    try:
        server = lyricserver.LyricServer(args.ws_port).start()
    except OSError as exc:
        _log("service start failed (port %d busy): %s\n" % (args.ws_port, exc))
        return 1
    server.auto_offset_enabled = _auto_offset_enabled()
    try:
        while True:
            time.sleep(1)
            if args.parent_pid and not _process_alive(args.parent_pid):
                break
    except KeyboardInterrupt:
        pass
    finally:
        server.stop()
    return 0


if __name__ == "__main__":
    sys.exit(main())

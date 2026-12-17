# -*- coding: utf-8 -*-
"""Fallback global hotkey watcher for 大肥鱼播放器.

Electron's globalShortcut only works when Windows lets the app register the
combination. Some tools (and the old Python lyric window) never registered
anything; they just polled the key states, so Ctrl+Alt+L still worked there.
This tiny helper does the same polling for combinations that fail to register.
Prints the action name (one per line) whenever a new key press is detected.
"""
import ctypes
import json
import os
import sys
import time
from ctypes import wintypes

user32 = ctypes.windll.user32

VK_CONTROL = 0x11
VK_MENU = 0x12
VK_SHIFT = 0x10

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

VK_MAP = {
    "A": 0x41, "B": 0x42, "C": 0x43, "D": 0x44, "E": 0x45, "F": 0x46, "G": 0x47,
    "H": 0x48, "I": 0x49, "J": 0x4A, "K": 0x4B, "L": 0x4C, "M": 0x4D, "N": 0x4E,
    "O": 0x4F, "P": 0x50, "Q": 0x51, "R": 0x52, "S": 0x53, "T": 0x54, "U": 0x55,
    "V": 0x56, "W": 0x57, "X": 0x58, "Y": 0x59, "Z": 0x5A,
    "0": 0x30, "1": 0x31, "2": 0x32, "3": 0x33, "4": 0x34,
    "5": 0x35, "6": 0x36, "7": 0x37, "8": 0x38, "9": 0x39,
    "LEFT": 0x25, "UP": 0x26, "RIGHT": 0x27, "DOWN": 0x28,
    "SPACE": 0x20, "TAB": 0x09, "ENTER": 0x0D, "ESC": 0x1B,
    "-": 0xBD, "=": 0xBB, "[": 0xDB, "]": 0xDD, ",": 0xBC, ".": 0xBE, "/": 0xBF,
}


def parse_hotkey(text):
    parts = [p.strip() for p in str(text or "").strip().lower().replace("-", "+").split("+") if p.strip()]
    ctrl = any(p in ("ctrl", "control") for p in parts)
    alt = "alt" in parts
    shift = "shift" in parts
    name = next((p for p in parts if p not in ("ctrl", "control", "alt", "shift")), "")
    return ctrl, alt, shift, VK_MAP.get(name.upper(), 0)


def is_down(vk):
    return bool(user32.GetAsyncKeyState(vk) & 0x8000)


def main():
    try:
        arg = sys.argv[1] if len(sys.argv) > 1 else "{}"
        if os.path.exists(arg):
            with open(arg, "r", encoding="utf-8-sig") as fh:
                specs = json.load(fh)
        else:
            specs = json.loads(arg)
    except Exception:
        specs = {}
    parsed = {}
    for name, text in specs.items():
        item = parse_hotkey(text)
        if item[3]:
            parsed[name] = item
    states = {name: False for name in parsed}
    parent_pid = 0
    if len(sys.argv) > 2:
        try:
            parent_pid = int(sys.argv[2])
        except (TypeError, ValueError):
            parent_pid = 0
    tick = 0
    while True:
        time.sleep(0.03)
        tick += 1
        if parent_pid and tick % 30 == 0:
            # 播放器进程已经退出（例如被强制结束）时自己也退出，别留下孤儿进程
            handle = kernel32.OpenProcess(0x1000, False, parent_pid)  # PROCESS_QUERY_LIMITED_INFORMATION
            if not handle:
                break
            kernel32.CloseHandle(handle)
        for name, (ctrl, alt, shift, vk) in parsed.items():
            down = is_down(vk)
            if ctrl:
                down = down and is_down(VK_CONTROL)
            if alt:
                down = down and is_down(VK_MENU)
            if shift:
                down = down and is_down(VK_SHIFT)
            was = states.get(name, False)
            states[name] = down
            if down and not was:
                try:
                    sys.stdout.write(name + "\n")
                    sys.stdout.flush()
                except OSError:
                    return


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass

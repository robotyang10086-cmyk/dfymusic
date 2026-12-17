# -*- coding: utf-8 -*-
"""运行数据目录。

开发时默认放在仓库根目录，和旧布局一致；打包后的后端 exe 通过
BILIMUSIC_DATA_DIR 指向 Electron 的 userData，避免写入只读程序目录或
PyInstaller 的临时解包目录。
"""
import os
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
_ENV_DIR = os.environ.get("BILIMUSIC_DATA_DIR")
_PACKAGED = bool(getattr(sys, "frozen", False))

if _ENV_DIR:
    DATA_DIR = Path(_ENV_DIR).expanduser()
elif _PACKAGED and os.name == "nt":
    DATA_DIR = Path(os.environ.get("APPDATA") or Path.home()) / "大肥鱼播放器"
else:
    DATA_DIR = BASE

LYRICS_DIR = DATA_DIR / "lyrics"
LOGS_DIR = DATA_DIR / "logs"
CONFIG_FILE = DATA_DIR / "config.json"
PLAYER_DATA_DIR = (DATA_DIR / "data") if (_ENV_DIR or _PACKAGED) else (BASE / "player" / "data")

# -*- coding: utf-8 -*-
"""上传本地 LRC：文件名校验、时间标签检查和读取/清理测试。"""
import tempfile
import unittest
from pathlib import Path

import lyric_finder
import selection_store


class LocalLyricTests(unittest.TestCase):
    def test_has_time_accepts_normal_and_enhanced_lrc(self):
        self.assertTrue(lyric_finder.has_time("[00:01.00]第一句\n[00:04.20]第二句"))
        self.assertTrue(lyric_finder.has_time("[00:01.00]<00:00.50>第一句<00:01.00>"))
        self.assertFalse(lyric_finder.has_time("这是一段没有时间标签的歌词"))
        self.assertFalse(lyric_finder.has_time(""))

    def test_local_file_name_cannot_escape_local_directory(self):
        p = selection_store.local_file_path({"local_file": "local-123.lrc"})
        self.assertIsNotNone(p)
        self.assertEqual(p.parent, selection_store.LOCAL_DIR)
        self.assertIsNone(selection_store.local_file_path({"local_file": "../selections.json"}))
        self.assertIsNone(selection_store.local_file_path({"local_file": "sub/evil.lrc"}))
        self.assertIsNone(selection_store.local_file_path({"local_file": "sub\\evil.lrc"}))
        self.assertIsNone(selection_store.local_file_path({}))

    def test_read_and_remove_local_lyric(self):
        old_dir = selection_store.LOCAL_DIR
        with tempfile.TemporaryDirectory() as tmp:
            selection_store.LOCAL_DIR = Path(tmp)
            try:
                rec = {"local_file": "local-1.lrc"}
                path = selection_store.LOCAL_DIR / rec["local_file"]
                path.write_text("\ufeff[00:01.00]你好\n", encoding="utf-8")
                self.assertEqual(selection_store.read_local_lyric(rec), "[00:01.00]你好\n")
                selection_store.remove_local_file(rec)
                self.assertFalse(path.exists())
                self.assertEqual(selection_store.read_local_lyric(rec), "")
            finally:
                selection_store.LOCAL_DIR = old_dir


if __name__ == "__main__":
    unittest.main()

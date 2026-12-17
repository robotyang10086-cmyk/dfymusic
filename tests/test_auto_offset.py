# -*- coding: utf-8 -*-
"""自动偏移的离线单元测试：不下载音频、不加载识别模型。"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import auto_offset  # noqa: E402
import selection_store  # noqa: E402


class LrcAndLanguageTests(unittest.TestCase):
    def test_credit_lines_are_not_lyrics(self):
        self.assertTrue(auto_offset._is_credit("作词：Someone"))
        self.assertTrue(auto_offset._is_credit("Lyrics by: Someone"))
        self.assertFalse(auto_offset._is_credit("I do the same thing"))

    def test_lrc_lines_filters_metadata_and_credits(self):
        text = (
            "[ti:Demo]\n"
            "[00:00.50]词：Someone\n"
            "[00:01.00]Lyrics by: Someone\n"
            "[00:02.00]First sung line\n"
            "[00:04.00]Second sung line\n"
        )
        lines = auto_offset.lrc_lines(text, "Demo")
        self.assertEqual(lines, [(2000, "First sung line"),
                                 (4000, "Second sung line")])

    def test_english_body_ignores_japanese_credit_metadata(self):
        text = (
            "[00:00.00]作词：テスト\n"
            "[00:01.00]I do the same thing I told you that I never would\n"
            "[00:04.00]I told you I'd change even when I knew I never could\n"
        )
        self.assertEqual(auto_offset._pick_lang(text, "Demo"), "en")

    def test_japanese_body_is_detected(self):
        text = (
            "[00:01.00]雨が降った 花が散った\n"
            "[00:04.00]ただ染まった 頬を想った\n"
        )
        self.assertEqual(auto_offset._pick_lang(text, "Demo"), "ja")


class LineMatchingTests(unittest.TestCase):
    def test_exact_and_punctuation_differences_match(self):
        self.assertTrue(auto_offset._line_matches("Hello, world!", "hello world"))

    def test_unrelated_text_does_not_match(self):
        self.assertFalse(auto_offset._line_matches("Completely different words",
                                                   "Hello world"))

    def test_similarity_prefers_matching_prefix(self):
        score = auto_offset._line_similarity(
            "ご覧ください、Hello world", "Hello world")
        self.assertGreater(score, 0.9)


class ToolDiscoveryTests(unittest.TestCase):
    def test_env_override_wins_over_path(self):
        name = "AZUSA_TEST_TEMP_TOOL"
        old = os.environ.get(name)
        with tempfile.TemporaryDirectory() as tmp:
            tool = Path(tmp) / "tool.exe"
            tool.write_bytes(b"")
            os.environ[name] = str(tool)
            try:
                self.assertEqual(auto_offset._find_tool(name, "definitely-not-a-tool"),
                                 str(tool))
            finally:
                if old is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = old

    def test_missing_tool_falls_back_to_default_name(self):
        self.assertEqual(
            auto_offset._find_tool("AZUSA_TEST_NO_SUCH_ENV",
                                   "definitely-not-an-installed-tool"),
            "definitely-not-an-installed-tool")


class LocalLyricOffsetTests(unittest.TestCase):
    def test_local_record_uses_local_text_and_bilibili_audio(self):
        rec = {
            "source": "local",
            "local_file": "local-123.lrc",
            "name": "本地测试",
            "singer": "测试歌手",
            "bvid": "BV1i54y1B7Fd",
            "cid": "123",
        }
        with mock.patch.object(
            selection_store, "read_local_lyric", return_value="[00:01.00]本地歌词\n"
        ) as read, mock.patch.object(
            auto_offset, "_offset_from_lyrics", return_value=-321
        ) as offset:
            self.assertEqual(auto_offset.compute_for_rec(rec), -321)
            read.assert_called_once_with(rec)
            offset.assert_called_once_with(
                "本地测试", "测试歌手", "[00:01.00]本地歌词\n",
                bvid="BV1i54y1B7Fd", cid="123",
            )

    def test_missing_local_file_cannot_auto_offset(self):
        rec = {
            "source": "local",
            "local_file": "missing.lrc",
            "name": "本地测试",
            "bvid": "BV1i54y1B7Fd",
        }
        with mock.patch.object(selection_store, "read_local_lyric", return_value=""):
            self.assertIsNone(auto_offset.compute_for_rec(rec))


class QuietSubprocessTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt", "Windows only")
    def test_ffprobe_call_requests_no_console_window(self):
        with mock.patch.object(auto_offset.subprocess, "run") as run:
            run.return_value = mock.Mock(stdout="12.5\n")
            self.assertEqual(auto_offset.probe_dur("test.m4a"), 12.5)
            kwargs = run.call_args.kwargs
            self.assertTrue(kwargs["creationflags"] & subprocess.CREATE_NO_WINDOW)
            self.assertEqual(kwargs["creationflags"], auto_offset.SUBPROCESS_FLAGS)


if __name__ == "__main__":
    unittest.main()

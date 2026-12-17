# -*- coding: utf-8 -*-
import unittest
from unittest import mock

import lyric_finder


class LyricCacheTests(unittest.TestCase):
    def setUp(self):
        lyric_finder._LYRIC_CACHE.clear()

    def tearDown(self):
        lyric_finder._LYRIC_CACHE.clear()

    def test_valid_lyric_is_reused_from_cache(self):
        with mock.patch.object(
            lyric_finder, "_lyric_raw", return_value=("[00:01.00]第一句\n", "")
        ) as raw, mock.patch.object(
            lyric_finder, "_trans_by_name", return_value=""
        ):
            first = lyric_finder.lyric("qq:testmid", "测试歌", "测试歌手")
            second = lyric_finder.lyric("qq:testmid", "测试歌", "测试歌手")
        self.assertEqual(first, ("[00:01.00]第一句\n", ""))
        self.assertEqual(second, first)
        self.assertEqual(raw.call_count, 1)

    def test_empty_result_is_not_cached(self):
        with mock.patch.object(
            lyric_finder, "_lyric_raw", return_value=("", "")
        ) as raw, mock.patch.object(
            lyric_finder, "_trans_by_name", return_value=""
        ), mock.patch.object(
            lyric_finder, "_lyric_by_name", return_value=("", "")
        ):
            lyric_finder.lyric("qq:testmid", "测试歌", "测试歌手")
            lyric_finder.lyric("qq:testmid", "测试歌", "测试歌手")
        self.assertEqual(raw.call_count, 2)

    def test_qq_lyric_request_uses_wider_timeout(self):
        with mock.patch.object(lyric_finder.urllib.request, "urlopen") as urlopen:
            urlopen.return_value.read.return_value = b"{}"
            lyric_finder.qq_lyric("testmid")
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 10)


if __name__ == "__main__":
    unittest.main()

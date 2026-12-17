# -*- coding: utf-8 -*-
"""逐词歌词解析与歌词相关度排序的离线单元测试。"""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import lyric_finder as lf  # noqa: E402


class WordLyricsTests(unittest.TestCase):
    def test_yrc_absolute_timestamps(self):
        text = (
            '{"t":0,"c":[{"tx":"credit"}]}\n'
            "[1000,1200](1000,300,0)Hello (1300,200,0)world\n"
            "[3000,500](3000,250,0)Again\n"
        )
        lines = lf._parse_word_lrc(
            text, re.compile(r"\((\d+),(\d+),(-?\d+)\)"), relative=False)
        self.assertEqual(len(lines), 2)
        first = lines[0]
        self.assertEqual(first["t"], 1000)
        self.assertEqual(first["text"], "Hello world")
        self.assertEqual([(w["text"], w["t"], w["end"]) for w in first["words"]],
                         [("Hello ", 1000, 1300), ("world", 1300, 1500)])
        self.assertEqual(lines[1]["t"], 3000)

    def test_krc_relative_timestamps(self):
        text = "[500,1000]<0,200,0>Hello <200,300,0>world\n[ti:meta]\n"
        lines = lf._parse_word_lrc(
            text, re.compile(r"<(\d+),(\d+),(-?\d+)>"), relative=True)
        self.assertEqual(len(lines), 1)
        line = lines[0]
        self.assertEqual((line["t"], line["text"]), (500, "Hello world"))
        self.assertEqual([(w["t"], w["end"]) for w in line["words"]],
                         [(500, 700), (700, 1000)])

    def test_qrc_suffix_timestamps(self):
        text = "[2000,900]Hello(2000,300) world(2300,400)\n"
        lines = lf._parse_qrc_lrc(text)
        self.assertEqual(len(lines), 1)
        line = lines[0]
        self.assertEqual(line["text"], "Hello world")
        self.assertEqual([(w["t"], w["end"]) for w in line["words"]],
                         [(2000, 2300), (2300, 2700)])

    def test_qrc_xml_multiline_attribute_is_preserved(self):
        xml = (
            '<QrcInfos><LyricInfo><Lyric_1 LyricType="1" '
            'LyricContent="[0,500]A(0,100)&#10;[500,500]B(500,100)" />'
            "</LyricInfo></QrcInfos>"
        )
        content = lf._qrc_content(xml)
        self.assertIn("\n", content)
        self.assertEqual(len(lf._parse_qrc_lrc(content)), 2)

    def test_zero_duration_uses_next_word_start(self):
        line = lf._make_word_line(
            1000, 1000, [("A", 1000, 0), ("B", 1300, 100)])
        self.assertEqual(line["words"][0]["end"], 1300)
        self.assertEqual(line["words"][1]["end"], 1400)

    def test_line_text_is_rebuilt_from_words(self):
        line = lf._make_word_line(
            1000, 2000, [("  ", 1000, 0), (" front", 1000, 300),
                         (" back ", 1300, 300)])
        self.assertEqual(line["text"], "front back")
        self.assertEqual(line["text"], "".join(w["text"] for w in line["words"]))


class RankingTests(unittest.TestCase):
    def test_exact_song_name_beats_partial_title(self):
        hits = [
            {"name": "STAY (Cover)", "singer": "Someone", "source": "qq"},
            {"name": "Stay With Me", "singer": "Another", "source": "qq"},
            {"name": "STAY", "singer": "The Kid LAROI/Justin Bieber", "source": "kugou"},
        ]
        ranked = lf.rank_hits(hits, "STAY", "STAY", "The Kid LAROI/Justin Bieber")
        self.assertEqual(ranked[0]["name"], "STAY")

    def test_equal_scores_keep_source_priority(self):
        hits = [
            {"name": "Same", "singer": "Singer", "source": "netease"},
            {"name": "Same", "singer": "Singer", "source": "qq"},
            {"name": "Same", "singer": "Singer", "source": "kugou"},
        ]
        ranked = lf.rank_hits(hits, "Same", "Same", "Singer")
        self.assertEqual([h["source"] for h in ranked],
                         ["qq", "kugou", "netease"])

    def test_source_id_normalization(self):
        self.assertEqual(lf.normalize_source("kg"), "kugou")
        self.assertEqual(lf.song_id("kugou", "abc"), "kg:abc")
        self.assertEqual(lf.song_id("qq", "mid"), "qq:mid")
        self.assertEqual(lf.song_id("netease", "123"), "123")
        self.assertEqual(lf.song_id("netease", "netease:123"), "123")


if __name__ == "__main__":
    unittest.main()

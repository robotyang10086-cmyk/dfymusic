# -*- coding: utf-8 -*-
"""新用户默认歌单种子数据的离线检查。"""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEED = ROOT / "player" / "default-library.json"


class DefaultLibraryTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(SEED.read_text(encoding="utf-8"))

    def test_seed_has_a_single_default_playlist(self):
        self.assertEqual(self.data.get("version"), 1)
        favorites = self.data.get("favorites")
        self.assertIsInstance(favorites, list)
        self.assertEqual(len(favorites), 1)
        self.assertEqual(favorites[0].get("title"), "默认歌单")
        self.assertIsNone(favorites[0].get("source"))

    def test_default_playlist_contains_only_curated_tracks(self):
        songs = self.data["favorites"][0]["songs"]
        self.assertEqual(len(songs), 7)
        cids = [str(song.get("cid") or "") for song in songs]
        self.assertEqual(len(cids), len(set(cids)), "CID 不应重复")
        for song in songs:
            self.assertRegex(str(song.get("cid")), r"^\d+$")
            self.assertRegex(str(song.get("bvid")), r"^BV[0-9A-Za-z]+$")
            self.assertTrue(str(song.get("name") or "").strip())
        bvids = {song["bvid"] for song in songs}
        for bvid in (
            "BV17h411u7sb",  # YOASOBI アイドル
            "BV1Ph411C7S5",  # YOASOBI 夜に駆ける
            "BV1Yr4y1P73q",  # YOASOBI 群青
            "BV1mv4y1H79m",  # 绿黄色社会 Mela!
            "BV1dW41137on",  # ヨルシカ ただ君に晴れ
            "BV164411D7vc",  # 米津玄師 Lemon
            "BV1Px411L7Ji",  # 阿肆 x 郭采洁 世界上的另一个我
        ):
            self.assertIn(bvid, bvids, bvid)


if __name__ == "__main__":
    unittest.main()

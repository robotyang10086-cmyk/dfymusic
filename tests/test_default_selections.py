# -*- coding: utf-8 -*-
"""随项目发布的共享歌词选择记录：只含可移植字段，按 cid 匹配。"""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEED = ROOT / "player" / "default-selections.json"
ALLOWED_FIELDS = {
    "cid", "bvid", "name", "singer", "source", "songMid", "label",
    "offset", "offset_src", "disabled", "has_lrc", "has_trans",
}


class DefaultSelectionsTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(SEED.read_text(encoding="utf-8"))

    def test_all_records_are_cid_keyed_and_have_lyric_identity(self):
        self.assertGreaterEqual(len(self.data), 50)
        cids = set()
        for key, rec in self.data.items():
            self.assertTrue(key.startswith("cid:"), key)
            self.assertTrue(rec.get("cid"), key)
            self.assertEqual(key, "cid:" + str(rec["cid"]))
            cids.add(str(rec["cid"]))
            self.assertRegex(str(rec.get("bvid") or ""), r"^BV[0-9A-Za-z]+$")
            self.assertTrue(str(rec.get("name") or "").strip())
            self.assertIn(rec.get("source"), ("qq", "kugou", "netease"))
            self.assertTrue(str(rec.get("songMid") or "").strip())
            self.assertIsInstance(rec.get("offset"), int)
            self.assertIn(rec.get("offset_src"), ("manual", "auto"))
            self.assertFalse(rec.get("disabled"))
            self.assertTrue(rec.get("has_lrc"))
        self.assertEqual(len(cids), len(self.data))

    def test_records_do_not_carry_local_or_timestamp_fields(self):
        for key, rec in self.data.items():
            self.assertEqual(set(rec), ALLOWED_FIELDS, key)
            self.assertNotIn("legacy", rec)
            self.assertNotIn("updated_at", rec)


if __name__ == "__main__":
    unittest.main()

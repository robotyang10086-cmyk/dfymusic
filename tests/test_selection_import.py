# -*- coding: utf-8 -*-
"""歌词选择记录导入：本地优先、按 CID 去重、不接收本地路径类字段。"""
import tempfile
import unittest
from pathlib import Path

import selection_store


def make(cid, **extra):
    rec = {
        "cid": cid, "bvid": "BV1test" + cid, "name": "歌曲" + cid, "singer": "测试歌手",
        "source": "qq", "songMid": "mid" + cid, "label": "歌曲" + cid + " - 测试歌手",
        "offset": 0, "offset_src": "manual", "disabled": False,
        "has_lrc": True, "has_trans": False,
    }
    rec.update(extra)
    return rec


class SelectionImportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_path = selection_store.PATH
        selection_store.PATH = Path(self.tmp.name) / "selections.json"

    def tearDown(self):
        selection_store.PATH = self.old_path
        self.tmp.cleanup()

    def test_import_adds_new_records_and_never_overwrites_existing(self):
        selection_store.put(make("1", source="kugou", songMid="local-mid", offset=-500))
        records = [
            make("1", source="qq", songMid="seed-mid", offset=999),
            make("2", source="netease", songMid="wy2", offset=300),
            make("3", source="qq", songMid="mid3"),
        ]
        summary = selection_store.import_records(records)
        self.assertEqual(summary["added"], 2)
        self.assertEqual(summary["skipped_existing"], 1)
        data = selection_store._load()
        self.assertEqual(data["cid:1"]["source"], "kugou")
        self.assertEqual(data["cid:1"]["songMid"], "local-mid")
        self.assertEqual(data["cid:1"]["offset"], -500)
        self.assertEqual(data["cid:2"]["source"], "netease")
        self.assertEqual(data["cid:3"]["offset_src"], "manual")
        self.assertTrue(data["cid:2"]["updated_at"])
        # 不接受导入文件提供的旧路径字段
        self.assertNotIn("legacy", data["cid:2"])
        self.assertNotIn("local_file", data["cid:2"])

    def test_import_deduplicates_inside_file_and_counts_invalid_rows(self):
        records = [
            make("7"),
            make("7", offset=123),
            make("8", source="local", songMid=""),
            make("9", source="qq", songMid=""),
            make("10", name=""),
            "not-a-record",
            make("11"),
        ]
        summary = selection_store.import_records(records)
        self.assertEqual(summary["total"], 7)
        self.assertEqual(summary["added"], 2)
        self.assertEqual(summary["skipped_duplicate"], 1)
        self.assertEqual(summary["invalid"], 4)
        data = selection_store._load()
        self.assertEqual(set(data), {"cid:7", "cid:11"})
        self.assertEqual(data["cid:7"]["offset"], 0)

    def test_import_sanitizes_source_and_ignores_unknown_extra_fields(self):
        summary = selection_store.import_records([
            make("20", source="QQMusic", songMid="mid20", offset="12.6", legacy="../secret"),
        ])
        self.assertEqual(summary["added"], 1)
        rec = selection_store._load()["cid:20"]
        self.assertEqual(rec["source"], "qq")
        self.assertEqual(rec["offset"], 13)
        self.assertNotIn("legacy", rec)
        self.assertEqual(rec["has_lrc"], True)


if __name__ == "__main__":
    unittest.main()

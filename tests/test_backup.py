import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

from backup import fetch_new  # noqa: E402


def server(total):
    """schema.sql의 read_messages와 같은 방식으로 200개씩 돌려준다."""
    messages = [{"id": i} for i in range(1, total + 1)]

    def call(_, args):
        after, before = args.get("p_after", 0), args.get("p_before", 0)
        if after > 0:
            return [m for m in messages if m["id"] > after][:200]
        return [m for m in messages if before <= 0 or m["id"] < before][-200:]

    return call


class BackupTest(unittest.TestCase):
    def ids(self, total, last):
        return [m["id"] for m in fetch_new("r", None, last, server(total))]

    def test_first_backup_gets_everything_in_order(self):
        for total in (0, 5, 200, 650):
            self.assertEqual(self.ids(total, 0), list(range(1, total + 1)), total)

    def test_later_backup_gets_only_new(self):
        self.assertEqual(self.ids(650, 100), list(range(101, 651)))
        self.assertEqual(self.ids(650, 650), [])


if __name__ == "__main__":
    unittest.main()

"""Offline analytics regressions. Run with python -m unittest discover -s tests -p test_learning.py."""
import unittest
from types import SimpleNamespace
import learning


class StudyTests(unittest.TestCase):
    def test_old_gap_does_not_return_when_chat_resumes(self):
        old = learning.add_turn({}, 50, "academic", "lost", ["quadratics"])
        current = learning.add_turn(old, 90000, None, "hello", [])
        self.assertEqual(learning.window(current, 60, "u"), {"gap": [], "behavioral": [], "academic": []})
        self.assertEqual(learning.window(current, None, "u")["gap"], [(50, "quadratics", "u")])
        self.assertEqual(len(current["study_days"]), 2)
        self.assertEqual(len(old["study_days"]), 1)

    def test_counts_survive_event_limit(self):
        row = {}
        for i in range(230):
            row = learning.add_turn(row, i, "academic", "how", [])
        self.assertEqual(len(row["study_events"]), 200)
        self.assertEqual(learning.trends(row["study_days"])[0]["academic"], 230)

    def test_isolate_behavior(self):
        row = learning.add_turn({}, 123, "behavioral", "flag", [])
        self.assertFalse(learning.window(row, 0, "u")["academic"])

    def test_index_filters_other_owners(self):
        paths = ["Users/u/Chats/1", "Users/teacher/Chats/2", "Other/u/Chats/3"]
        refs = [SimpleNamespace(reference=SimpleNamespace(path=p)) for p in paths]
        db = SimpleNamespace(collection_group=lambda _: SimpleNamespace(
            where=lambda *args: SimpleNamespace(stream=lambda: iter(refs))))
        self.assertEqual(list(learning.chat_rows(db, "c", ["u"], True)), [("u", refs[0])])


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(StudyTests)
    if not unittest.TextTestRunner().run(suite).wasSuccessful():
        raise SystemExit(1)

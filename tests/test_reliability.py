"""Regression checks using fake storage and a real Flask request context."""
from datetime import datetime, timezone
from types import SimpleNamespace as NS
from unittest.mock import Mock, patch
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A
import ingestion as I
import persistence as P


def check_quiz():
    def parse(options, answer):
        data = {"type": "quiz", "questions": [{"options": options, "answer": answer, "prompt": "Select two"}]}
        return A._parse_tool_result(json.dumps(data), "quiz")
    assert not parse(["1", "2", "3", "4"], "2")
    assert not parse(["Salt", " salt ", "air", "mud"], 0)
    item = parse(["1", "2", "3", "4"], 1)["questions"][0]
    assert item["options"][item["answer"]] == "2"


def check_batch():
    db, ref, snap = Mock(), Mock(), NS(exists=True, update_time=123)
    batch = db.batch.return_value
    batch.commit.side_effect = RuntimeError("write conflict")
    try:
        P.save_turn(db, ref, snap, {"message_count": 4}, [{"role": "student"}, {"role": "teacher"}],
                    ("profile", {"count": 1}))
        assert False
    except RuntimeError:
        pass
    db.write_option.assert_called_once_with(last_update_time=123)
    assert batch.update.call_count == batch.set.call_count == batch.commit.call_count == 1
    ids = [call.args[0] for call in ref.collection.return_value.document.call_args_list]
    assert len(ids) == batch.create.call_count == 2 and ids[0] < ids[1]
    assert not ref.set.called


def check_ingestion():
    pages = [Mock(), Mock()]
    pages[0].extract_text.return_value = "abcdef"
    assert I.bounded_pages(pages, 3) == "abcd"
    assert not pages[1].extract_text.called
    db, index, model = Mock(), Mock(), Mock()
    model.embed_documents.side_effect = lambda group, _: [[1]] * len(group)
    index.upsert.side_effect = [NS(upserted_count=48), RuntimeError("lost connection")]
    args = db, index, model, "course", "lesson", ["x"] * 49, Mock()
    with patch.object(I, "reserve", return_value=("file_10", None)) as reserve, \
            patch.object(I, "publish") as publish, patch.object(I, "release", return_value=True):
        try:
            I.index_document(*args)
            assert False
        except RuntimeError:
            pass
        assert not publish.called
        assert index.delete.call_args.kwargs["ids"] == [f"file_10_{i}" for i in range(49)]
        reserve.return_value = None
        assert I.index_document(*args) == 0 and index.upsert.call_count == 2
    ref = Mock()
    ref.get.return_value.to_dict.return_value = {"manifest": {"docs": {"file_11": {}}}}
    matches = [{"metadata": {"upload_id": m}} for m in ("file_10", "file_11")] + [{"metadata": {}}]
    assert I.published(ref, matches) == matches[1:]
    index.delete.side_effect = RuntimeError("unavailable")
    with patch("time.sleep"):
        try:
            P.delete_namespace(index, "course")
            assert False
        except RuntimeError:
            pass
    assert index.delete.call_count == 4


def check_cancel():
    tx, ref = Mock(), Mock()
    job = {"base": "file_1", "token": "test", "count": 90, "done": 48}
    ref.get.return_value.to_dict.return_value = {"uploads": {"h1": job}}
    report = I.status.to_wrap(tx, ref, "test", True)
    assert report == {"active":True, "done":48, "total":90, "cancel":True}
    tx.update.assert_called_once_with(ref, {"uploads.h1.cancel": True})
    job["cancel"] = True
    for fn, arg in [(I.checkpoint, 90), (I.publish, {})]:
        try:
            fn.to_wrap(tx, ref, "h1", "file_1", arg)
            assert False
        except I.Busy:
            pass


def check_memory():
    ref = Mock()
    rows = [NS(to_dict=lambda: {"blocked": True})] * A.SUMMARY_BATCH_MESSAGES
    ref.order_by.return_value.offset.return_value.limit.return_value.stream.return_value = rows
    prev = {"message_count": A.COMPACT_KEEP_MESSAGES + len(rows), "conversation_summary": "previous"}
    assert A.refresh_conversation_summary(ref, prev) == ("previous", {"summary_through": len(rows)})
    rows[-1] = NS(to_dict=lambda: {"role": "student", "content": "new"})
    with patch.object(A, "summarize_tutoring_state", return_value=""):
        assert A.refresh_conversation_summary(ref, prev) == ("previous", {})


    long_rows = [NS(to_dict=lambda: {"role":"student","content":"x"*1200})] * 50
    ref.order_by.return_value.offset.return_value.limit.return_value.stream.return_value = long_rows
    prev["message_count"] = A.COMPACT_KEEP_MESSAGES + 50
    with patch.object(A, "summarize_tutoring_state", return_value="done") as summarize:
        _, update = A.refresh_conversation_summary(ref, prev)
        assert update["summary_through"] == 16
        assert len(summarize.call_args.args[1]) <= 20000


def check_sources():
    parts = []
    sample = [NS(extract_text=lambda: "abcd"), NS(extract_text=lambda: "efgh")]
    assert I.bounded_pages(sample, 7, parts) == "abcd\nefg"
    assert parts == ["abcd", "ef"]
    matches = [{"metadata":{"text":text,"page":page,"chunk":0,"source":"course.pdf"},"score":score}
               for text, page, score in [("Organelles", 1, .82), ("Osmosis", 2, .80), ("Osmosis?", 3, .49)]]
    block, sources = A._source_context(A.visible_matches("course", matches, "osmosis"), .5)
    assert len(sources) == 2 and sources[0]["page"] == 2 and "page 2" in block
    assert "Osmosis?" not in block


def check_activity_series():
    end = 1_800_000_000
    day = 86400
    rows = [{"last_ts": end - offset, "uid": uid, "gapped": gap}
            for offset,uid,gap in [(0,"a",True),(1,"a",False),(2,"b",False),(7*day,"c",True),(9*day,"d",False)]]
    gaps = [(end, "example", "a"), (end-8*day,"old","d")]
    week = A.activity_series(rows, gaps, 7, end)
    assert len(week) == 7 and sum(b["chats"] for b in week) == 4
    assert week[0]["coverage"] == 0 and week[1]["coverage"] is None
    assert week[-1]["coverage"] == 67 and week[-1]["students"] == 2
    assert sum(b["gaps"] for b in week) == 1
    assert len(A.activity_series(rows, gaps, 30, end)) == 10
    assert sum(b["chats"] for b in A.activity_series(rows, gaps, 0, end)) == 5
    assert A.activity_series([], [], 0, end) == []


def check_stats():
    db = Mock()
    members = [NS(id="a"), NS(id="b")]
    db.collection.return_value.document.return_value.collection.return_value.stream.return_value = members
    query = db.collection.return_value.document.return_value.collection.return_value.where.return_value
    def record(i):
        return NS(to_dict=lambda: {"stat_v": A.STAT_SUMMARY_VERSION, "opening": "How does light travel?",
                                   "last_active": datetime.fromtimestamp(i, timezone.utc)})
    query.stream.side_effect = [[record(1)], [record(i) for i in range(2, 252)]]
    with patch.object(A, "db", db), patch.object(A, "class_owned_by", return_value=True), \
            patch.object(A, "get_role", return_value="teacher"), patch.object(A, "verify_user", return_value={"uid":"t"}), \
            patch.object(A, "categorize_conversations", return_value=[]) as categorize:
        client = A.app.test_client()
        for _ in range(2):
            result = client.post("/stats", json={"class_id":"c","limit":200}).get_json()
            assert result["students_active"] == 2 and result["total_questions"] == 251
            assert result["repeats"][0]["count"] == result["grounded_conversations"] == 251
        assert len(categorize.call_args.args[0]) == 200 and query.stream.call_count == 2
        A.invalidate_stats("c")
        assert not A._stats_cache


if __name__ == "__main__":
    for check in (check_quiz, check_batch, check_ingestion, check_cancel, check_memory, check_sources, check_activity_series, check_stats):
        check()
        print("ok", check.__name__)

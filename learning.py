"""Dated course signals, kept with the chat so deletion is automatic."""
from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor

_pool = ThreadPoolExecutor(max_workers=5, thread_name_prefix="course-read")


def chat_rows(db, course, members, indexed=False):
    if indexed:
        allowed = set(members)
        for snap in db.collection_group("Chats").where("class_id", "==", course).stream():
            path = snap.reference.path.split("/")
            if len(path) == 4 and path[0] == "Users" and path[1] in allowed:
                yield path[1], snap
        return

    def fetch(uid):
        return list(db.collection("Users").document(uid).collection("Chats")
                    .where("class_id", "==", course).stream())

    for offset in range(0, len(members), 10):
        group = members[offset:offset+10]
        for uid, rows in zip(group, _pool.map(fetch, group)):
            for row in rows:
                yield uid, row


def add_turn(previous, timestamp, issue, question, gaps):
    days = dict(previous.get("study_days", {}))
    key = datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat()
    row = dict(days.get(key, {}))
    row["turns"] = row.get("turns", 0) + 1
    events = list(previous.get("study_events", []))
    for kind, value in ([(issue, question)] if issue else []) + [("gap", g) for g in gaps]:
        row[kind] = row.get(kind, 0) + 1
        events.append({"at": timestamp, "kind": kind, "text": value[:300]})
    days[key] = row
    # Bound the parent document independently of the message archive.
    return {"study_days": dict(sorted(days.items())[-366:]), "study_events": events[-200:]}


def window(data, cutoff, uid):
    rows = {"academic": [], "behavioral": [], "gap": []}
    for event in data.get("study_events", []):
        if event["at"] >= (cutoff or 0) and event["kind"] in rows:
            rows[event["kind"]].append((event["at"], event["text"], uid))
    return rows


def trends(days):
    return [{"date": key, **dict(days[key])} for key in sorted(days)]

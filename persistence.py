"""Storage operations with explicit commit boundaries."""
from uuid import uuid4


def save_turn(db, ref, snapshot, metadata, messages, profile=None):
    """Reject a stale model response instead of overwriting a concurrent turn."""
    batch = db.batch()
    if snapshot.exists:
        batch.update(ref, metadata, option=db.write_option(last_update_time=snapshot.update_time))
    else:
        batch.create(ref, metadata)
    # Server timestamps tie within one batch. Firestore breaks ties by document
    # name, so the student and reply stay ordered in both query directions.
    exchange = uuid4().hex
    for i, message in enumerate(messages):
        batch.create(ref.collection("Messages").document(f"{exchange}_{i}"), message)
    if profile:
        batch.set(*profile, merge=True)
    batch.commit()


def delete_namespace(index, course):
    """Retry temporary failures. Confirm missing namespaces independently."""
    from time import sleep
    for attempt in range(3):
        try:
            index.delete(delete_all=True, namespace=course)
            return
        except Exception as exc:
            status = getattr(exc, "status", None) or getattr(exc, "status_code", None)
            if status == 404 and course not in index.describe_index_stats().namespaces:
                return
            if attempt == 2 or status in (400, 401, 403, 404):
                raise
            sleep(0.2 * 2**attempt)

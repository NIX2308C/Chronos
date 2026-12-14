"""Course uploads. Only published IDs may enter retrieval or the course listing."""
import hashlib
import logging
import time

from firebase_admin import firestore

log = logging.getLogger(__name__)
LEASE_SECONDS = 1800


class Busy(Exception):
    pass


def bounded_pages(pages, limit, page_parts=None):
    """Stop extracting once we have one character beyond the retained text."""
    parts, remaining = [], limit + 1
    for page in pages:
        if parts:
            parts.append("\n")
            remaining -= 1
        if not remaining:
            break
        text = (page.extract_text() or "")[:remaining]
        if page_parts is not None:
            page_parts.append(text[:max(0, remaining - 1)])
        parts.append(text)
        remaining -= len(text)
        if not remaining:
            break
    return "".join(parts)


def published(ref, matches):
    if not any((m.get("metadata") or {}).get("upload_id") for m in matches):
        return matches
    docs = ((ref.get().to_dict() or {}).get("manifest") or {}).get("docs") or {}
    return [m for m in matches if not (m.get("metadata") or {}).get("upload_id")
            or m["metadata"]["upload_id"] in docs]


@firestore.transactional
def reserve(tx, ref, digest, count, token):
    snap = ref.get(transaction=tx)
    course = snap.to_dict() or {}
    if not snap.exists or course.get("deleting"):
        raise Busy("Course is being removed.")
    docs = (course.get("manifest") or {}).get("docs") or {}
    if any(v.get("digest") == digest for v in docs.values()):
        return None
    pending = course.get("uploads") or {}
    old = pending.get(digest)
    if old and old["expires"] > time.time():
        raise Busy("This file is already being processed.")
    stamp = max(int(time.time() * 1000), course.get("upload_clock", 0) + 1)
    base = f"file_{stamp}"
    job = {"base": base, "count": count, "token": token, "done": 0, "expires": time.time() + LEASE_SECONDS}
    tx.update(ref, {"upload_clock": stamp, "uploads." + digest: job})
    return base, old


@firestore.transactional
def status(tx, ref, token, cancel=False):
    course = ref.get(transaction=tx).to_dict() or {}
    for key, job in (course.get("uploads") or {}).items():
        if job.get("token") == token:
            if cancel:
                tx.update(ref, {f"uploads.{key}.cancel": True})
            return {"active": True, "done": job["done"], "total": job["count"],
                    "cancel": cancel or bool(job.get("cancel"))}
    return {"active": False}


@firestore.transactional
def checkpoint(tx, ref, digest, base, done):
    data = ref.get(transaction=tx).to_dict() or {}
    job = (data.get("uploads") or {}).get(digest) or {}
    if job.get("base") != base or job.get("cancel") or data.get("deleting"):
        raise Busy("Upload canceled.")
    tx.update(ref, {f"uploads.{digest}.done": done,
                    f"uploads.{digest}.expires": time.time() + LEASE_SECONDS})


@firestore.transactional
def publish(tx, ref, digest, base, entry):
    course = ref.get(transaction=tx).to_dict() or {}
    job = (course.get("uploads") or {}).get(digest) or {}
    if job.get("cancel"):
        raise Busy("Upload canceled.")
    if course.get("deleting") or job.get("base") != base:
        raise Busy("Upload superseded or course removed.")
    tx.update(ref, {"uploads." + digest: firestore.DELETE_FIELD,
                    "manifest.docs." + base: dict(entry, digest=digest, added=firestore.SERVER_TIMESTAMP)})


@firestore.transactional
def release(tx, ref, digest, base):
    course = ref.get(transaction=tx).to_dict() or {}
    if base in ((course.get("manifest") or {}).get("docs") or {}):
        return False  # Commit succeeded but the acknowledgement was lost.
    job = (course.get("uploads") or {}).get(digest) or {}
    if job.get("base") == base:
        tx.update(ref, {"uploads." + digest: firestore.DELETE_FIELD})
    return True


@firestore.transactional
def begin_deletion(tx, ref):
    course = ref.get(transaction=tx).to_dict() or {}
    if any(j["expires"] > time.time() for j in (course.get("uploads") or {}).values()):
        raise Busy("Wait for active uploads to finish before deleting the course.")
    tx.update(ref, {"deleting": True})


def remove_chunks(index, course, base, count):
    for start in range(0, count, 500):
        index.delete(ids=[f"{base}_{i}" for i in range(start, min(count, start + 500))],
                     namespace=course)


def index_document(db, index, model, course, source, chunks, summarize, pages=None, token=""):
    ref = db.collection("Classes").document(course)
    digest = "h" + hashlib.sha256("\0".join(chunks).encode()).hexdigest()
    slot = reserve(db.transaction(), ref, digest, len(chunks), token)
    if slot is None:
        return 0
    base, stale = slot
    attempted = 0
    try:
        if stale:
            remove_chunks(index, course, stale["base"], stale["count"])
        for start in range(0, len(chunks), 48):
            group = chunks[start:start + 48]
            vectors = model.embed_documents(group, source)
            if len(vectors) != len(group):
                raise ValueError("Incomplete embedding batch")
            records = []
            for i, (text, vector) in enumerate(zip(group, vectors), start):
                meta = {"text": text, "source": source, "chunk": i, "upload_id": base,
                        "kind": "course_document", "embed_model": model.embed_model()}
                if pages:
                    meta["page"] = pages[i]
                records.append({"id": f"{base}_{i}", "values": vector, "metadata": meta})
            attempted += len(group)
            result = index.upsert(vectors=records, namespace=course)
            if getattr(result, "upserted_count", len(group)) != len(group):
                raise ValueError("Incomplete index batch")
            if token:
                checkpoint(db.transaction(), ref, digest, base, attempted)
        publish(db.transaction(), ref, digest, base, summarize(source, chunks))
        return len(chunks)
    except Exception:
        # A timeout can happen after the server wrote the entire batch.
        # An unconfirmed manifest stays invisible until a retry reconciles it.
        try:
            if not release(db.transaction(), ref, digest, base):
                return len(chunks)
            remove_chunks(index, course, base, attempted)
        except Exception:
            log.exception("Upload cleanup failed for %s in %s", base, course)
        raise

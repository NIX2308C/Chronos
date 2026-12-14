"""Pure aggregation with a separately bounded topic categorization step."""


def _group_questions(rows):
    """Fold (ts, question, uid) rows into most-asked-first counts.

    Questions are keyed case- and whitespace-insensitively so the same question
    typed twice is one row, but the label keeps the first wording seen. `students`
    counts distinct askers, which is what makes a gap worth acting on — one
    student asking five times is not five students stuck.
    """
    out = {}
    for ts, question, uid in rows:
        text = " ".join(str(question or "").split())
        if not text:
            continue
        key = text.lower()
        row = out.get(key)
        if row is None:
            out[key] = row = {"question": text, "count": 0, "students": set(), "last_ts": ts}
        row["count"] += 1
        row["students"].add(uid)
        row["last_ts"] = max(row["last_ts"], ts)
    ranked = sorted(out.values(), key=lambda r: (r["count"], r["last_ts"]), reverse=True)
    return [
        {"question": r["question"], "count": r["count"], "students": len(r["students"])}
        for r in ranked
    ]


def dashboard(convos, gaps, learning, concerns, session_count, member_uids, limit, categorize_conversations):
    # Only topic labels use a sample. Totals, coverage and repeats use the full window.
    convos.sort(key=lambda c: c["last_ts"])
    total_questions = len(convos)

    categories = categorize_conversations([c["context"] for c in convos[-limit:]])
    # The model words the same topic slightly differently between calls
    # ("Photosynthesis" / "photosynthesis "), so merge on a normalised key and
    # show the first spelling seen.
    cat_counts, cat_names = {}, {}
    for c in categories:
        key = " ".join(c.lower().split())
        cat_names.setdefault(key, c.strip())
        cat_counts[key] = cat_counts.get(key, 0) + 1

    sorted_cats = sorted(((cat_names[k], v) for k, v in cat_counts.items()),
                         key=lambda x: x[1], reverse=True)

    # Group repeated openings using the first spelling seen.
    repeats = _group_questions(
        (c["last_ts"], c["opening"], c["uid"]) for c in convos
    )[:8]

    # Gaps, most-asked first — the dashboard leads with them, so frequency
    # matters more than recency here.
    unanswered = _group_questions(gaps)[:25]
    learning_gaps = _group_questions(learning)[:25]
    behavior_concerns = _group_questions(concerns)[:25]

    return {
        "total_questions": total_questions,
        "total_sessions": session_count,   # every chat ever; not date-windowed
        "students_total": len(member_uids),
        "students_active": len({c["uid"] for c in convos}),
        "grounded_conversations": sum(1 for c in convos if not c["gapped"]),
        "categories": [{"name": k, "count": v} for k, v in sorted_cats],
        "repeats": repeats,
        "unanswered": unanswered,
        "unanswered_count": len(gaps),
        "learning_gaps": learning_gaps,
        "learning_gap_count": len(learning),
        "behavior_concerns": behavior_concerns,
        "behavior_concern_count": len(concerns),
    }

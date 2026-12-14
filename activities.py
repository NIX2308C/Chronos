"""Validation of generated learning activities, independent of cloud clients."""
import json
import logging
import random
import re

logger = logging.getLogger(__name__)

# Keys models use for the correct option instead of "answer", in the order we
# trust them.
_ANSWER_KEYS = ("answer", "correct_index", "answer_index", "correct_answer", "correct")


def _resolve_answer_index(question, options):
    """Work out which option a model meant, or None if it cannot be trusted.

    This used to be one expression that fell back to 0, which is why every quiz
    looked like the answer was always A: a letter, a quoted digit, or the answer
    text — all of them ordinary model output for a multiple-choice key — failed
    the isinstance check and silently became the first option. A question whose
    key cannot be resolved is dropped now, because a confidently wrong answer
    key teaches the student the wrong thing.
    """
    raw = None
    for key in _ANSWER_KEYS:
        if question.get(key) is not None:
            raw = question[key]
            break
    if raw is None:
        return None
    # bool before int: isinstance(True, int) is True, so `"answer": true` used to
    # resolve to option B.
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw if 0 <= raw < len(options) else None
    if isinstance(raw, float):
        return int(raw) if raw.is_integer() and 0 <= raw < len(options) else None
    if not isinstance(raw, str):
        return None
    text = raw.strip().strip("()[].:# ").strip()
    if not text:
        return None
    literal = [i for i, opt in enumerate(options) if opt.strip().casefold() == text.casefold()]
    if text.isascii() and text.isdigit():
        if len(text) > 4:
            return None
        index = int(text)
        if literal and literal != [index]:
            return None
        return index if 0 <= index < len(options) else None
    if len(text) == 1 and text.isascii() and text.isalpha():
        index = ord(text.lower()) - ord("a")
        if literal and literal != [index]:
            return None
        return index if 0 <= index < len(options) else None
    # The answer's text rather than its position.
    wanted = " ".join(text.lower().split())
    for index, option in enumerate(options):
        if " ".join(str(option).lower().split()) == wanted:
            return index
    return None


def _shuffled_question(prompt, options, answer, explanation):
    """Randomize option order so the key is not positional.

    Even with the prompt asking for variety, a model at low temperature leans on
    whatever position its example showed. Shuffling here makes the distribution
    even regardless of what the model does.
    """
    pairs = list(enumerate(options))
    random.shuffle(pairs)
    return {
        "prompt": prompt,
        "options": [option for _, option in pairs],
        "answer": next(i for i, (original, _) in enumerate(pairs) if original == answer),
        "explanation": explanation,
    }


def _tool_json(text):
    clean = str(text or "").strip()
    # `\s`, not `\\s`: in a raw string the doubled backslash matches a literal
    # backslash followed by "s", so the fence was never stripped and every
    # ```json-wrapped reply — which is most of them, whatever the prompt asks —
    # failed json.loads and came back to the student as a 502.
    clean = re.sub(r"^```(?:json)?\s*|\s*```$", "", clean, flags=re.IGNORECASE).strip()
    try:
        return json.loads(clean)
    except (TypeError, ValueError):
        return None


def _decline_reason(text):
    """The model's own reason for building nothing, or ''."""
    result = _tool_json(text)
    reason = result.get("decline_reason") if isinstance(result, dict) else ""
    return " ".join(reason.split())[:240] if isinstance(reason, str) else ""


def parse_activity(text, requested_type, max_questions):
    """Validate a deliberately small JSON contract before the browser renders it."""
    result = _tool_json(text)
    if not isinstance(result, dict) or result.get("type") != requested_type:
        return None
    result["title"] = str(result.get("title") or requested_type.replace("_", " ").title())[:120]
    if requested_type == "quiz":
        questions = []
        if not isinstance(result.get("questions"), list):
            return None
        for q in result["questions"][:max_questions]:
            options = q.get("options") if isinstance(q, dict) else None
            if not isinstance(options, list) or len(options) < 2:
                continue
            # Truncate to four first, then resolve against what will actually be
            # stored: the old bound check used the untruncated list, so a fifth
            # option with answer 4 left an index past the end of the stored four
            # and the student's every click came back "Not quite."
            opts = [str(v).strip()[:220] if isinstance(v, (str, int, float)) else "" for v in options[:4]]
            if not all(opts) or len({" ".join(v.casefold().split()) for v in opts}) != len(opts):
                continue
            answer = _resolve_answer_index(q, opts)
            if answer is None:
                logger.warning("Dropping quiz question with unusable answer key %r",
                               {k: q.get(k) for k in _ANSWER_KEYS if k in q})
                continue
            questions.append(_shuffled_question(str(q.get("prompt") or "")[:400], opts, answer,
                                                str(q.get("explanation") or "")[:500]))
        if not questions:
            return None
        result["questions"] = questions
    elif requested_type == "flashcards":
        cards = [{"front": str(c.get("front") or "")[:400], "back": str(c.get("back") or "")[:700]}
                 for c in result.get("cards", [])[:8] if isinstance(c, dict) and c.get("front") and c.get("back")]
        if not cards:
            return None
        result["cards"] = cards
    elif requested_type == "concept_map":
        nodes = [{"label": str(n.get("label") or "")[:120], "detail": str(n.get("detail") or "")[:300]}
                 for n in result.get("nodes", [])[:7] if isinstance(n, dict) and n.get("label")]
        if not nodes:
            return None
        links = [{"from": l.get("from"), "to": l.get("to"), "label": str(l.get("label") or "")[:120]}
                 for l in result.get("links", [])[:10] if isinstance(l, dict)
                 and isinstance(l.get("from"), int) and isinstance(l.get("to"), int)
                 and 0 <= l["from"] < len(nodes) and 0 <= l["to"] < len(nodes)]
        result["nodes"], result["links"] = nodes, links
    else:
        sections = [{"heading": str(s.get("heading") or "")[:140],
                     "points": [str(p)[:350] for p in s.get("points", [])[:5]]}
                    for s in result.get("sections", [])[:4] if isinstance(s, dict) and s.get("heading")]
        if not sections:
            return None
        result["sections"] = sections
    return result

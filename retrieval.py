"""Rerank semantic candidates using exact terms without relaxing the score floor."""
import re

_TERMS = re.compile(r"[\w]+(?:[.+-]\w+)*")
_COMMON = frozenset("the a an why how what where with does did which are and or is can explain please about".split())


def rerank(matches, query):
    words = set(_TERMS.findall(query.casefold())) - _COMMON
    if not words:
        return matches

    def rank(match):
        text = str((match.get("metadata") or {}).get("text") or "").casefold()
        coverage = len(words.intersection(_TERMS.findall(text))) / len(words)
        return float(match.get("score") or 0) + 0.08 * coverage

    return sorted(matches, key=rank, reverse=True)

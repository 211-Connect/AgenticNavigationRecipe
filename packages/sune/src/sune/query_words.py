"""Search query rules: which words a code may add, and what must never reach a query.

A search query names the help, not the person. Characteristic and barrier codes add words
from this fixed table, not words a model invents. Sensitive codes and case notes add none.
When V2 accepts eligibility as a parameter, the same codes move there and this table goes.
"""

from __future__ import annotations

import re

from .tool_schema import CodeDetail

#: Codes that add one fixed word.
CODE_WORDS: dict[str, str] = {
    "E-BAR-COST": "free",
    "E-VET": "veterans",
}
#: Codes that add a word only for one of their values.
VALUE_WORDS: dict[tuple[str, str], str] = {
    ("E-AGE", "Older adult (60+)"): "seniors",
    ("E-HH", "Has minor children"): "families",
}
#: E-BAR-ACCESS adds at most one of these, picked from its detail note.
ACCESS_WORDS = ("delivery", "evening", "weekend", "mobile")
#: These add no words, whatever their value.
NO_WORD_CODES = frozenset({"E-IMM", "E-ID", "E-DIS", "E-PREG", "E-JUST", "E-INS"})
#: E-LANG adds the language name.
LANGUAGE_NAMES: dict[str, str] = {
    "es": "Spanish", "vi": "Vietnamese", "zh": "Chinese", "ru": "Russian", "uk": "Ukrainian",
    "ko": "Korean", "so": "Somali", "ar": "Arabic", "tl": "Tagalog", "am": "Amharic",
}
MAX_QUERY_WORDS = 6


def words_for(
    characteristics: list[CodeDetail],
    barriers: list[CodeDetail],
    access_word: str | None = None,
) -> list[str]:
    words: list[str] = []
    for item in [*characteristics, *barriers]:
        if item.code in NO_WORD_CODES:
            continue
        word = CODE_WORDS.get(item.code) or VALUE_WORDS.get((item.code, item.value or ""))
        if item.code == "E-LANG" and item.value:
            word = LANGUAGE_NAMES.get(item.value.lower())
        if item.code == "E-BAR-ACCESS" and access_word in ACCESS_WORDS:
            word = access_word
        if word and word not in words:
            words.append(word)
    return words


def _tokens(text: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", text.lower())


def leaks_case_note(query: str, case_notes: list[str]) -> bool:
    """True when a query repeats a case note: the whole note, or any 3 words in a row of it."""
    q = _tokens(query)
    joined = " ".join(q)
    for note in case_notes:
        n = _tokens(note)
        if not n:
            continue
        if " ".join(n) in joined:
            return True
        for i in range(len(n) - 2):
            if " ".join(n[i : i + 3]) in joined:
                return True
    return False


def build_query(
    written: str | None,
    fallback: str,
    extra_words: list[str],
    case_notes: list[str],
) -> str:
    """The query for one urgency group.

    `written` is the model's query, cut to 6 words. It is replaced by `fallback` (the need
    names) when it is empty or repeats a case note. Words from the fixed table are added after.
    """
    base = " ".join((written or "").split()[:MAX_QUERY_WORDS])
    if not base or leaks_case_note(base, case_notes):
        base = fallback
    # "veteran" already says "veterans": compare without a plural s.
    have = {t.rstrip("s") for t in _tokens(base)}
    added = [w for w in extra_words if w.lower().rstrip("s") not in have]
    return " ".join([base, *added]).strip()

"""Plain-English note for one log line, gated by Future AGI faithfulness.

The note is the only model-written text in the app. The server looks the line up
in DuckDB, a note is written (Groq when live, a grounded restatement in stub
mode), and Future AGI's local `faithfulness` check scores the note against the
exact log line. If the check does not pass, or raises, the note is hidden.
"""

from __future__ import annotations

import os
import re
import threading
from collections import OrderedDict
from typing import Any

NOTE_LABEL = "AI explanation, may be wrong"
NOTE_CACHE_SIZE = 2000

_NOTE_CACHE: OrderedDict[tuple[str, str, str, str], dict[str, Any]] = OrderedDict()
_NOTE_CACHE_LOCK = threading.Lock()
NOTE_STATS = {"generated": 0, "scored": 0, "hits": 0}


def flat(message: str | None) -> str:
    s = (message or "").replace("\r", " ").replace("\n", " | ")
    return re.sub(r"\s+", " ", s).strip()


def _sentence(text: str) -> str:
    return text if re.search(r"[.!?]$", text) else text + "."


def stub_note(message: str | None) -> str:
    """Grounded one-sentence restatement built only from the log line's own words."""
    m = flat(message)
    if not m:
        return ""
    said = _sentence(f'It says: "{m}"')
    try:
        said_ok = score_faithfulness(said, message)["passed"]
    except Exception:
        said_ok = False
    if said_ok:
        return said
    return _sentence(m)


def live_note(message: str | None, suspect: str, model: str) -> str:
    """Ask Groq for one plain-English sentence about this exact log line."""
    from openai import OpenAI

    client = OpenAI(
        base_url="https://api.groq.com/openai/v1",
        api_key=os.environ["GROQ_API_KEY"],
        timeout=20,
        max_retries=1,
    )
    resp = client.chat.completions.create(
        model=model,
        temperature=0,
        max_tokens=400,
        messages=[
            {
                "role": "system",
                "content": (
                    "You explain one server log line to a new engineer. Reply with ONE short "
                    "plain-English sentence only. Use the log line's own words where you can. "
                    "Do not guess a cause, do not blame any service, and do not add facts that "
                    "are not in the line."
                ),
            },
            {"role": "user", "content": f"Service: {suspect}\nLog line:\n{flat(message)}"},
        ],
    )
    text = (resp.choices[0].message.content or "").strip()
    text = re.sub(r"\s+", " ", text).strip().strip('"')
    return text[:400]


def score_faithfulness(note: str, message: str | None) -> dict[str, Any]:
    """Future AGI faithfulness, local engine. Any error counts as not passed."""
    NOTE_STATS["scored"] += 1
    try:
        from fi.evals import evaluate

        r = evaluate("faithfulness", output=note, context=message or "", engine="local")
        passed = r.passed is True or r.passed == 1
        score = None if r.score is None else round(float(r.score), 4)
        return {"passed": bool(passed) and score is not None and score >= 0.5, "score": score,
                "reason": (r.reason or r.error or "")[:200]}
    except Exception as exc:  # gate fails closed
        return {"passed": False, "score": None, "reason": f"faithfulness error: {exc}"[:200]}


def cache_get(key: tuple[str, str, str, str]) -> dict[str, Any] | None:
    with _NOTE_CACHE_LOCK:
        hit = _NOTE_CACHE.get(key)
        if hit is None:
            return None
        _NOTE_CACHE.move_to_end(key)
        NOTE_STATS["hits"] += 1
        return dict(hit)


def cache_put(key: tuple[str, str, str, str], value: dict[str, Any]) -> None:
    with _NOTE_CACHE_LOCK:
        _NOTE_CACHE[key] = dict(value)
        _NOTE_CACHE.move_to_end(key)
        while len(_NOTE_CACHE) > NOTE_CACHE_SIZE:
            _NOTE_CACHE.popitem(last=False)


def build_note(message: str | None, suspect: str, stub: bool, model: str) -> tuple[str, bool]:
    """Return (note, cacheable). A model failure falls back to the grounded stub note."""
    NOTE_STATS["generated"] += 1
    if stub:
        return stub_note(message), True
    try:
        note = live_note(message, suspect, model)
        if note:
            return note, True
    except Exception:
        pass
    return stub_note(message), False

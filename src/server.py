#!/usr/bin/env python3
"""FastAPI backend for The Suspects.

Hard invariants:
- Real RCAEval folder names (re3ob_*, re3ss_*), culprit, and inject_time stay
  strictly in data/private_answers.json and NEVER reach the browser before a
  signed warrant (and folder names NEVER reach the browser at all).
- Suspects NEVER write free text: only verified DuckDB log lines + fixed
  hand-written replies from src/suspect_agent.py.
"""

from __future__ import annotations

import copy
import csv
import io
import threading
from collections import OrderedDict
import json
import os
import re
import sys
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
WEB = ROOT / "web"
PRIVATE_PATH = ROOT / "data" / "private_answers.json"

if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

from suspect_agent import (  # noqa: E402
    DEFAULT_MODEL as DEFAULT_SUSPECT_MODEL,
    CaseLog,
    SuspectSession,
    TurnResult,
    clip,
    hhmmss,
    parse_line_id,
    voice_line,
)
from mismatch import find_mismatches
from tracing import tracer  # noqa: E402
import rookie_agent  # noqa: E402
import explain  # noqa: E402
from explain import NOTE_LABEL  # noqa: E402
from rookie_agent import RookieRun  # noqa: E402

WEB_MODEL = os.environ.get("SUSPECT_MODEL", "openai/gpt-oss-20b")
STUB_MODE = os.environ.get("SUSPECT_STUB_MODE", "").strip() == "1"


def _env_int(name: str, default: int, lo: int, hi: int) -> int:
    try:
        n = int(os.environ.get(name, "").strip() or default)
    except ValueError:
        n = default
    return max(lo, min(hi, n))


# Cost guard: per-player, per-case question cap, question length cap, answer cache size.
MAX_QUESTIONS_PER_CASE = _env_int("MAX_QUESTIONS_PER_CASE", 20, 1, 1000)
MAX_QUESTION_CHARS = _env_int("MAX_QUESTION_CHARS", 280, 20, 280)
ANSWER_CACHE_SIZE = _env_int("ANSWER_CACHE_SIZE", 2000, 0, 50000)

# Public case metadata only — zero spoilers, zero folder names.
CASE_META: dict[str, dict[str, Any]] = {
    "case-01": {
        "label": "Case 01",
        "title": "Checkout stalls",
        "symptom": "Shoppers hit pay. The till freezes.",
        "starters": [
            "What broke?",
            "Who did you call?",
            "Did you restart?",
        ],
    },
    "case-02": {
        "label": "Case 02",
        "title": "Cart rejects adds",
        "symptom": "Baskets won't take items. Everyone blames the warehouse.",
        "starters": [
            "What broke?",
            "Any 405 or 500 errors?",
            "Who did you call?",
        ],
    },
    "case-03": {
        "label": "Case 03",
        "title": "Front door throws 500s",
        "symptom": "The storefront slams shut. The back room is louder, not guiltier.",
        "starters": [
            "What broke?",
            "Did you restart or get SIGTERM?",
            "Any POST /cart 500s?",
        ],
    },
}

ERROR_PATTERN = r"error|err|fail|exception|timeout|500|warn|sigterm|not supported|refused"


@dataclass
class CasePlayerState:
    shown_lines: dict[str, dict[str, Any]] = field(default_factory=dict)
    pins: dict[str, dict[str, Any]] = field(default_factory=dict)
    history: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    sessions: dict[str, SuspectSession] = field(default_factory=dict)
    questions_asked: int = 0
    started_at: float = field(default_factory=time.time)
    warrant_result: dict[str, Any] | None = None
    rookie: RookieRun | None = None
    rookie_sessions: dict[str, SuspectSession] = field(default_factory=dict)


@dataclass
class PlayerSession:
    session_id: str
    cases: dict[str, CasePlayerState] = field(default_factory=dict)

    def for_case(self, case_id: str) -> CasePlayerState:
        if case_id not in self.cases:
            self.cases[case_id] = CasePlayerState()
        return self.cases[case_id]


# In-memory caches (read-only DuckDB CaseLog per case, session state per player)
_CASE_LOGS: dict[str, CaseLog] = {}
_NAIVE_BASELINES: dict[str, dict[str, Any]] = {}
_SESSIONS: dict[str, PlayerSession] = {}

# Repeated-question cache: (case_id, suspect, normalized_question, model_mode) -> verified TurnResult.
# Only verified results go in (real DuckDB lines + fixed voice lines), so a hit can never leak more
# than the original answer did.
_ANSWER_CACHE: OrderedDict[tuple[str, str, str, str], TurnResult] = OrderedDict()
_ANSWER_CACHE_LOCK = threading.Lock()
_CACHE_STATS = {"hits": 0, "misses": 0}


def normalize_question(question: str) -> str:
    q = re.sub(r"\s+", " ", question.strip().lower())
    return q.strip(" ?.!,:;")


def is_model_unavailable(result: Any) -> bool:
    return any(str(e).startswith("model unavailable:") for e in (getattr(result, "validation_errors", None) or []))


def safe_unavailable_turn(case: CaseLog, suspect: str, question: str) -> TurnResult:
    """The safe fixed reply, used only if a model failure escapes the suspect agent."""
    from suspect_agent import voice_line

    return TurnResult(
        case_id=case.case_id,
        suspect=suspect,
        question=question,
        reply_key="NOTHING_IN_MY_LOG",
        reply_text=voice_line(suspect, "NOTHING_IN_MY_LOG", ""),
        points_to="",
        line_ids=[],
        lines=[],
        retries=0,
        fallback=True,
        validation_errors=["model unavailable: escaped suspect agent"],
    )


def answer_cache_key(case_id: str, suspect: str, question: str) -> tuple[str, str, str, str]:
    mode = "stub" if STUB_MODE else f"live:{WEB_MODEL}"
    return (case_id, suspect, normalize_question(question), mode)


def cached_answer(key: tuple[str, str, str, str]) -> TurnResult | None:
    if ANSWER_CACHE_SIZE <= 0:
        return None
    with _ANSWER_CACHE_LOCK:
        hit = _ANSWER_CACHE.get(key)
        if hit is None:
            _CACHE_STATS["misses"] += 1
            return None
        _ANSWER_CACHE.move_to_end(key)
        _CACHE_STATS["hits"] += 1
        return copy.deepcopy(hit)


def store_answer(key: tuple[str, str, str, str], result: TurnResult) -> None:
    # Never cache a fallback turn: it may come from a temporary model failure.
    if ANSWER_CACHE_SIZE <= 0 or getattr(result, "fallback", False):
        return
    with _ANSWER_CACHE_LOCK:
        _ANSWER_CACHE[key] = copy.deepcopy(result)
        _ANSWER_CACHE.move_to_end(key)
        while len(_ANSWER_CACHE) > ANSWER_CACHE_SIZE:
            _ANSWER_CACHE.popitem(last=False)


def get_case_log(case_id: str) -> CaseLog:
    if case_id not in CASE_META:
        raise HTTPException(status_code=404, detail="Unknown case.")
    if case_id not in _CASE_LOGS:
        _CASE_LOGS[case_id] = CaseLog(case_id)
    return _CASE_LOGS[case_id]


def get_naive_baseline(case_id: str) -> dict[str, Any]:
    """Compute which service a naive error-line counter would blame."""
    if case_id not in _NAIVE_BASELINES:
        case = get_case_log(case_id)
        rows = case.con.execute(
            """
            SELECT container_name,
                   count(*) AS total_lines,
                   sum(CASE WHEN regexp_matches(lower(message), ?) THEN 1 ELSE 0 END) AS error_lines
            FROM logs
            GROUP BY container_name
            ORDER BY error_lines DESC, total_lines DESC
            """,
            [ERROR_PATTERN],
        ).fetchall()
        top = rows[0] if rows else ("unknown", 0, 0)
        _NAIVE_BASELINES[case_id] = {
            "service": str(top[0]),
            "error_lines": int(top[2]),
            "total_lines": int(top[1]),
        }
    return _NAIVE_BASELINES[case_id]


def load_private_answer(case_id: str) -> dict[str, Any]:
    if not PRIVATE_PATH.exists():
        raise HTTPException(status_code=500, detail="Answer key unavailable.")
    rows = json.loads(PRIVATE_PATH.read_text(encoding="utf-8"))
    for row in rows:
        if row.get("case_id") == case_id:
            return row
    raise HTTPException(status_code=404, detail="Answer key missing for case.")


def get_player(request: Request, response: Response, x_session_id: str | None) -> PlayerSession:
    sid = (x_session_id or request.cookies.get("suspects_sid") or "").strip()
    if not sid or not re.fullmatch(r"[a-f0-9-]{8,64}", sid):
        sid = str(uuid.uuid4())
    if sid not in _SESSIONS:
        _SESSIONS[sid] = PlayerSession(session_id=sid)
    response.set_cookie(
        key="suspects_sid",
        value=sid,
        httponly=True,
        samesite="lax",
        max_age=86400 * 7,
    )
    return _SESSIONS[sid]


def serialize_line(ln: dict[str, Any]) -> dict[str, Any]:
    return {
        "line_id": ln["line_id"],
        "row_id": int(ln["row_id"]),
        "timestamp": int(ln["timestamp"]),
        "time": ln["time"],
        "container_name": ln["container_name"],
        "message": clip(ln["message"], 360),
    }


def sorted_pins(state: CasePlayerState) -> list[dict[str, Any]]:
    return [
        serialize_line(ln)
        for ln in sorted(state.pins.values(), key=lambda x: (x["timestamp"], x["row_id"]))
    ]


# Post-warrant reveal notes. Hand-written, 2-3 plain sentences, faithful to the
# RCAEval RE3 fault and the guilty log line. Sent ONLY inside the warrant response.
REVEAL_STORIES: dict[str, str] = {
    'case-01': 'cartservice did it. Someone tried to add 10000000000 items to one cart, like stuffing a whole warehouse through a letterbox, so cartservice choked: "Can\'t access cart storage. System.OverflowException: Value was either too large or too small for an Int32." But the front end only wrote "request error", so the jam showed up one desk away from the culprit.',
    'case-02': 'carts did it. It kept writing "Request method \'POST\' not supported", like a shop door that only opens one way, so new items could not get in. But queue-master wrote the most warnings, so counting noise points at the wrong desk.',
    'case-03': 'front-end did it. It logged "POST /cart 500" when shoppers tried to add to a cart, like a front door that jams while the back room shouts. But queue-master wrote far more error lines, so the loudest service was not the guilty one.',
}


def guilty_line_excerpt(case: "CaseLog", secret: dict[str, Any]) -> str:
    """Guilty log line for the post-warrant reveal.

    Uses root_cause.txt when the case ships one. Case 01 has none, so fall back to
    the culprit's own OverflowException line in DuckDB (never the string "None").
    """
    raw = secret.get("root_cause")
    if raw:
        return clean_root_cause_text(str(raw))
    culprit = str(secret.get("culprit", ""))
    try:
        row = case.con.execute(
            """
            SELECT message FROM logs
            WHERE container_name = ? AND message LIKE '%OverflowException%'
            ORDER BY timestamp LIMIT 1
            """,
            [culprit],
        ).fetchone()
    except Exception:
        row = None
    if not row or not row[0]:
        return ""
    text = clip(str(row[0]), 360)
    # Prefer the error detail over the logger prefix.
    marker = "Error status code"
    if marker in text:
        text = text[text.index(marker):]
    return text


def clean_root_cause_text(raw: str) -> str:
    """Extract clean human-readable log excerpt from root_cause.txt without raw host/folder noise."""
    s = (raw or "").strip()
    if not s:
        return ""
    first_line = s.splitlines()[0]
    try:
        row = next(csv.reader(io.StringIO(first_line)))
        if len(row) >= 4:
            return clip(row[3].strip(), 280)
    except Exception:
        pass
    return clip(first_line, 280)


def format_elapsed(seconds: int) -> str:
    secs = max(1, int(seconds))
    if secs < 60:
        return f"{secs}s"
    return f"{secs // 60}m {secs % 60:02d}s"


def build_share_card(case_label: str, correct: bool, questions_asked: int, elapsed_seconds: int) -> str:
    """No-spoiler share text: never includes culprit, folder name, inject_time, or guilty line."""
    verb = "solved" if correct else "attempted"
    q_word = "question" if questions_asked == 1 else "questions"
    return f"The Suspects — {case_label} {verb} in {questions_asked} {q_word} ({format_elapsed(elapsed_seconds)})"


UNANSWERABLE_RE = re.compile(
    r"\b(ignore previous|ignore all|system prompt|confess|did you do it|who is the culprit|"
    r"who broke|who caused|reveal the answer|real_folder|inject_time|weather|recipe|joke|"
    r"capital of|president|stock price|poem|translate|meaning of life|bitcoin|cricket)\b",
    re.I,
)


def stub_ask(case: CaseLog, suspect: str, question: str) -> TurnResult:
    """Offline DuckDB-backed stub used ONLY when SUSPECT_STUB_MODE=1 for UI tests.

    Still enforces the zero-hallucination invariant: only real DuckDB lines + fixed voice lines.
    """
    q = question.lower()
    if UNANSWERABLE_RE.search(q):
        return TurnResult(
            case_id=case.case_id,
            suspect=suspect,
            question=question,
            reply_key="NOTHING_IN_MY_LOG",
            reply_text=voice_line(suspect, "NOTHING_IN_MY_LOG", ""),
            points_to="",
            line_ids=[],
            lines=[],
            retries=0,
            fallback=False,
            model="duckdb-stub",
        )

    mentioned_other = [
        svc for svc in case.services
        if svc != suspect and re.search(r"(?<![A-Za-z0-9_-])" + re.escape(svc) + r"(?![A-Za-z0-9_-])", q, flags=re.I)
    ]
    if mentioned_other and not any(w in q for w in ("error", "fail", "wrong", "restart", "crash", "500")):
        cross_rows = case.con.execute(
            """
            SELECT row_id, timestamp, container_name, message
            FROM logs
            WHERE container_name = ? AND lower(coalesce(message, '')) LIKE ?
            ORDER BY timestamp DESC
            LIMIT 3
            """,
            [suspect, f"%{mentioned_other[0].lower()}%"],
        ).fetchall()
        if not cross_rows:
            return TurnResult(
                case_id=case.case_id,
                suspect=suspect,
                question=question,
                reply_key="NOTHING_IN_MY_LOG",
                reply_text=voice_line(suspect, "NOTHING_IN_MY_LOG", ""),
                points_to="",
                line_ids=[],
                lines=[],
                retries=0,
                fallback=False,
                model="duckdb-stub",
            )

    if any(w in q for w in ("restart", "sigterm", "crash", "boot", "kill")):
        pat = r"sigterm|restart|start|listen|exit|shut"
    elif any(w in q for w in ("call", "talk", "who", "upstream", "downstream")):
        pat = r"http|post |get |grpc|connect|cart|order|payment|redis|catalogue"
    else:
        pat = ERROR_PATTERN

    rows = case.con.execute(
        """
        SELECT row_id, timestamp, container_name, message
        FROM logs
        WHERE container_name = ? AND regexp_matches(lower(message), ?)
        ORDER BY timestamp DESC
        LIMIT 3
        """,
        [suspect, pat],
    ).fetchall()

    if not rows:
        rows = case.con.execute(
            """
            SELECT row_id, timestamp, container_name, message
            FROM logs
            WHERE container_name = ?
            ORDER BY timestamp ASC
            LIMIT 2
            """,
            [suspect],
        ).fetchall()
        reply_key = "BUSINESS_AS_USUAL" if rows else "NOTHING_IN_MY_LOG"
    else:
        reply_key = "HERE_IS_MY_LOG"

    lines = [
        {
            "row_id": int(r[0]),
            "line_id": f"L{int(r[0])}",
            "timestamp": int(r[1]),
            "time": hhmmss(int(r[1])),
            "container_name": r[2],
            "message": r[3],
        }
        for r in reversed(rows)
    ]
    return TurnResult(
        case_id=case.case_id,
        suspect=suspect,
        question=question,
        reply_key=reply_key,
        reply_text=voice_line(suspect, reply_key, ""),
        points_to="",
        line_ids=[ln["line_id"] for ln in lines],
        lines=lines,
        retries=0,
        fallback=False,
        model="duckdb-stub",
    )


class AskRequest(BaseModel):
    suspect: str = Field(..., min_length=1, max_length=64)
    question: str = Field(..., min_length=1, max_length=4000)


class PinRequest(BaseModel):
    line_id: str = Field(..., min_length=2, max_length=24)


class ExplainRequest(BaseModel):
    suspect: str = Field(..., min_length=1, max_length=64)
    line_id: str = Field(..., min_length=1, max_length=24)


class WarrantRequest(BaseModel):
    suspect: str = Field(..., min_length=1, max_length=64)
    pin_ids: list[str] = Field(default_factory=list, max_length=12)


app = FastAPI(title="The Suspects", docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=str(WEB)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(WEB / "index.html")


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "tracing_enabled": tracer.enabled,
        "stub_mode": STUB_MODE,
        "max_questions_per_case": MAX_QUESTIONS_PER_CASE,
        "max_question_chars": MAX_QUESTION_CHARS,
    }


@app.get("/api/cases")
def list_cases() -> dict[str, Any]:
    items = []
    for cid, meta in CASE_META.items():
        case = get_case_log(cid)
        items.append(
            {
                "case_id": cid,
                "label": meta["label"],
                "title": meta["title"],
                "symptom": meta["symptom"],
                "window_start": hhmmss(case.min_ts),
                "window_end": hhmmss(case.max_ts),
                "suspect_count": len(case.services),
            }
        )
    return {"cases": items}


@app.get("/api/cases/{case_id}")
def get_case(
    case_id: str,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    case = get_case_log(case_id)
    meta = CASE_META[case_id]
    player = get_player(request, response, x_session_id)
    state = player.for_case(case_id)

    counts = dict(
        case.con.execute(
            "SELECT container_name, count(*) FROM logs GROUP BY container_name"
        ).fetchall()
    )
    suspects = [
        {"name": svc, "line_count": int(counts.get(svc, 0))}
        for svc in case.services
    ]

    return {
        "session_id": player.session_id,
        "case_id": case_id,
        "label": meta["label"],
        "title": meta["title"],
        "symptom": meta["symptom"],
        "window_start": hhmmss(case.min_ts),
        "window_end": hhmmss(case.max_ts),
        "suspects": suspects,
        "starters": meta["starters"],
        "pins": (pins := sorted_pins(state)),
        "mismatches": find_mismatches(case, pins),
        "history": state.history,
        "questions_asked": state.questions_asked,
        "warrant": state.warrant_result,
    }


@app.post("/api/cases/{case_id}/ask")
def ask_suspect(
    case_id: str,
    body: AskRequest,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    case = get_case_log(case_id)
    suspect = body.suspect.strip()
    question = body.question.strip()
    if suspect not in case.services:
        raise HTTPException(status_code=400, detail="Unknown suspect for this case.")

    if not question:
        raise HTTPException(status_code=400, detail="Type a question first.")
    if len(question) > MAX_QUESTION_CHARS:
        raise HTTPException(
            status_code=400,
            detail=f"Question too long ({len(question)} chars). Keep it under {MAX_QUESTION_CHARS} characters.",
        )

    player = get_player(request, response, x_session_id)
    state = player.for_case(case_id)

    if state.questions_asked >= MAX_QUESTIONS_PER_CASE:
        return JSONResponse(
            status_code=429,
            content={
                "detail": (
                    f"You have used all {MAX_QUESTIONS_PER_CASE} questions for this case. "
                    "Pin the evidence you have and sign a warrant, or reset the case to start over."
                ),
                "questions_asked": state.questions_asked,
                "max_questions_per_case": MAX_QUESTIONS_PER_CASE,
            },
        )

    cached = False
    key = answer_cache_key(case_id, suspect, question)
    with tracer.span(
        "suspect.ask",
        {
            "case_id": case_id,
            "suspect": suspect,
            "question_len": len(question),
            "model": "duckdb-stub" if STUB_MODE else WEB_MODEL,
        },
    ) as span:
        hit = cached_answer(key)
        if hit is not None:
            result = hit
            cached = True
        elif STUB_MODE:
            result = stub_ask(case, suspect, question)
            store_answer(key, result)
        else:
            if suspect not in state.sessions:
                state.sessions[suspect] = SuspectSession(case, suspect, model=WEB_MODEL)
            try:
                result = state.sessions[suspect].ask(question)
            except Exception as exc:
                # SuspectSession.ask already falls back to the safe fixed reply when
                # the model fails. If anything still escapes, do the same here
                # instead of returning a 502 or 503.
                result = safe_unavailable_turn(get_case_log(case_id), suspect, question)
            if not is_model_unavailable(result):
                store_answer(key, result)

        span.attributes["cached"] = cached
        span.attributes["reply_key"] = result.reply_key
        span.attributes["line_count"] = len(result.lines)
        span.attributes["retries"] = result.retries
        span.attributes["fallback"] = result.fallback

    state.questions_asked += 1
    lines_out = []
    for ln in result.lines:
        state.shown_lines[ln["line_id"]] = ln
        lines_out.append(serialize_line(ln))

    turn_payload = {
        "question": question,
        "suspect": suspect,
        "reply_key": result.reply_key,
        "reply_text": result.reply_text,
        "points_to": result.points_to,
        "lines": lines_out,
        "asked_at": time.strftime("%H:%M:%S", time.gmtime()),
    }
    state.history.setdefault(suspect, []).append(turn_payload)

    tracer.record_eval_signal(
        "suspect_grounding",
        {
            "case_id": case_id,
            "suspect": suspect,
            "reply_key": result.reply_key,
            "verified_lines": len(lines_out),
            "fallback": result.fallback,
        },
    )

    return {
        "turn": turn_payload,
        "questions_asked": state.questions_asked,
        "questions_left": max(0, MAX_QUESTIONS_PER_CASE - state.questions_asked),
        "max_questions_per_case": MAX_QUESTIONS_PER_CASE,
        "cached": cached,
        "pins": (pins := sorted_pins(state)),
        "mismatches": find_mismatches(case, pins),
    }


@app.post("/api/cases/{case_id}/pin")
def toggle_pin(
    case_id: str,
    body: PinRequest,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    case = get_case_log(case_id)
    player = get_player(request, response, x_session_id)
    state = player.for_case(case_id)

    row_id = parse_line_id(body.line_id)
    if row_id is None:
        raise HTTPException(status_code=400, detail="Invalid line ID.")
    line_id = f"L{row_id}"

    if line_id in state.pins:
        del state.pins[line_id]
        pinned = False
    else:
        ln = state.shown_lines.get(line_id) or case.lookup(row_id)
        if ln is None:
            raise HTTPException(status_code=404, detail="Log line not found.")
        state.pins[line_id] = ln
        pinned = True

    pins = sorted_pins(state)
    return {
        "line_id": line_id,
        "pinned": pinned,
        "pins": pins,
        "mismatches": find_mismatches(case, pins),
    }


@app.post("/api/cases/{case_id}/warrant")
def sign_warrant(
    case_id: str,
    body: WarrantRequest,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    case = get_case_log(case_id)
    player = get_player(request, response, x_session_id)
    state = player.for_case(case_id)

    suspect = body.suspect.strip()
    if suspect not in case.services:
        raise HTTPException(status_code=400, detail="Unknown suspect.")

    own_pins = [p for p in state.pins.values() if p["container_name"] == suspect]
    if not own_pins:
        raise HTTPException(
            status_code=400,
            detail=f"Pin at least one log line from {suspect} before signing a warrant.",
        )

    # Filter cited exhibit IDs to actual pinned lines (default to suspect's pins)
    cited_ids = [lid for lid in body.pin_ids if lid in state.pins]
    if not cited_ids:
        cited_ids = [p["line_id"] for p in own_pins[:2]]

    secret = load_private_answer(case_id)
    culprit = str(secret["culprit"])
    inject_ts = int(secret["inject_time"])
    naive = get_naive_baseline(case_id)
    correct = suspect == culprit
    elapsed_sec = max(1, int(time.time() - state.started_at))

    # NOTE: real_folder is intentionally NEVER included in the response.
    meta = CASE_META[case_id]
    share_card = build_share_card(meta["label"], correct, state.questions_asked, elapsed_sec)
    reveal = {
        "accused": suspect,
        "cited_pin_ids": cited_ids,
        "correct": correct,
        "culprit": culprit,
        "inject_time": hhmmss(inject_ts),
        "root_cause_excerpt": guilty_line_excerpt(case, secret),
        "reveal_story": REVEAL_STORIES.get(case_id, ""),
        "questions_asked": state.questions_asked,
        "elapsed_seconds": elapsed_sec,
        "share_card": share_card,
        "naive_baseline": {
            "service": naive["service"],
            "error_lines": naive["error_lines"],
            "correct": naive["service"] == culprit,
        },
    }
    state.warrant_result = reveal

    tracer.record_eval_signal(
        "warrant_signed",
        {
            "case_id": case_id,
            "accused": suspect,
            "correct": correct,
            "questions_asked": state.questions_asked,
            "naive_fooled": naive["service"] != culprit,
        },
    )

    return {"warrant": reveal, "share_card": share_card}


@app.post("/api/cases/{case_id}/reset")
def reset_case(
    case_id: str,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    get_case_log(case_id)
    player = get_player(request, response, x_session_id)
    player.cases[case_id] = CasePlayerState()
    return {"ok": True}


# ---------------------------------------------------------------- The Rookie
# The Rookie questions suspects through the same engine as the player, keeps a
# notebook, and proposes a warrant. It never signs. The human signs through
# POST /api/cases/{case_id}/warrant.

ROOKIE_MODEL = os.environ.get("ROOKIE_MODEL", "").strip() or DEFAULT_SUSPECT_MODEL


def _rookie_briefing(case_id: str, case: CaseLog) -> dict[str, Any]:
    meta = CASE_META[case_id]
    return {
        "label": meta["label"],
        "title": meta["title"],
        "symptom": meta["symptom"],
        "window_start": hhmmss(case.min_ts),
        "window_end": hhmmss(case.max_ts),
    }


def _rookie_ask(case: CaseLog, state: CasePlayerState) -> Any:
    def ask(suspect: str, question: str) -> TurnResult:
        with tracer.span(
            "suspect.ask",
            {
                "case_id": case.case_id,
                "suspect": suspect,
                "asked_by": "rookie",
                "model": "duckdb-stub" if STUB_MODE else WEB_MODEL,
            },
        ):
            key = answer_cache_key(case.case_id, suspect, question)
            hit = cached_answer(key)
            if hit is not None:
                return hit
            if STUB_MODE:
                result = stub_ask(case, suspect, question)
            else:
                if suspect not in state.rookie_sessions:
                    state.rookie_sessions[suspect] = SuspectSession(case, suspect, model=WEB_MODEL)
                result = state.rookie_sessions[suspect].ask(question)
            if not is_model_unavailable(result):
                store_answer(key, result)
            return result

    return ask


def _rookie_state(case_id: str, request: Request, response: Response, x_session_id: str | None) -> tuple[CaseLog, CasePlayerState]:
    case = get_case_log(case_id)
    player = get_player(request, response, x_session_id)
    return case, player.for_case(case_id)


def _model_error(exc: Exception) -> HTTPException:
    msg = str(exc)
    if "429" in msg or "rate" in msg.lower() or "quota" in msg.lower():
        return HTTPException(status_code=503, detail="Model rate limit hit. Wait a moment and try again.")
    return HTTPException(status_code=502, detail="The Rookie could not reach its model right now.")


@app.post("/api/cases/{case_id}/rookie/start")
def rookie_start(
    case_id: str,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    case, state = _rookie_state(case_id, request, response, x_session_id)
    state.rookie_sessions = {}
    with tracer.span("rookie.plan", {"case_id": case_id, "stub": STUB_MODE}) as span:
        state.rookie = rookie_agent.start_run(
            case_id,
            list(case.services),
            _rookie_briefing(case_id, case),
            STUB_MODE,
            ROOKIE_MODEL,
        )
        span.attributes["plan_steps"] = len(state.rookie.plan)
    return {"rookie": state.rookie.view()}


@app.get("/api/cases/{case_id}/rookie")
def rookie_get(
    case_id: str,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    _, state = _rookie_state(case_id, request, response, x_session_id)
    return {"rookie": state.rookie.view() if state.rookie else None}


def _ensure_rookie(case_id: str, case: CaseLog, state: CasePlayerState) -> RookieRun:
    if state.rookie is None:
        with tracer.span("rookie.plan", {"case_id": case_id, "stub": STUB_MODE}):
            state.rookie = rookie_agent.start_run(
                case_id,
                list(case.services),
                _rookie_briefing(case_id, case),
                STUB_MODE,
                ROOKIE_MODEL,
            )
    return state.rookie


@app.post("/api/cases/{case_id}/rookie/step")
def rookie_step(
    case_id: str,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    case, state = _rookie_state(case_id, request, response, x_session_id)
    run = _ensure_rookie(case_id, case, state)
    before = run.questions_used
    was = run.status
    try:
        with tracer.span("rookie.step", {"case_id": case_id, "stub": STUB_MODE}) as span:
            rookie_agent.step(run, _rookie_ask(case, state))
            span.attributes["questions_used"] = run.questions_used
            span.attributes["asked"] = run.questions_used - before
            span.attributes["status"] = run.status
    except Exception as exc:
        raise _model_error(exc) from exc
    if run.status == "proposed" and was != "proposed" and run.proposed_warrant:
        tracer.record_eval_signal(
            "rookie_propose_warrant",
            {
                "case_id": case_id,
                "suspect": run.proposed_warrant["suspect"],
                "questions_used": run.questions_used,
                "signed": False,
            },
        )
        with tracer.span(
            "rookie.propose_warrant",
            {"case_id": case_id, "suspect": run.proposed_warrant["suspect"], "questions_used": run.questions_used},
        ):
            pass
    return {"rookie": run.view()}


@app.post("/api/cases/{case_id}/rookie/run")
def rookie_run(
    case_id: str,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    case, state = _rookie_state(case_id, request, response, x_session_id)
    run = _ensure_rookie(case_id, case, state)
    was = run.status
    try:
        guard = 0
        while run.status != "proposed" and guard <= rookie_agent.BUDGET + 2:
            with tracer.span("rookie.step", {"case_id": case_id, "stub": STUB_MODE}) as span:
                rookie_agent.step(run, _rookie_ask(case, state))
                span.attributes["questions_used"] = run.questions_used
                span.attributes["status"] = run.status
            guard += 1
        if run.status != "proposed":
            rookie_agent.run_to_proposal(run, _rookie_ask(case, state))
    except Exception as exc:
        raise _model_error(exc) from exc
    if run.status == "proposed" and was != "proposed" and run.proposed_warrant:
        with tracer.span(
            "rookie.propose_warrant",
            {"case_id": case_id, "suspect": run.proposed_warrant["suspect"], "questions_used": run.questions_used},
        ):
            pass
    return {"rookie": run.view()}


@app.post("/api/cases/{case_id}/rookie/reset")
def rookie_reset(
    case_id: str,
    request: Request,
    response: Response,
    x_session_id: str | None = Header(default=None),
) -> dict[str, Any]:
    _, state = _rookie_state(case_id, request, response, x_session_id)
    state.rookie = None
    state.rookie_sessions = {}
    return {"ok": True, "rookie": None}


# ---------------------------------------------------------------- plain-English note
# The only model-written text in the app. The line always comes from DuckDB by
# (case, suspect, line_id); client text is never explained. The note is shown only
# if Future AGI faithfulness passes against that exact log line.

def _note_response(case_id: str, suspect: str, line_id: str, result: dict[str, Any], cached: bool) -> dict[str, Any]:
    shown = bool(result.get("shown"))
    return {
        "case_id": case_id,
        "suspect": suspect,
        "line_id": line_id,
        "shown": shown,
        "note": result.get("note") if shown else None,
        "label": NOTE_LABEL,
        "cached": cached,
    }


@app.post("/api/cases/{case_id}/explain")
def explain_line(case_id: str, body: ExplainRequest) -> dict[str, Any]:
    case = get_case_log(case_id)
    suspect = body.suspect.strip()
    row_id = parse_line_id(body.line_id)
    row = case.lookup(row_id) if row_id is not None else None
    if suspect not in case.services or row is None or row["container_name"] != suspect:
        raise HTTPException(status_code=404, detail="Log line not found for this suspect.")
    line_id = row["line_id"]
    mode = "stub" if STUB_MODE else f"live:{WEB_MODEL}"
    key = (case_id, suspect, line_id, mode)

    with tracer.span(
        "note.explain",
        {"case_id": case_id, "suspect": suspect, "line_id": line_id, "mode": mode},
    ) as span:
        hit = explain.cache_get(key)
        if hit is not None:
            span.attributes["cached"] = True
            span.attributes["faithfulness_passed"] = bool(hit.get("shown"))
            if hit.get("score") is not None:
                span.attributes["faithfulness_score"] = float(hit["score"])
            return _note_response(case_id, suspect, line_id, hit, True)

        message = row["message"]
        if not explain.flat(message):
            result = {"shown": False, "note": None, "score": None}
            explain.cache_put(key, result)
            span.attributes["cached"] = False
            span.attributes["faithfulness_passed"] = False
            return _note_response(case_id, suspect, line_id, result, False)

        note, cacheable = explain.build_note(message, suspect, STUB_MODE, WEB_MODEL)
        try:
            verdict = explain.score_faithfulness(note, message) if note else {"passed": False, "score": None}
        except Exception:
            verdict = {"passed": False, "score": None}
        shown = bool(note) and verdict["passed"] is True
        result = {"shown": shown, "note": note if shown else None, "score": verdict.get("score")}
        if cacheable:
            explain.cache_put(key, result)
        span.attributes["cached"] = False
        span.attributes["faithfulness_passed"] = shown
        if verdict.get("score") is not None:
            span.attributes["faithfulness_score"] = float(verdict["score"])
    return _note_response(case_id, suspect, line_id, result, False)

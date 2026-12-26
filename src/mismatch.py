#!/usr/bin/env python3
"""Code-only 'Stories don't match' board check (zero model calls).

For each pinned error/warning line from service A that mentions another suspect
service B in the same case, query DuckDB for whether B logged any error/warning
within +-30 seconds of A's timestamp. If B logged none, emit a neutral mismatch
flag without accusing B or saying anyone is lying.
"""

from __future__ import annotations

import re
from typing import Any

from suspect_agent import CaseLog, hhmmss

ERROR_PATTERN_SQL = (
    r"\b(error|errors|fail|failed|failure|exception|timeout|timed out|"
    r"refused|500|unable|cannot|not supported|overflow|warn|warning)\b|can't"
)
ERROR_RE = re.compile(ERROR_PATTERN_SQL, re.I)

# Clean aliases for suspect services (exact service name is always checked).
# '-db' services only match by exact name so 'cart' never matches 'carts-db'.
SERVICE_ALIASES: dict[str, tuple[str, ...]] = {
    "cartservice": ("cart", "carts"),
    "carts": ("cart",),
    "paymentservice": ("payment",),
    "currencyservice": ("currency",),
    "emailservice": ("email",),
    "checkoutservice": ("checkout",),
    "shippingservice": ("shipping",),
    "recommendationservice": ("recommendation",),
    "frontend": ("front-end",),
    "front-end": ("frontend",),
    "orders": ("order",),
}


def _service_terms(service: str) -> tuple[str, ...]:
    aliases = SERVICE_ALIASES.get(service, ())
    return (service, *aliases)


def _mentions_any(text: str, terms: tuple[str, ...]) -> bool:
    for term in terms:
        pat = r"(?<![A-Za-z0-9_-])" + re.escape(term) + r"(?![A-Za-z0-9_-])"
        if re.search(pat, text, flags=re.I) is not None:
            return True
    return False


def mentioned_services(message: str, from_service: str, all_services: list[str]) -> list[str]:
    """Return other services in the same case mentioned in a log message."""
    if not message:
        return []
    hits: list[str] = []
    for svc in all_services:
        if svc == from_service:
            continue
        if _mentions_any(message, _service_terms(svc)):
            hits.append(svc)
    return hits


def is_error_line(message: str | None) -> bool:
    return bool(message and ERROR_RE.search(message))


def service_has_trouble_near(
    case: CaseLog,
    service: str,
    timestamp: int,
    window_sec: int = 30,
) -> bool:
    row = case.con.execute(
        """
        SELECT count(*)
        FROM logs
        WHERE container_name = ?
          AND abs(timestamp - ?) <= ?
          AND regexp_matches(lower(coalesce(message, '')), ?)
        """,
        [service, int(timestamp), int(window_sec), ERROR_PATTERN_SQL],
    ).fetchone()
    return bool(row and int(row[0]) > 0)


def find_mismatches(
    case: CaseLog,
    pins: list[dict[str, Any]],
    window_sec: int = 30,
) -> list[dict[str, Any]]:
    """Return neutral mismatch flags for pinned error lines whose target was quiet."""
    mismatches: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()

    for ln in pins:
        svc_a = str(ln.get("container_name") or "")
        msg = str(ln.get("message") or "")
        if not svc_a or not is_error_line(msg):
            continue
        ts = int(ln["timestamp"])
        for svc_b in mentioned_services(msg, svc_a, case.services):
            pair = (svc_a, svc_b)
            if pair in seen_pairs:
                continue
            if not service_has_trouble_near(case, svc_b, ts, window_sec=window_sec):
                seen_pairs.add(pair)
                mismatches.append(
                    {
                        "line_id": str(ln["line_id"]),
                        "time": str(ln.get("time") or hhmmss(ts)),
                        "from_service": svc_a,
                        "mentioned_service": svc_b,
                        "window_seconds": int(window_sec),
                        "message": (
                            f"{svc_a} logged trouble mentioning {svc_b}. "
                            f"{svc_b}'s log shows no trouble within {int(window_sec)}s."
                        ),
                    }
                )
    return mismatches

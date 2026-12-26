#!/usr/bin/env python3
"""Inspect RCAEval logs for the 3 neutral cases. Answers stay in data/private_answers.json."""

from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
CASES = ROOT / "data" / "cases"
PRIVATE = ROOT / "data" / "private_answers.json"

# Lines a person would treat as errors or warnings.
ERROR_RE = (
    r"(?i)(\bERROR\b|\bWARN\b|\bWARNING\b|\bFATAL\b|exception|"
    r"request error|\bfail|refused|timeout|unavailable|panic)"
)
# Spring startup INFO that only mentions the /error route or ExceptionHandler.
INFO_NOISE_RE = r'(?i)\bINFO\b.*(Mapped "\{/error|/error\]|ExceptionHandler)'


def norm(msg: str) -> str:
    s = msg.replace("\r", " ").replace("\n", " | ")
    s = re.sub(r"\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?", "<ts>", s)
    s = re.sub(r"\b[0-9a-f]{8,}\b", "<id>", s, flags=re.I)
    s = re.sub(r"\b\d+\b", "<n>", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def snippet(msg: str, n: int = 180) -> str:
    s = re.sub(r"\s+", " ", msg.replace("\n", " | ")).strip()
    return s if len(s) <= n else s[: n - 1] + "…"


def inject_seconds(raw: str) -> int:
    value = int(str(raw).strip())
    # inject_time.txt is seconds; guard if a file ever stores ns/ms.
    if value > 10**14:
        return value // 10**9
    if value > 10**11:
        return value // 10**3
    return value


def accuse(scores: dict[str, int]) -> tuple[str | None, int]:
    if not scores or max(scores.values()) <= 0:
        return None, 0
    best = max(scores.values())
    winners = sorted(svc for svc, n in scores.items() if n == best)
    return winners[0], best


def main() -> None:
    answers = json.loads(PRIVATE.read_text(encoding="utf-8"))
    con = duckdb.connect()

    for meta in answers:
        case_id = meta["case_id"]
        culprit = meta["culprit"]
        inj = inject_seconds(meta["inject_time"])
        path = CASES / case_id / "logs.parquet"

        print("=" * 78)
        print(f"{case_id}  (answer checked privately)")
        print(f"inject_time={inj}  log timestamp unit=seconds")

        totals = dict(
            con.execute(
                f"SELECT container_name, count(*) FROM '{path}' GROUP BY 1"
            ).fetchall()
        )
        rows = con.execute(
            f"""
            SELECT container_name, timestamp, message
            FROM '{path}'
            WHERE regexp_matches(message, '{ERROR_RE}')
              AND NOT regexp_matches(message, '{INFO_NOISE_RE}')
            """
        ).fetchall()

        err_before: dict[str, int] = defaultdict(int)
        err_after: dict[str, int] = defaultdict(int)
        new_lines: dict[str, int] = defaultdict(int)
        templates: dict[tuple[str, str], dict] = {}

        for svc, ts, msg in rows:
            key = (svc, norm(msg))
            slot = templates.setdefault(
                key, {"before": 0, "after": 0, "first_after": None, "sample": msg}
            )
            if ts < inj:
                err_before[svc] += 1
                slot["before"] += 1
            else:
                err_after[svc] += 1
                slot["after"] += 1
                if slot["first_after"] is None or ts < slot["first_after"]:
                    slot["first_after"] = ts

        new_templates: dict[str, list] = defaultdict(list)
        for (svc, _tmpl), slot in templates.items():
            if slot["before"] == 0 and slot["after"] > 0:
                new_lines[svc] += slot["after"]
                new_templates[svc].append(slot)

        services = sorted(totals)
        print()
        print(
            f"{'service':24} {'lines':>7} {'err_before':>11} {'err_after':>10} "
            f"{'new_err_lines':>14} {'increase':>9}"
        )
        increase: dict[str, int] = {}
        for svc in services:
            inc = max(0, err_after[svc] - err_before[svc])
            increase[svc] = inc
            print(
                f"{svc:24} {totals[svc]:7d} {err_before[svc]:11d} {err_after[svc]:10d} "
                f"{new_lines[svc]:14d} {inc:9d}"
            )

        print()
        print("top 5 unique new error lines after inject_time (template unseen before):")
        any_new = False
        for svc in services:
            items = sorted(new_templates[svc], key=lambda s: (-s["after"], s["first_after"] or 0))
            if not items:
                continue
            any_new = True
            print(f"  [{svc}]")
            for slot in items[:5]:
                print(
                    f"    n={slot['after']} first={slot['first_after']} {snippet(slot['sample'])}"
                )
        if not any_new:
            print("  (none)")

        raw_rival, raw_n = accuse({svc: err_after[svc] for svc in services})
        novel_rival, novel_n = accuse({svc: new_lines[svc] for svc in services})
        inc_rival, inc_n = accuse(increase)

        print()
        print(
            f"simple rival, most error-like lines after inject: "
            f"{raw_rival} ({raw_n})  matches culprit={raw_rival == culprit}"
        )
        print(
            f"simple rival, most NEW error lines (template unseen before): "
            f"{novel_rival} ({novel_n})  matches culprit={novel_rival == culprit}"
        )
        print(
            f"simple rival, biggest increase vs before: "
            f"{inc_rival} ({inc_n})  matches culprit={inc_rival == culprit}"
        )
        print(f"real culprit: {culprit}")
        complainers_after = [svc for svc in services if err_after[svc] > 0]
        complainers_new = [svc for svc in services if new_lines[svc] > 0]
        print(f"services with error-like lines after inject: {complainers_after}")
        print(f"services with new error templates after inject: {complainers_new}")
        if meta.get("root_cause"):
            print(f"root_cause.txt: {snippet(meta['root_cause'], 240)}")
        print()


if __name__ == "__main__":
    main()

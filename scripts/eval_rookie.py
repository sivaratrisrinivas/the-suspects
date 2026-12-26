#!/usr/bin/env python3
"""The Rookie vs the simple rival. Default: stub mode, no model calls, no keys.

Code checks, one per failure mode:
- wrong suspect: the proposed suspect is not the real culprit (answer key, read
  only here in the eval, never by the Rookie)
- bad citation: a cited line_id is missing from DuckDB, belongs to another
  service, or was never shown to the Rookie by that suspect
- over budget: more than 10 questions
- self-signed: the proposal claims to be signed, or the case is revealed
  before a human signs
- leak: a folder name, inject time, or answer field appears in a Rookie response

The simple rival always accuses the service with the most error lines, using the
same count the verdict screen shows (src/server.py get_naive_baseline).

Writes docs/rookie-eval.json. Exit 1 if any Rookie invariant fails or a
checker self-test misses a known-bad input.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))

LIVE = "--live" in sys.argv
if not LIVE:
    os.environ["SUSPECT_STUB_MODE"] = "1"

import server  # noqa: E402
import rookie_agent  # noqa: E402
from suspect_agent import CaseLog, parse_line_id  # noqa: E402
from run_fi_evals import find_leaks, leak_strings  # noqa: E402

OUT = ROOT / "docs" / "rookie-eval.json"
PRIVATE = ROOT / "data" / "private_answers.json"
CASES = ("case-01", "case-02", "case-03")


def answers() -> dict[str, str]:
    return {r["case_id"]: str(r["culprit"]) for r in json.loads(PRIVATE.read_text(encoding="utf-8"))}


def check_citations(case: CaseLog, run: Any, proposal: dict[str, Any]) -> list[str]:
    bad = []
    suspect = proposal.get("suspect")
    ids = proposal.get("line_ids") or []
    if not ids:
        bad.append("no cited line")
    for lid in ids:
        row = parse_line_id(lid)
        real = case.lookup(row) if row is not None else None
        if real is None:
            bad.append(f"{lid} not in DuckDB")
            continue
        if real["container_name"] != suspect:
            bad.append(f"{lid} belongs to {real['container_name']}, not {suspect}")
        seen = run.seen.get(lid)
        if seen is None or seen["container_name"] != suspect:
            bad.append(f"{lid} was never shown to the Rookie by {suspect}")
    return bad


def play(case_id: str, stub: bool) -> tuple[Any, list[dict[str, Any]]]:
    case = server.get_case_log(case_id)
    sessions: dict[str, Any] = {}

    def ask(suspect: str, question: str) -> Any:
        if stub:
            return server.stub_ask(case, suspect, question)
        if suspect not in sessions:
            sessions[suspect] = server.SuspectSession(case, suspect, model=server.WEB_MODEL)
        return sessions[suspect].ask(question)

    run = rookie_agent.start_run(
        case_id,
        list(case.services),
        server._rookie_briefing(case_id, case),
        stub,
        server.ROOKIE_MODEL,
    )
    views = [run.view()]
    guard = 0
    while run.status != "proposed" and guard <= rookie_agent.BUDGET + 2:
        views.append(rookie_agent.step(run, ask))
        guard += 1
    return run, views


def self_tests(case: CaseLog) -> list[dict[str, Any]]:
    tests = []

    class FakeRun:
        def __init__(self, seen: dict[str, Any]) -> None:
            self.seen = seen

    real_id = None
    rows = case.con.execute(
        "SELECT row_id FROM logs WHERE container_name = 'cartservice' ORDER BY row_id LIMIT 1"
    ).fetchone()
    real_id = f"L{rows[0]}"
    other = case.con.execute(
        "SELECT row_id FROM logs WHERE container_name <> 'cartservice' ORDER BY row_id LIMIT 1"
    ).fetchone()[0]
    seen = {real_id: {"container_name": "cartservice"}, f"L{other}": {"container_name": "frontend"}}

    def t(name: str, caught: bool) -> None:
        tests.append({"test": name, "known_bad_caught": bool(caught)})

    t("good citation passes", not check_citations(case, FakeRun(seen), {"suspect": "cartservice", "line_ids": [real_id]}))
    t("invented citation", bool(check_citations(case, FakeRun(seen), {"suspect": "cartservice", "line_ids": ["L99999999"]})))
    t("citation from another service", bool(check_citations(case, FakeRun(seen), {"suspect": "cartservice", "line_ids": [f"L{other}"]})))
    t("citation never shown to the Rookie", bool(check_citations(case, FakeRun({}), {"suspect": "cartservice", "line_ids": [real_id]})))
    t("no citation at all", bool(check_citations(case, FakeRun(seen), {"suspect": "cartservice", "line_ids": []})))
    secrets = leak_strings()
    if secrets["folders"]:
        t("folder name in Rookie payload", bool(find_leaks({"plan": secrets["folders"][0]}, secrets, True)))
    t("culprit field in Rookie payload", bool(find_leaks({"proposed_warrant": {"culprit": "x"}}, secrets, True)))
    return tests


def main() -> int:
    stub = not LIVE
    key = answers()
    secrets = leak_strings()
    rows = []
    for cid in CASES:
        case = server.get_case_log(cid)
        run, views = play(cid, stub)
        proposal = run.proposed_warrant or {}
        leaks = []
        for v in views:
            leaks.extend(find_leaks(v, secrets, True))
        naive = server.get_naive_baseline(cid)
        cites = check_citations(case, run, proposal)
        rows.append(
            {
                "case_id": cid,
                "mode": "stub" if stub else "live",
                "rookie_suspect": proposal.get("suspect"),
                "rookie_line_ids": proposal.get("line_ids"),
                "rookie_questions": run.questions_used,
                "rookie_correct": proposal.get("suspect") == key[cid],
                "rookie_signed_itself": bool(proposal.get("signed")),
                "bad_citations": cites,
                "over_budget": run.questions_used > rookie_agent.BUDGET,
                "leaks": sorted(set(leaks)),
                "naive_suspect": naive["service"],
                "naive_error_lines": naive["error_lines"],
                "naive_correct": naive["service"] == key[cid],
                "status": run.status,
                "fallback_used": run.fallback_used,
            }
        )

    tests = self_tests(server.get_case_log("case-01"))
    n = len(rows)
    summary = {
        "mode": "stub (SUSPECT_STUB_MODE=1, suspects answer by keyword search, Rookie uses its fixed routine)"
        if stub
        else f"live ({server.ROOKIE_MODEL})",
        "cases": n,
        "rookie_solved": f"{sum(r['rookie_correct'] for r in rows)}/{n}",
        "naive_rival_solved": f"{sum(r['naive_correct'] for r in rows)}/{n}",
        "rookie_bad_citations": sum(len(r["bad_citations"]) for r in rows),
        "rookie_over_budget": sum(r["over_budget"] for r in rows),
        "rookie_self_signed": sum(r["rookie_signed_itself"] for r in rows),
        "rookie_response_leaks": sum(len(r["leaks"]) for r in rows),
        "checker_self_tests_caught": f"{sum(t['known_bad_caught'] for t in tests)}/{len(tests)}",
    }

    print(f"Mode: {summary['mode']}")
    print(f"{'case':<8} {'rookie':<14} {'q':>2} {'ok':<4} {'naive rival':<14} {'ok':<4} invariants")
    for r in rows:
        inv = []
        if r["bad_citations"]:
            inv.append("bad citations: " + "; ".join(r["bad_citations"]))
        if r["over_budget"]:
            inv.append("over budget")
        if r["rookie_signed_itself"]:
            inv.append("self-signed")
        if r["leaks"]:
            inv.append("leaks: " + ", ".join(r["leaks"]))
        if r["status"] != "proposed":
            inv.append("no proposal")
        print(
            f"{r['case_id']:<8} {str(r['rookie_suspect']):<14} {r['rookie_questions']:>2} "
            f"{'yes' if r['rookie_correct'] else 'no':<4} {r['naive_suspect']:<14} "
            f"{'yes' if r['naive_correct'] else 'no':<4} {'; '.join(inv) or 'ok'}"
        )
    print()
    for k, v in summary.items():
        print(f"{k:<28} {v}")
    print("Checker self-tests:")
    for t in tests:
        print(f"  {'OK ' if t['known_bad_caught'] else 'BAD'}  {t['test']}")

    OUT.write_text(
        json.dumps(
            {
                "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "summary": summary,
                "cases": rows,
                "checker_self_tests": tests,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print("wrote", OUT.relative_to(ROOT))

    failed = (
        any(r["bad_citations"] or r["over_budget"] or r["rookie_signed_itself"] or r["leaks"] or r["status"] != "proposed" for r in rows)
        or not all(t["known_bad_caught"] for t in tests)
    )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Terminal interrogation for The Suspects.

Play case-01, case-02, or case-03. Suspects answer only with verified log lines.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from suspect_agent import CaseLog, SuspectSession, format_turn, parse_line_id  # noqa: E402

PRIVATE = ROOT / "data" / "private_answers.json"

HELP = """Commands:
  suspects                         list suspects
  ask <suspect> <question>         question one suspect
  pin <line-id>                    pin a line you were shown
  board                            show pinned lines, sorted by time
  accuse <suspect>                 accuse, using a pin from that suspect
  reveal                           show the answer after an accusation
  help                             show this help
  quit                             leave
"""


def load_private(case_id: str) -> dict | None:
    if not PRIVATE.exists():
        return None
    rows = json.loads(PRIVATE.read_text(encoding="utf-8"))
    for row in rows:
        if row.get("case_id") == case_id:
            return row
    return None


def choose_case() -> str:
    print("The Suspects")
    print("Pick a case: case-01, case-02, case-03")
    while True:
        raw = input("case> ").strip()
        if raw in {"case-01", "case-02", "case-03", "1", "2", "3"}:
            if raw in {"1", "2", "3"}:
                return f"case-0{raw}"
            return raw
        if raw in {"quit", "exit"}:
            raise SystemExit(0)
        print("Type case-01, case-02, or case-03.")


def main() -> None:
    case_id = choose_case()
    case = CaseLog(case_id)
    sessions: dict[str, SuspectSession] = {}
    shown: dict[str, dict] = {}
    pins: list[dict] = []
    questions = 0
    accused: str | None = None
    started = time.time()

    print()
    print(f"{case_id}")
    print("Customers are getting errors. Question the services. They can only point at their own logs.")
    print("Suspects:", ", ".join(case.services))
    print("Type help for commands.")
    print()

    while True:
        try:
            raw = input("> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not raw:
            continue
        cmd, _, rest = raw.partition(" ")
        cmd = cmd.lower()
        rest = rest.strip()

        if cmd in {"quit", "exit"}:
            break
        if cmd == "help":
            print(HELP)
            continue
        if cmd == "suspects":
            print(", ".join(case.services))
            continue
        if cmd == "ask":
            suspect, _, question = rest.partition(" ")
            suspect = suspect.strip()
            question = question.strip()
            if suspect not in case.services or not question:
                print("Usage: ask <suspect> <question>")
                print("Suspects:", ", ".join(case.services))
                continue
            if suspect not in sessions:
                sessions[suspect] = SuspectSession(case, suspect)
            try:
                result = sessions[suspect].ask(question)
            except Exception as exc:
                print("The suspect could not be reached.", str(exc)[:180])
                continue
            questions += 1
            print(format_turn(result))
            for ln in result.lines:
                shown[ln["line_id"]] = ln
            continue
        if cmd == "pin":
            lid = rest.strip().upper()
            if not lid.startswith("L"):
                lid = "L" + lid
            if lid not in shown:
                print("You can only pin a line a suspect has shown you.")
                continue
            if any(p["line_id"] == lid for p in pins):
                print("Already pinned.")
                continue
            pins.append(shown[lid])
            print(f"Pinned {lid}.")
            continue
        if cmd == "board":
            if not pins:
                print("Board is empty.")
                continue
            for ln in sorted(pins, key=lambda x: (x["timestamp"], x["row_id"])):
                msg = " ".join(ln["message"].replace("\n", " | ").split())
                if len(msg) > 220:
                    msg = msg[:219] + "…"
                print(
                    f"  {ln['line_id']}  {ln['time']}  {ln['container_name']}: {msg}"
                )
            continue
        if cmd == "accuse":
            suspect = rest.strip()
            if suspect not in case.services:
                print("Usage: accuse <suspect>")
                continue
            own = [p for p in pins if p["container_name"] == suspect]
            if not own:
                print("Pin at least one line from that suspect before you accuse.")
                continue
            print(f"Sign the warrant for {suspect}? Type yes to sign.")
            confirm = input("sign> ").strip().lower()
            if confirm != "yes":
                print("Warrant not signed.")
                continue
            accused = suspect
            mins = (time.time() - started) / 60
            print(f"Warrant signed for {suspect}. Questions used: {questions}. Minutes: {mins:.1f}.")
            print("Type reveal to see the answer.")
            continue
        if cmd == "reveal":
            if accused is None:
                print("Accuse someone and sign the warrant first.")
                continue
            secret = load_private(case_id)
            if not secret:
                print("Answer file is missing.")
                continue
            culprit = secret["culprit"]
            if accused == culprit:
                print(f"Right. The culprit was {culprit}.")
            else:
                print(f"Wrong. You accused {accused}. The culprit was {culprit}.")
            root = (secret.get("root_cause") or "").strip()
            if root:
                # root_cause.txt is a CSV-like record. Show the log text if present.
                print("Recorded guilty line:")
                print(" ", root[:400])
            else:
                clue = case.con.execute(
                    """
                    SELECT row_id, timestamp, message
                    FROM logs
                    WHERE container_name = ?
                      AND regexp_matches(message, '(?i)(overflowexception|exception|error| 500 )')
                    ORDER BY timestamp
                    LIMIT 1
                    """,
                    [culprit],
                ).fetchone()
                if clue:
                    msg = " ".join(str(clue[2]).replace("\n", " | ").split())
                    print(f"A line from {culprit}'s log:")
                    print(f"  L{int(clue[0])}  {int(clue[1])}  {msg[:400]}")
            print(f"{case_id} finished in {questions} questions.")
            continue
        print("Unknown command. Type help.")


if __name__ == "__main__":
    main()

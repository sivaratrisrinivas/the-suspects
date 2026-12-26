#!/usr/bin/env python3
"""Download 3 RCAEval RE3 cases and split them into public neutral cases + private answers."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import duckdb
from huggingface_hub import snapshot_download

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
CASES = ROOT / "data" / "cases"
PRIVATE = ROOT / "data" / "private_answers.json"

# Order is the public case order. Real folder names never go into data/cases/.
SELECTED = [
    ("case-01", "re3ob_cartservice_f1_2"),
    ("case-02", "re3ss_carts_f1_1"),
    ("case-03", "re3ss_front-end_f1_1"),
]

PUBLIC_FILES = ("logs.parquet",)


def culprit_from_folder(folder: str) -> str:
    # re3ob_cartservice_f1_2 -> cartservice ; re3ss_carts_f1_1 -> carts
    parts = folder.split("_")
    # drop dataset prefix (re3ob / re3ss) and trailing fault + run (f1, 2)
    return "_".join(parts[1:-2])


def read_text(path: Path) -> str | None:
    if not path.exists():
        return None
    return path.read_text(encoding="utf-8").strip()


def main() -> None:
    patterns = ["cases.parquet"]
    for _, folder in SELECTED:
        patterns.append(f"{folder}/*")

    snapshot_download(
        "phamquiluan/RCAEval",
        repo_type="dataset",
        allow_patterns=patterns,
        local_dir=str(RAW),
    )

    cases_meta = None
    cases_path = RAW / "cases.parquet"
    if cases_path.exists():
        con = duckdb.connect()
        cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM '{cases_path}'").fetchall()]
        print("cases.parquet columns:", cols)
        # Print only rows for the selected folders, if a name-like column exists.
        rows = con.execute(f"SELECT * FROM '{cases_path}'").fetchall()
        print("cases.parquet rows:", len(rows))
        cases_meta = (cols, rows)

    if CASES.exists():
        shutil.rmtree(CASES)
    CASES.mkdir(parents=True)

    private = []
    for case_id, folder in SELECTED:
        src = RAW / folder
        if not src.is_dir():
            raise SystemExit(f"missing downloaded folder for {case_id}")
        dst = CASES / case_id
        dst.mkdir()
        copied = []
        for name in PUBLIC_FILES:
            f = src / name
            if f.exists():
                shutil.copy2(f, dst / name)
                copied.append(name)
        # Refuse to leave answer files in the public case dir.
        leaked = [p.name for p in dst.iterdir() if p.name not in PUBLIC_FILES]
        if leaked:
            raise SystemExit(f"unexpected public files in {case_id}: {leaked}")

        inject_raw = read_text(src / "inject_time.txt")
        root_cause = read_text(src / "root_cause.txt")
        entry = {
            "case_id": case_id,
            "real_folder": folder,
            "culprit": culprit_from_folder(folder),
            "inject_time": inject_raw,
            "root_cause": root_cause,
            "public_files": copied,
            "raw_files": sorted(p.name for p in src.iterdir()),
        }
        private.append(entry)
        print(f"{case_id}: public={copied} raw={entry['raw_files']}")

    PRIVATE.write_text(json.dumps(private, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {PRIVATE.relative_to(ROOT)} ({len(private)} cases)")

    # Confirm public tree does not contain real folder names or answer files.
    public_names = sorted(p.name for p in CASES.iterdir())
    print("public case dirs:", public_names)
    for p in CASES.rglob("*"):
        if p.is_file() and p.name not in PUBLIC_FILES:
            raise SystemExit(f"leak: {p}")


if __name__ == "__main__":
    main()

# The Suspects

A shop breaks. You question its services like suspects, but they can only answer with their own real logs. So you read the evidence, pin what matters, and sign a warrant to accuse one.

Built for Future AGI Hacks, problem statement 02: Engineering at enterprise scale.

![The Suspects: Case 01, with the cart overflow line pinned to the Case Ledger](docs/images/hero.png)

- **Play live:** https://the-suspects-srini5.vercel.app
- **Demo video:** [Watch the 2:24 demo](https://youtu.be/Hs4XlYlukhs)
- **Problem:** New engineers learn to handle outages during real outages, when mistakes cost the most. Therefore this lets them practise on recorded failures where the answer is already known.

![Python](https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white) ![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white) ![DuckDB](https://img.shields.io/badge/DuckDB-FFF000?logo=duckdb&logoColor=black) ![Groq](https://img.shields.io/badge/Groq-gpt--oss--safeguard--20b-F55036) ![Future AGI](https://img.shields.io/badge/Future%20AGI-tracing%20%2B%20evals-6D28D9)

## How it works

```mermaid
flowchart LR
  A[You ask a suspect] --> B[Suspect agent on Groq<br/>searches only its own log]
  B --> C[(DuckDB<br/>RCAEval logs)]
  C --> B
  B --> D{Code checks<br/>line IDs and reply}
  D -->|passes| E[Code prints the real log lines]
  D -->|fails twice| F[Safe fixed reply]
  E --> G[You pin lines and sign a warrant]
  B -. traces .-> H[Future AGI]
```

## What you can do

- Question any suspect and get its real log lines, with times.
- Pin lines to the Case Ledger and see when two stories don't match.
- Try to make a suspect confess. It says it has nothing in its log about that.
- Watch The Rookie, a rival AI detective, plan and question on a 10-question budget. Only you can sign its warrant.
- Sign a warrant and see if you caught the right suspect.

## Run it

Needs Python 3.11 or newer.

```bash
git clone https://github.com/sivaratrisrinivas/the-suspects.git
cd the-suspects
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/load_cases.py
export GROQ_API_KEY=...        # or: export SUSPECT_STUB_MODE=1
uvicorn server:app --app-dir src --port 8000
```

Open http://localhost:8000.

## Future AGI

Tracing (`fi-instrumentation-otel`) records every suspect question, Rookie step and warrant. Evals (`ai-evaluation`) score the answers. Across 121 checked replies, 0 lines were invented, taken from another service, or changed. Details and screenshots: [docs/future-agi.md](docs/future-agi.md).

## No made-up answers

A suspect never writes its own sentences. It can only point at log lines, and code checks each line and prints it from the database. More: [docs/details.md](docs/details.md).

## Credit

Logs come from [phamquiluan/RCAEval](https://github.com/phamquiluan/RCAEval) (MIT licence). They are real recordings from demo shops where researchers broke one service on purpose.

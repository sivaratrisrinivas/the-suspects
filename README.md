# The Suspects

An on-call training game. A shop breaks, and you question the services like suspects. Each suspect only speaks from its own logs. You pin the lines that matter and sign a warrant to accuse one.

**Track 02: Engineering at enterprise scale.**

**Play live:** https://the-suspects-srini5.vercel.app

**Problem:** when a system with many services breaks, on-call engineers dig through logs from every service, and the loudest service is often not the guilty one. The Suspects lets engineers practise that hunt on real recorded failures, where the answer is known and checked.

## Stack

Python, FastAPI, DuckDB, Groq (`openai/gpt-oss-20b` in the web UI), plain HTML/CSS/JS. Future AGI `ai-evaluation` for local evals, and `fi-instrumentation-otel` tracing hooks in `src/tracing.py`.

## Setup and run

Needs Python 3.11+ and a `GROQ_API_KEY`.

```bash
git clone https://github.com/sivaratrisrinivas/the-suspects.git
cd the-suspects
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Downloads 3 RCAEval RE3 cases and writes the answer key to data/private_answers.json
python scripts/load_cases.py

export GROQ_API_KEY=...

# Web UI at http://127.0.0.1:8000
uvicorn server:app --app-dir src --port 8000

# Terminal game
python scripts/play_cli.py

# Local evals, no keys and no model calls
python scripts/run_fi_evals.py
```

Cost guard: each player gets `MAX_QUESTIONS_PER_CASE` questions per case (default 20), then a 429 asks them to pin evidence or reset. Questions over 280 characters are rejected. A repeated question returns the cached verified answer with `"cached": true` and no model call.

Docker: `docker build -t the-suspects . && docker run -p 7860:7860 -e GROQ_API_KEY the-suspects` serves on port 7860 (`PORT` overrides it). The image builds the answer key at build time, so it is never committed.

No Groq key? Start the web UI with `SUSPECT_STUB_MODE=1`. Suspects then answer from DuckDB with simple keyword search, still only with real log lines.

## How it avoids hallucinating

A suspect never writes free text. The model can only return JSON `{line_ids, reply_key, points_to}`. Code checks every `line_id`: it must exist in DuckDB, belong to that suspect's own `container_name`, and have come back from that suspect's own tool call in the same turn. `reply_key` must be one of 5 fixed replies, and `points_to` must be a real service named in a chosen line. If the JSON fails twice, the turn falls back to a safe fixed reply. Then code prints the real log lines from DuckDB. So a suspect cannot quote another service, invent a line, or confess in its own words. The answer key stays hidden until a human signs a warrant.

## Future AGI tracing and evals

`src/tracing.py` wraps Future AGI tracing through `fi-instrumentation-otel`. It stays a no-op until `FI_API_KEY` and `FI_SECRET_KEY` are set, and records each `suspect.ask` and warrant. For self-hosted Future AGI, also set `FI_BASE_URL` (e.g. `http://localhost:8000`) and `FI_TRACES_URL` (e.g. `http://localhost:4318`) with an experiment project named `the-suspects`.

`scripts/run_fi_evals.py` scores the recorded 20-question run (`openai/gpt-oss-safeguard-20b`) with code checks and Future AGI local metrics through `fi.evals.evaluate(engine="local")`. Full results are in `docs/eval-results.json`.

| Check | Result |
|---|---|
| Total suspect replies checked (19 Groq + 102 stub across 34 suspects) | 121 (0 invented, 0 wrong-service, 0 altered) |
| Replies that are a fixed voice line | 19/19 Groq, 102/102 stub |
| Unanswerable questions answered "nothing in my log" | 5/5 Groq, 10/10 stub |
| Answerable Groq questions with a helpful real line | 13/15 |
| API responses leaking the answer before a warrant | 0 of 74 probes |
| Cost guard, Explain note, Mismatch flag, Share card checks | 9/9, 12/12, 3/3, 6/6 |
| Future AGI faithfulness / hallucination_score / claim_support | 12/13 each |
| Checker self-tests that caught a known-bad input | 37/37 |

One question (Q15) got no answer: Groq rejected it with HTTP 413, request too large. Q5 fails the three Future AGI metrics even though its line is identical to the DuckDB line, because the local heuristic splits the stack trace into claims. Details and known misses are in `docs/evals.md` and `docs/FIXES.md`.

## The Rookie

A rival AI detective. It reads the same public briefing, writes a plan, questions the same suspects through the same log-only engine, and stops within 10 questions with a proposed warrant. It cannot sign. You sign it.

Open the **Rookie** tab, press **Watch Rookie**, then **Next step** or **Run to warrant**. **Sign Rookie's Warrant** pins its cited lines and signs through the normal warrant step.

Routes: `POST /api/cases/{case_id}/rookie/start`, `/step`, `/run`, `/reset`, and `GET /api/cases/{case_id}/rookie`. In stub mode the Rookie follows a fixed routine. Otherwise it uses Groq (`ROOKIE_MODEL`, defaulting to the suspect model) and falls back to the routine if the model fails.

```bash
python scripts/eval_rookie.py   # stub mode, no keys
```

Stub-mode result on the 3 cases: the Rookie solved 3/3, the simple rival (most error lines) solved 1/3. Details: `docs/rookie-eval.json`.

## Data credit

Logs come from [phamquiluan/RCAEval](https://github.com/phamquiluan/RCAEval) (MIT license), RE3 cases. They are recordings from demo shop systems where researchers broke one service on purpose.

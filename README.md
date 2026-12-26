# The Suspects

An on-call training game. A shop breaks, and you question the services like suspects. Each suspect only speaks from its own real logs. You pin the lines that matter, spot stories that don't match, and sign a warrant to accuse one.

- **Track:** 02 — Engineering at enterprise scale
- **Play live:** https://the-suspects-srini5.vercel.app
- **Problem:** Engineers learn to handle outages during real outages, when mistakes cost the most. The Suspects lets them practise on real recorded failures where the answer is known and checked.

## Stack

Python, FastAPI, DuckDB, Groq (`openai/gpt-oss-safeguard-20b`), plain HTML/CSS/JS, Future AGI (`ai-evaluation` local evals + `fi-instrumentation-otel` tracing).

## Quick start

Needs Python 3.11+ and a `GROQ_API_KEY` (or `SUSPECT_STUB_MODE=1` for keyless DuckDB mode).

```bash
git clone https://github.com/sivaratrisrinivas/the-suspects.git
cd the-suspects
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/load_cases.py          # downloads 3 RCAEval RE3 cases + builds local answer key
export GROQ_API_KEY=...
uvicorn server:app --app-dir src --port 8000
```

Run the local eval suite (no keys, no model calls): `python scripts/run_fi_evals.py` and `python scripts/eval_rookie.py`. Docker, cost-guard, Rookie API routes, and self-hosted Future AGI setup live in [`docs/details.md`](docs/details.md).

## How it avoids hallucinating

A suspect never writes free text. The model can only return JSON `{line_ids, reply_key, points_to}`. Code checks every `line_id` against DuckDB: it must exist, belong to that suspect's own `container_name`, and come from that suspect's tool call in the same turn. `reply_key` must be one of 5 hand-written replies, and `points_to` must be a real service named in a chosen line. If validation fails twice, the turn falls back to a safe fixed reply. Code then prints the real log lines straight from DuckDB, and the answer key stays hidden until a human signs a warrant.

## The Rookie (rival AI detective)

Open the **Rookie** tab to watch a rival AI detective read the same briefing, write a plan, question suspects through the same log-only engine, and stop within 10 questions with a proposed warrant. It cannot accuse alone—a human must sign. Stub-mode benchmark on the 3 cases: Rookie solved **3/3** vs **1/3** for a loudest-error baseline (`docs/rookie-eval.json`).

## Future AGI tracing & evals

| Check | Result |
|---|---|
| Suspect replies checked (19 Groq + 102 stub across 34 suspects) | 121 (0 invented, 0 wrong-service, 0 altered) |
| Fixed voice line enforced | 19/19 Groq, 102/102 stub |
| Unanswerable questions answered "nothing in my log" | 5/5 Groq, 10/10 stub |
| Answerable Groq questions with a helpful real line | 13/15 (Q15 hit Groq HTTP 413) |
| Pre- and post-warrant answer-leak probes | 0 leaks of 74 probes |
| Cost guard, Explain note, Mismatch flag, Share card | 9/9, 12/12, 3/3, 6/6 |
| Future AGI `faithfulness` / `hallucination_score` / `claim_support` | 12/13 each |
| Checker self-tests catching known-bad inputs | 37/37 |

Details and logged fixes: [`docs/evals.md`](docs/evals.md) and [`docs/FIXES.md`](docs/FIXES.md).

![Future AGI traces table](docs/images/future-agi-traces.png)
![Future AGI suspect.ask span detail](docs/images/future-agi-span-detail.png)

## Data credit

Logs come from [phamquiluan/RCAEval](https://github.com/phamquiluan/RCAEval) (MIT license), RE3 cases—real recorded failures from demo microservices where researchers injected one fault on purpose.

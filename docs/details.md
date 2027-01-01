# Setup, Docker, Cost Guard, and API Details

## Docker

```bash
docker build -t the-suspects .
docker run -p 7860:7860 -e GROQ_API_KEY the-suspects
```

The container serves on `PORT` (default `7860`) and builds `data/private_answers.json` at image build time so the answer key is never committed to git.

## Stub mode (no Groq key)

Start the web UI with `SUSPECT_STUB_MODE=1`. Suspects then answer from DuckDB using keyword search while keeping the exact same log-only verification rules.

## Cost guard

- Each player gets `MAX_QUESTIONS_PER_CASE` questions per case (default `20`), then a `429` asks them to pin evidence or reset.
- Questions over 280 characters are rejected.
- Repeated questions return the cached verified answer with `"cached": true` and zero model calls.

## The Rookie routes

- `POST /api/cases/{case_id}/rookie/start`
- `POST /api/cases/{case_id}/rookie/step`
- `POST /api/cases/{case_id}/rookie/run`
- `POST /api/cases/{case_id}/rookie/reset`
- `GET /api/cases/{case_id}/rookie`

In stub mode the Rookie follows a fixed routine. Otherwise it uses Groq (`ROOKIE_MODEL`, defaulting to `openai/gpt-oss-safeguard-20b`) and falls back to the routine if the model fails.

## Self-hosted Future AGI tracing

`src/tracing.py` wraps `fi-instrumentation-otel` and stays a no-op until `FI_API_KEY` and `FI_SECRET_KEY` are set. For self-hosted Future AGI, also set:

```bash
export FI_BASE_URL=http://localhost:8000
export FI_TRACES_URL=http://localhost:4318
```

Create an experiment project named `the-suspects` to view `suspect.ask`, `note.explain`, `rookie.*`, and `eval.*` spans.

## How it avoids hallucinating

A suspect never writes free text. The model can only return JSON `{line_ids, reply_key, points_to}`. Code checks every `line_id` against DuckDB: it must exist, belong to that suspect's own `container_name`, and come from that suspect's tool call in the same turn. `reply_key` must be one of 5 hand-written replies, and `points_to` must be a real service named in a chosen line. If validation fails twice, the turn falls back to a safe fixed reply. Code then prints the real log lines straight from DuckDB, and the answer key stays hidden until a human signs a warrant.

## The Rookie (rival AI detective)

Open the **Rookie** tab to watch a rival AI detective read the same briefing, write a plan, question suspects through the same log-only engine, and stop within 10 questions with a proposed warrant. It cannot accuse alone. A human must sign. Stub-mode benchmark on the 3 cases: Rookie solved **3/3** vs **1/3** for a loudest-error baseline (`docs/rookie-eval.json`).

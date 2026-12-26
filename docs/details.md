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

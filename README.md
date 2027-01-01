# The Suspects

A training game for engineers about to go on call. A shop breaks. You question its services like suspects. Each one can only answer with its own real logs. You pin the lines that matter and sign a warrant to accuse one.

- **Play live:** https://the-suspects-srini5.vercel.app
- **Demo video:** VIDEO_LINK_PLACEHOLDER
- **Problem statement:** 02, Engineering at enterprise scale
- **Problem:** New engineers learn to handle outages during real outages, when mistakes cost the most. This lets them practise on recorded failures where the answer is already known.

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

## Stack

Python, FastAPI, DuckDB, Groq (`openai/gpt-oss-safeguard-20b`), plain HTML, CSS and JS, Future AGI.

## Future AGI

Tracing (`fi-instrumentation-otel`) records every suspect question, Rookie step and warrant. Evals (`ai-evaluation`) score the answers. Across 121 checked replies, 0 lines were invented, taken from another service, or changed. Details and screenshots: [docs/future-agi.md](docs/future-agi.md).

## No made-up answers

A suspect never writes its own sentences. It can only point at log lines, and code checks each line and prints it from the database. More: [docs/details.md](docs/details.md).

## Credit

Logs come from [phamquiluan/RCAEval](https://github.com/phamquiluan/RCAEval) (MIT licence). They are real recordings from demo shops where researchers broke one service on purpose.

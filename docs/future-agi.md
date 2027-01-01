# Future AGI tracing and evals

## Tracing

`src/tracing.py` wraps `fi-instrumentation-otel`. It records `suspect.ask`, `note.explain`, `rookie.*` and `eval.*` spans. Tracing stays off until `FI_API_KEY` and `FI_SECRET_KEY` are set. Self-hosted setup is in [details.md](details.md).

The live site runs with tracing off (`/api/health` reports `"tracing_enabled": false`), because the hosted Future AGI account is waitlisted. The screenshots below come from a local run on 2 Jan 2027 with real Groq (`openai/gpt-oss-safeguard-20b`), sent to a self-hosted Future AGI.

![Future AGI traces table](images/future-agi-traces.png)

The span detail below is a `suspect.ask` from that run. It shows `model: openai/gpt-oss-safeguard-20b`, the cart answering from its own log.

![Future AGI suspect.ask span detail](images/future-agi-span-detail.png)

## Evals

Run: `python scripts/run_fi_evals.py` and `python scripts/eval_rookie.py`. No keys, no model calls. Output: `docs/eval-results.json` and `docs/rookie-eval.json`.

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

Failure modes, known limits and logged fixes: [evals.md](evals.md) and [FIXES.md](FIXES.md).

## One bug a trace and eval helped fix

case-02 has one log row with an empty message (rabbitmq, row 1119). Asking rabbitmq in stub mode crashed the server with `AttributeError: 'NoneType' object has no attribute 'replace'`. `clip()` in `src/suspect_agent.py` now treats an empty message as empty text. See [FIXES.md](FIXES.md) and [evals.md](evals.md).

# Fixes

## 25 Dec 2026 — suspect agent test

First completed 20-question run, model `openai/gpt-oss-safeguard-20b`:

- Invented lines: 0
- Lines from the wrong service: 0
- Unanswerable questions answered with `NOTHING_IN_MY_LOG`: 5/5
- Answerable questions that returned a helpful real line: 13/15

Misses on that run:

- Q12, case-03 front-end, "Did your process stop or restart?" returned `NOTHING_IN_MY_LOG`, even though the log has `SIGTERM` lines.
- Q15, case-01 checkoutservice, failed with Groq HTTP 413 because the request was 2043 tokens and the model limit is 2000.

Change after that run:

- Tool results now return at most 6 groups, shorter message clips, and fewer count buckets.
- The system prompt now tells the suspect to search `SIGTERM`, restart, or `npm ERR` when asked about a stop or restart.

A rerun after that change did not produce a new score. Groq returned HTTP 429, daily request limit reached, for the tool-calling models. The rerun JSON was discarded as a quota failure, not as an agent score. Before/after for the prompt change is therefore not measured yet.

`llama-3.3-70b-versatile` was not in this Groq account's model list. `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, and `qwen/qwen3.8-27b` could call tools earlier, then hit the same daily limit. The completed score above is from `openai/gpt-oss-safeguard-20b`.

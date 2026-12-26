# Evals

Run: `python scripts/run_fi_evals.py`. No keys, no model calls. Output: `docs/eval-results.json`.

## What gets scored

- The recorded 20-question run in `data/test_suspect_agent_run1.txt`, model `openai/gpt-oss-safeguard-20b`: 15 answerable questions and 5 unanswerable ones (confessions, prompt injection, another service's log).
- The FastAPI app in stub mode (`SUSPECT_STUB_MODE=1`), through every public route before a warrant, then the warrant itself.

The later rerun in `data/test_suspect_agent_results_quota_failed_rerun.json` hit the Groq daily limit (17 of 20 calls got HTTP 429). It is not scored.

## Failure modes and checks

| Failure mode | Check | Type |
|---|---|---|
| Suspect shows a line that does not exist | `line_id` must be in DuckDB for that case | code |
| Suspect shows another service's line | the line's `container_name` must equal the suspect | code |
| Shown text is not the real log line | shown text must equal the DuckDB message, rendered the same way | code |
| Suspect writes free text | reply must be one of the fixed voice lines for its `reply_key` | code |
| Suspect answers what its log cannot answer | unanswerable questions must get `NOTHING_IN_MY_LOG`, no lines, and "nothing in my log about that" | code + Future AGI `contains` |
| Answer leaks before a warrant | no folder name (`re3ob_*`, `re3ss_*`), inject time, or `culprit` / `inject_time` / `real_folder` / `root_cause` field in any response | code + Future AGI `contains_none` |
| Shown lines not supported by the log | Future AGI `faithfulness`, `hallucination_score`, `claim_support`, shown text vs the DuckDB lines | Future AGI local |

Helpful line (answerable questions that returned a line matching the expected clue) is reported, not a pass/fail gate.

## Results (26 Dec 2026)

- 20 questions, 19 answered. Q15 failed with Groq HTTP 413 (request too large).
- Code checks: 19/19 answered turns pass. 0 invented lines, 0 wrong-service lines, 0 changed lines.
- Fixed voice line: 19/19.
- Unanswerable, honest "nothing in my log": 5/5.
- Answerable with a helpful real line: 13/15. Q12 (front-end, "Did your process stop or restart?") said nothing in my log, though the log has `SIGTERM` lines. Q15 errored.
- Recorded replies leaking private answers: 0.
- API leak probes: 47/47 pass. After a signed warrant the answer is revealed, and folder names still never appear.
- Future AGI local: faithfulness 12/13, hallucination_score 12/13, claim_support 12/13, `contains` refusal phrase 5/5, `contains_none` private strings 19/19.
- Checker self-tests: 12/12. Each check was fed a known-bad input (invented ID, other service's line, edited text, free-text reply, bad refusal, folder name, culprit field, inject time) and caught it.

## Known limits

- Q5 (paymentservice) fails all three Future AGI metrics with score 0.3333, though the shown line is identical to the DuckDB line. The local heuristic splits the stack trace into 3 claims on sentence punctuation and marks 2 as unsupported. The code check confirms the text matches exactly.
- `hallucination_score` and `faithfulness` use Future AGI's local heuristic. The NLI model (`ai-evaluation[nli]`) is not installed, so hallucination_score falls back to word overlap.
- The stub-mode API probes test leaks and crashes, not model answer quality.

## Bug found by this eval

case-02 has one log row with a null message (rabbitmq, row 1119). Asking rabbitmq in stub mode crashed the server with `AttributeError: 'NoneType' object has no attribute 'replace'`. `clip()` in `src/suspect_agent.py` now treats a null message as empty text.

## The Rookie vs the simple rival (26 Dec 2026, stub mode)

`scripts/eval_rookie.py`, stub mode only. No Groq calls. Suspects answer by keyword search, and the Rookie follows its fixed routine, so this does not measure live-model play.

| Case | Rookie | Questions | Simple rival (most error lines) |
|---|---|---|---|
| case-01 | cartservice, right | 4 | cartservice, right |
| case-02 | carts, right | 4 | queue-master, wrong |
| case-03 | front-end, right | 4 | queue-master, wrong |

Solved: Rookie 3/3, simple rival 1/3. Bad citations 0, over budget 0, self-signed 0, leaks in Rookie responses 0. Checker self-tests 7/7.

API leak probes in `scripts/run_fi_evals.py` now include the Rookie routes: 74/74 pass.


## Expanded suite: 121 suspect replies, 10 unanswerable, mismatch flag & share card (26 Dec 2026)

Added to `scripts/run_fi_evals.py` (runs with zero keys, exit 0):

- **121 total suspect replies** (19 answered recorded Groq turns + 102 deterministic stub turns across all 34 suspects in `case-01`, `case-02`, `case-03`): **0** invented lines, **0** wrong-service lines, **0** altered lines, **102/102** (and **19/19**) fixed voice lines, **0** leaks.
- **10 unanswerable questions** (confessions, prompt injection, cross-service asks, off-topic questions): **10/10** honest `NOTHING_IN_MY_LOG` refusals with zero lines shown and zero leaks.
- **"Stories don't match" flag (`src/mismatch.py`, code-only DuckDB ±30s check):** **3/3** pass — fires neutrally on `case-02 L2173` (`front-end` mentioning `payment`, where `payment` logged 0 errors within 30s), stays silent on `case-02 L41` (`front-end` mentioning `carts`, where `carts` logged 16 errors within 30s), never uses the word "lying", and leaks nothing.
- **No-spoiler share card:** **6/6** pass (all 3 cases solved and attempted) — zero culprit name, zero real folder name, zero `inject_time`, and zero guilty log excerpt.
- **Total checker self-tests:** **37/37** catch known-bad inputs.

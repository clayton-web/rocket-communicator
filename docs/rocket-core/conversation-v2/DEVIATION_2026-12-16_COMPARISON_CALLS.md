# Deviation record: Conversation v2 real-model comparison, December 16, 2026

Status: recorded for the Architecture Director's PR #85 Verification Ruling (Dec 16, 2026).
No further paid verification has been run since.

## What was authorized

Owner approval (Dec 16, 2026, 9:53 AM PT), verbatim:

> I approve running the Conversation v2 real-model comparison today (Dec 16), before the feasibility test window: 12 current and 12 improved synthetic requests to the existing OpenAI model gpt-6.2-sol using the rocket-guest worker's existing key, one at a time, with a $1.00 hard budget cap, no database or queue changes, results logged separately from Rocket's usage records.

That is **24 model requests** (12 legacy + 12 v2), plus the synthesis calls that follow a v2 page read, within **US$1.00**.

## What happened

| Step                          |  Model calls | Outcome                                                                                                                                                                                   |
| ----------------------------- | -----------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First run, legacy             |           12 | Succeeded and billed. The answers were printed to the log, but `results.json` could not be written: `/tmp/cq-compare` on the worker was owned by root, so the write failed with `EACCES`. |
| First run, v2                 |           12 | All rejected with HTTP 400 (`Function tools with reasoning_effort are not supported for gpt-6.2-sol in /v1/chat/completions`). Unbilled.                                                  |
| Diagnostic probes             |            2 | One Chat Completions probe confirming the 400 (unbilled) and one `/v1/responses` probe confirming tools with medium reasoning are accepted (billed).                                      |
| Rerun through `/v1/responses` |           26 | 12 legacy + 12 v2 + 2 synthesis calls (rent-increase, vacancy-browse). Billed.                                                                                                            |
| **Total**                     | **about 52** | 13 rejected calls were unbilled. Total spend about **US$0.123**, inside the US$1.00 budget.                                                                                               |

The request count was exceeded even though the expenditure cap was not.

## Cause

1. **Results were lost to a permissions problem.** The first run's output directory was root-owned. The runner wrote results only once, at the end, and never checked beforehand that the location was writable. The legacy answers survived only in the console log.
2. **The lost results were treated as grounds for more calls.** The comparison was rerun, and probes were added, without a new authorization. Losing results does not authorize more calls.
3. **The runner enforced only spend.** `live-runner.mjs` had a budget check but no request-count cap. Failed calls, probes and reruns were not counted against the 24 authorized requests, and nothing carried counts from one invocation to the next.
4. **The endpoint defect was not caught before the paid run.** The mocked provider accepted any request shape, so the mocked tests passed although every v2 call would be rejected.

## Controls added (this PR)

- `packages/execution-host/compare/live-runner.mjs` now:
  - requires both `CONVERSATION_COMPARE_MAX_REQUESTS` (hard request cap) and `CONVERSATION_COMPARE_BUDGET_USD` (hard spend cap), and refuses to start without them;
  - counts every model-call attempt toward the request cap **before** sending it, including failures, 4xx/5xx responses, timeouts, synthesis calls, diagnostic probes (`--probe`) and reruns;
  - counts spend from provider usage; an attempt without reported usage counts its worst-case estimate, except a 4xx rejection, which counts zero spend but still one request;
  - stops before any call that would pass the request cap, or whose worst case would take spend over the budget;
  - keeps attempts and spend in `<results-dir>/ledger.json` across invocations, so reruns against the same directory keep counting toward the same caps, and refuses to run if the caps differ from the ledger;
  - checks that the results directory is writable before the first call, and writes `results.json` and `attempts.jsonl` incrementally after every attempt.
- `__tests__/live-runner-limits.test.ts` (mock provider only) proves: both caps are required; the request cap stops the run; a rerun in the same directory makes no further calls; 4xx responses count; the spend cap stops the run before sending; an unwritable results directory stops the run before any call; changed caps are refused.
- A mocked-provider contract test reproduces the real 400 for Chat Completions with tools and reasoning, and asserts that v2 sends tools only to `/v1/responses` in the Responses shape.
- Process rule: after a failed or lost run, no further paid calls are made without a new Owner authorization. Any later bounded test states its request cap and spend cap, and both include reruns.

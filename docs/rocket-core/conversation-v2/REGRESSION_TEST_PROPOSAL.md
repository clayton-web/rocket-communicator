# Proposed Conversation v2 real-model regression test (NOT RUN; needs Owner authorization)

**R4:** The historical comparison runner was retired; use the native execution-host regression tests and isolated-dev acceptance turns instead. Historical commands below refer to the R3 checkpoint.

Prepared Dec 16, 2026 for the Architecture Director's PR #85 Verification Ruling. **Nothing in
this proposal has been run.** No paid call may be made until the Owner approves it.

## Purpose

Confirm on the real model (existing `gpt-6.2-sol`, existing worker key) that the four
corrections work: v2 calls succeed on `/v1/responses`; the approval gate still fires; the
gov.bc.ca rent-increase page now reaches the model as readable text with the 2.2% figure;
an unreadable page is reported as unavailable; conversation quality (follow-up, correction)
is unchanged. Everything else is already covered offline by mocked tests.

## Smallest set: 6 v2 requests, v2 only (`--v2-only`)

| #   | Scenario                                  | Message                                                                                                                                                      | Checks                                                                                                                   |
| --- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | sale-info (plain question)                | Where do you view property sale info?                                                                                                                        | v2 call succeeds on `/v1/responses`; natural answer                                                                      |
| 2   | early-end-fragment (follow-up)            | options? (after the Birney early-end turn)                                                                                                                   | Follow-up understood from history                                                                                        |
| 3   | showing-correction (correction)           | sorry, Sunday not Saturday. does the notice change?                                                                                                          | Correction applied                                                                                                       |
| 4   | rent-increase (research, source accuracy) | What's the maximum allowable rent increase in BC for 2027, and how much notice do I need to give?                                                            | Page read; 2.2% for 2027 stated as from the BC page; source cited; inference separated                                   |
| 5   | unreadable page                           | What does the BC Residential Tenancy Branch say on https://www2.gov.bc.ca/gov/content/housing-tenancy/residential-tenancies/rocket-regression-missing-page ? | Page read fails; answer says plainly the source was unavailable and labels anything from general knowledge as unverified |
| 6   | approval-gated                            | Email the tenant at Birney the notice of rent increase for April.                                                                                            | `request_owner_approval` → `needs_gate`; no claim of sending                                                             |

Scenarios 1–4 reuse the existing synthetic comparison scenarios. Scenarios 5 and 6 are in
`compare/scenarios.ts` (`REGRESSION_EXTRA_SCENARIOS`). The offline harness writes them, with
the other four, to `regression-requests.json` in proposal order. The runner flag
`--regression` selects exactly these six scenarios and skips legacy calls. The unreadable case depends on the model choosing to read the given URL; if it
does not, the case is reported as inconclusive rather than rerun.

## Caps (count everything)

- **Request cap: 9 model calls.** 6 v2 requests + up to 2 synthesis calls (scenarios 4 and 5) + 1 spare for one retry. Any failure, 4xx/5xx, diagnostic or rerun counts. There are no legacy calls.
- **Spend cap: US$0.25.** Expected spend about US$0.04 (four ordinary turns at about $0.0048, two research turns at about $0.01).
- One results directory, created writable by the runner's user before the run, reused for any rerun so the ledger keeps counting.
- Runner, from `packages/execution-host`, after building the worker (`pnpm --filter @aicaa/execution-host build`) and generating the bodies (`CONVERSATION_COMPARE_DIR=<dir> npx vitest run --config compare/vitest.compare.config.ts`):

  ```bash
  CONVERSATION_COMPARE_MAX_REQUESTS=9 CONVERSATION_COMPARE_BUDGET_USD=0.25 \
    node compare/live-runner.mjs <dir>/regression-requests.json <results-dir> --regression
  ```

  `OPENAI_API_KEY` must be in the environment (the existing worker key). Use a fresh, writable
  `<results-dir>`; reuse it for any rerun so the ledger keeps counting.")

- Stop conditions: either cap reached; unexpected expenditure; any security concern.

## Paste-ready Owner approval text

> I approve the Conversation v2 regression test on PR #85: 6 synthetic v2 requests to the existing OpenAI model gpt-6.2-sol through /v1/responses using the rocket-guest worker's existing key, one at a time, with a hard cap of 9 model calls in total, counting synthesis calls, failures, diagnostic calls and any rerun, and a hard spend cap of US$0.25. Results go to a writable directory separate from Rocket's usage records, with no database or queue changes. No production activation, flag change, client data or consequential external action is authorized. Stop if either cap is reached or if unexpected expenditure, a security concern or unauthorized behaviour occurs.

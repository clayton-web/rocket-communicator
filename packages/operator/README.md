# Operator adapter

Provider-neutral computer-use session for a client-run browser. Rocket Core still owns instructions, permissions, memory, and history. This package only maps a recorded model response into one action model and executes it.

`start` / `step` / `checkpoint` / `stop` / `usage`

Actions: `click`, `type`, `scroll`, `key`, `navigate`, `screenshot`.

A read-only action calls `ComputerBrowser.performReadOnly`. An action whose trusted browser preview is a consequential HTTP effect is prepared with S2's digest, then waits for an owner signature over that digest, then executes once. The model cannot supply the preview, the ticket, or the cost.

Providers, from their documented wire formats, with no SDK:

- OpenAI Responses `computer_call` (`click`, `double_click`, `type`, `scroll`, `keypress`, `screenshot`). This tool has no navigate action.
- Anthropic Messages `computer_toolset_20260801` and `browser_toolset_20260801` (`toolset_name` `computer` or `browser`).
- Gemini Interactions `function_call` steps and GenerateContent `functionCall` parts. Coordinates stay on the 0–999 grid.
- Grok chat-completions function tools (`GROK_COMPUTER_TOOLS`). Arguments are a JSON string.

Spend uses `assertS2Spend` and `calculatedCostUsd`. Task and month ceilings are unset unless the caller passes them. The action backstop is 150 and active execution is 30 minutes. This stage's price must be passed explicitly and must be zero. An omitted, null, or non-zero price is refused. Any reported cost other than 0, and any live endpoint or API key, are refused.

`createOperator` requires a gate. The in-process stand-in (`unsafeInProcessTestGate: true`) is for tests only. It is not S2. It can arm a ticket and dispatch, then it reports `unverified` because it has no separate effect log to match. Before step 5, the operator must run against the real S2 path: the Chromium driver from PR #28 inside the S2 confine, with that gate as the browser's sole egress. The guest target environment is [packages/execution-host/README.md](../execution-host/README.md).

## Limitations

- No live model call, credential, or network client. `step` only accepts a recorded response.
- The browser is an interface. This package does not launch Chrome.
- The owner key is supplied by the caller. Signing stays outside this package. The approval summary shows method, origin, path and query, content-type, body length, a bounded body preview, the full body sha256, cost, and expiry. A summary that would be truncated is refused. The raw body is not otherwise displayed.
- Checkpoint and usage stay in memory.
- `signApproval` and the S2 role uids are not exported. The in-process gate accepts an owner approval only through `evaluateOwnerApproval`: a P-256 key, a low-S DER signature, the prepared digest, and an expiry within 120 seconds. Replay is the action id plus the owner nonce. Ticket issue, arm, consume, and cancel go through helpers that set those uids inside S2.
- Vendor `safety_decision`, `pending_safety_checks`, and function-call signatures are not authorization. A non-empty OpenAI safety-check list stops the step.
- Actions outside the six (drag, wait, zoom, `read_page`, `javascript_exec`, file upload, history navigation) fail the response before anything runs.
- A batch stops at the first consequential action. Later actions in that response are not run.
- Anthropic modifier clicks and repeated keys are unsupported or fail closed.
- `type_text_at` defaults to pressing Enter, matching Gemini's documented default, and that default is consequential when the browser preview says so.
- Core usage rows still report tokens and cost as unavailable. The operator report adds the recorded token counts and a zero cost.
- Gemini `scroll_document` has no magnitude, so it maps to one notch.

## Follow-ups, not this change

- Real-browser preview tests for GET side effects, a click or Enter that submits, and `javascript:` URLs. Those belong with the step 1 Chromium integration.
- Screening page text and screenshots for injection. This adapter screens model prose and the action text it would type.

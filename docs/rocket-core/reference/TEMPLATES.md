# Templates (Level 2)

> **Level 2.** Load to write a WP authorization request, a progress report, a WP transition summary or an escalation. Phase G draft. Resolve `main` with `git rev-parse main` (WP-S2REC-ABC base `21fe5a6b3c95ac2d0199c2a4e5b3c2664d9af26f`). Templates cite standing rules by ID and do not restate them; the cited home controls. Fill every field. "n/a" needs a reason.

## 1. WP authorization (owner; rows 3–4, PS-1–PS-4)

First-principles questions and the anti-clutter test: DECISION_REGISTER §2d (strategic direction; not restated here).

```
WP: <id> — <objective, one line>
Base SHA (BASE): <40-hex main>      Repo: <owner/repo>
File scope (exact paths or globs): <…>      Row 5 items in scope: <none | list>
Limits: branches <1> · pushes <n> · time budget <WP expiry; standing Level 1 authority has no expiry> · resource budget <$0 beyond existing plans; OD-3 as amended Dec 10, 2026, DECISION_REGISTER §2c: no US$0.50 per-task limit, no US$50 monthly AI limit, no fixed 25-step limit, and no replacement AI spending cap; 150-action and 30-minute active-execution backstops> · unchanged-head reruns <documented transient infrastructure failure only> · escalate after two consecutive correction cycles with no measurable progress
Expected side effects: Preview deployments <≤n, share production credentials (PREVIEW); OD-5 accepted | Preview disabled by row 8 change <ref>> · CI runs <n>
Excluded (own authorization): GOVERNANCE row 4 exclusions
Other rows needed: <7/10/11/13 … with their own authorizations>
Report due: exception-based (meaningful progress, estimated completion, material risks, decisions needed), with the §3 transition summary at WP closure. Ready and merge (row 6) follow the level: Level 1 when the O2 gate passes, Level 2 after recorded independent review, Level 3 only with owner authorization.
```

## 2. Progress report (target 300–700 tokens; send at a milestone, a stop or on request)

```
WP <id> · <date time PT> · State: <running | stopped | blocked | done>
Done since last report: <≤5 bullets, each with evidence label V/R/I/U and an id: SHA, run, digest>
Within limits: pushes <x/n> · corrections <x/3> · reruns <x/2> · budget <x/cap>
Discrepancies: <none | minor (corrected, PS-5) | identity → stopped (row 12)>
Next step: <one line>      Needs from owner or director: <none | decision, with options>
```

## 3. WP transition summary (target 1,500–3,000 tokens; at WP closure; replaces the WP's rows in Level 1 and 2)

```
1. Identity: WP id, authorization ref, base SHA → merge SHA, PR number, production effect (none | ref).
2. Outcome against the acceptance tests: pass or fail each, with evidence ids.
3. Changes: files by area; amendments recorded (AM / D-numbers); new or changed rules and their single home.
4. Lifecycle closure: restrictions that end with this WP (deleted from CONTAINMENT_AND_RISKS); temporary items still open, with their expiry or lift condition.
5. Deviations: corrections, reruns, minor discrepancies, incidents (each with evidence).
6. Measurements: usage, cost, tokens where relevant.
7. State handed on: PROJECT_STATE rows changed; next WP and its needs; open items added or closed.
```

## 4. Escalation or incident report

```
What happened (time PT, action, row): …
Evidence (labelled V/R/I/U, ids): …
State preserved; actions NOT taken: …
Rule that stopped the action (ID and home): …
Decision needed (options and recommendation): …
```

# S2 action and browser security

R5 retires the unused confined scenario/replay engine. The package retains request classification, destination and response inspection, redaction, signed-owner verification, historical effect verification, and the isolated conversation and Messages browsers. The prior engine and its fixture documentation are available at the R4 checkpoint.

General browser access remains disabled until the existing NVI-001 host-level containment requirement is verified; authorized professional hosts require both owner and platform permission. Messages uses its own profile and exact-host allowlist. See [execution host configuration](../execution-host/README.md) for the active release boundary.

Run `pnpm --filter @aicaa/s2-action test` for the retained policy and browser regressions. The required S2 isolation CI job also verifies guest firewall and preflight controls.

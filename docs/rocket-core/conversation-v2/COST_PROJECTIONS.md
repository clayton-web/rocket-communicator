# Conversation v2: revised operational cost projections (Dec 16, 2026)

Based on the Dec 16 real-model comparison (rerun through `/v1/responses`), at gpt-6.2-sol
Standard rates: US$2.00 per million input tokens, US$0.10 cached, US$10.00 per million output
tokens (reasoning tokens are output tokens). These are projections, not measurements of
production traffic. **The existing US$2.40 operational ceiling remains unchanged pending
explicit Owner authorization.**

## Observed per-turn cost and latency

| Kind of turn             |     Cost per turn | Latency           | Basis                                                                                                                                                                            |
| ------------------------ | ----------------: | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Legacy Step 6 ask        |           $0.0027 | median 3.7 s      | 12 legacy calls, mean                                                                                                                                                            |
| v2 ordinary conversation |           $0.0048 | median 7.1 s      | 12 v2 turns, mean (10 single-call turns: $0.0045)                                                                                                                                |
| v2 research, short page  |     about $0.0091 | about 8–10 s      | rent-increase turn $0.0077 with 4,000 raw characters; plus about 2,700 more characters of readable gov.bc.ca text (6,679 readable vs 4,000 raw) at about 4 characters per token  |
| v2 research, long page   |     about $0.0117 | about 9–11 s      | as above, with the readable text at the 12,000-character budget (for example the CMHC report, 63,718 readable characters, excerpted to about 11,800)                             |
| Delegated execution      | not measured here | not measured here | Existing worker path, unchanged by PR #85; its cost depends on steps and page reads and stays recorded per task by the existing usage records. Not included in the totals below. |

The research figures are estimates from token sizes: the corrected extraction was tested
offline only, and no paid call has been made since the deviation.

## Monthly projection (30 days), conversation and research only

| Mix                                                              | Cost per turn | 25 turns/day | 50 turns/day | 100 turns/day |
| ---------------------------------------------------------------- | ------------: | -----------: | -----------: | ------------: |
| Legacy, for reference                                            |       $0.0027 |        $2.03 |        $4.05 |         $8.10 |
| A: 100% ordinary v2                                              |       $0.0048 |        $3.60 |        $7.20 |        $14.40 |
| B: 80% ordinary, 20% research (short pages)                      |       $0.0057 |        $4.25 |        $8.49 |        $16.98 |
| C: 70% ordinary, 20% research (short), 10% research (long pages) |       $0.0064 |        $4.76 |        $9.53 |        $19.05 |
| D: 50% ordinary, 30% research (short), 20% research (long pages) |       $0.0075 |        $5.60 |       $11.21 |        $22.41 |

At US$2.40 a month, ordinary v2 conversation allows about 500 turns a month, about 16 a day;
mix C about 378 turns a month. The Director's supported US$40 monthly ceiling is a separate
Owner decision and is not assumed here. Delegated execution is additional and is not
estimated in this table.

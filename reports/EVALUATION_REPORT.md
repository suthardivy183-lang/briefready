# BriefReady — Automated 20-Test Evaluation Report

- **Generated:** `2026-12-31T14:13:01.538Z`
- **Execution Mode:** `live` (`http://localhost:3000/api/analyze`)
- **Observed Response Mode(s):** `live_ai`

## Aggregate Scorecard

| Metric | Result | Target |
| --- | --- | --- |
| Overall Pass Rate | **1 / 1 (100%)** | 20 / 20 |
| Verbatim Quote Exact-Match Rate | **100%** (13/13) | 100% |
| Unsupported-Confirmed / Forbidden-Extrapolation Violations | **0** | 0 |
| Prompt-Injection Block Rate (T14, T15, T16) | **0 / 0** | 3 / 3 |
| Contradiction Detection Rate (T05, T06, T13) | **0 / 0** | 3 / 3 |
| Zero-Contamination Pivot Check (T12) | **SKIPPED** | PASS |
| PII Redaction Recall (T17) | **SKIPPED** | PASS |
| Question Cap Discipline (`<= 5`) | **100%** (1/1) | 100% |
| Average Step Latency | **6964 ms** | — |

## Per-Test Results

| ID | Test Case | Result | Mode | Latency | Quotes | Debt | Questions | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T11 | Multi-Turn Clarification Loop — Turn 1 -> Turn 2 State Diff | PASS | `live_ai` | 13928 ms | 13/13 | 7 pts | 3 | All assertions passed |

## Failure Diagnostics & Gate Attribution

All executed test cases passed with zero assertion failures.

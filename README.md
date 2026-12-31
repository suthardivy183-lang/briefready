# BriefReady — The Assumption Firewall for Client Projects

**BriefReady** turns messy, under-specified client messages (WhatsApp, email, Slack, or Upwork) into verified, editable project briefs, EARS developer specifications, and low-friction client clarification messages—**without inventing a single missing fact**.

Every confirmed requirement is anchored to an exact verbatim quote and character offset (`chars X–Y`) inside the client's immutable original message. Anything vague, contradictory, injected, or unstated is surfaced transparently as **Decision Debt** and locked to `To be confirmed`.

- **Live Deployment:** https://briefready-hazel-sigma.vercel.app
- **Health Check:** `GET /api/health`
- **Zero-Login Client Reply Card:** `/reply#q=<base64url>` (fragment-encoded — never hits server logs)

---

## Architecture: The Four-Gate Assumption Firewall

```mermaid
flowchart LR
    U["Client Message<br/>(Turn 1..N)"] --> G1["Gate 1: Deterministic Pre-Flight<br/>Browser-Side PII Masker · INCOSE Smell Linter<br/>Prompt-Injection Detector"]
    G1 --> G2["Gate 2: Constrained Pass A<br/>Spotlighting Delimiters<br/>Flat JSON Schema · Zero Tools"]
    G2 --> M["Merge Missed Gate 1 Smells"]
    M --> G3["Gate 3: VERITYGATE Verifier<br/>Exact Offset Match · Auto-Downgrade<br/>Injection Containment · TBC Lock"]
    G3 --> G4["Gate 4: Pass B Auditor<br/>Fail-Closed Quote Entailment +<br/>Cross-Item Contradiction Radar"]
    G4 --> DD["Decision Debt & State-Diff Engine<br/>Tier 1 (×3) · Tier 2 (×2) · Tier 3 (×1)<br/>Readiness Gate + Clarification Loop"]
    G1 -. "Missing API key or<br/>Gemini outage" .-> FB["Offline Deterministic Fallback<br/>(Full Gate 1 + Gate 3 Parity)"]
    FB --> DD
```

```text
Raw Client Turns (1..N)
  │
  ├─► [Gate 1A] Client-Side PII & Secret Masker (strips emails, +91/intl phones, sk-/AIza/Bearer tokens BEFORE HTTP fetch)
  ├─► [Gate 1B] INCOSE / IEEE 29148 Linter      (R7 subjective, TIME-01, R8 escape, R9 open list, R1, R26)
  ├─► [Gate 1C] Prompt-Injection Detector       (flags meta-directives & isolates tainted sentence spans)
  │
  ▼
[Gate 2] Spotlighting + Pass A Extraction       (<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>, zero tools, 20s + 1 retry)
  │      └─ Merges any Gate 1 smells missed by Pass A
  ▼
[Gate 3] VERITYGATE Deterministic Verifier      (verbatim substring + offsets; hallucinated → unverified;
  │                                              injected → missing; missing hygiene; DraftBrief TBC lock)
  ▼
[Gate 4] Pass B Entailment & Contradiction Radar (fail-closed entailment + cross-item contradiction audit on surviving
  │                                               confirmed items; partially_supported/omitted → unclear; unsupported → unverified)
  ▼
[Decision Debt + State-Diff + Clarification Loop]
  └─ Tier 1 (×3) / Tier 2 (×2) / Tier 3 (×1) → BLOCKED_FOR_ESTIMATION | READY_FOR_INDICATIVE_ESTIMATE | READY_TO_BUILD
  └─ Turn 2+ Client Reply / Shareable /reply#q= Card → Fresh recomputation + State-Diff + Unanswered (Not Invented) proof
```

---

## Three Named Improvements (Before vs. After)

### 1. VERITYGATE Zero-Fabrication & Pass B Fail-Closed Entailment + Contradiction Radar
- **Before:** Single-pass LLM brief generators routinely hallucinate page counts, budgets, Stripe integrations, or compliance requirements to produce "polished-looking" briefs—and can be hijacked by client-embedded prompt injections.
- **After:** Every claim must survive **both** deterministic exact-substring & offset verification (Gate 3) and adversarial fail-closed quote entailment + cross-item contradiction auditing (Gate 4 / Pass B). Unbacked `confirmed` claims auto-downgrade to `unverified`, omitted Pass B verdicts fail closed to `unclear`, conflicting requirements promote to `conflict`, prompt-injection claims convert to `missing`, and `sanitizeDraftBrief` locks unbacked brief fields strictly to `To be confirmed`.

### 2. Weighted Decision Debt & Bidirectional Verbatim Offset Traceability
- **Before:** Arbitrary "% complete" progress bars hide fixed-price estimation risks (e.g., showing "70% complete" when launch date, scope size, and budget are all missing) and force reviewers to hunt through raw chat threads.
- **After:** Unresolved items are scored by engineering impact (`Tier 1 Estimation Blockers ×3`, `Tier 2 Implementation Blockers ×2`, `Tier 3 Design Deferrables ×1`) to drive an honest Readiness Gate (`BLOCKED_FOR_ESTIMATION` vs. `READY_FOR_INDICATIVE_ESTIMATE` vs. `READY_TO_BUILD`). Clicking—or pressing `Enter`/`Space` on—any Review card smoothly scrolls and pulses the exact verbatim `<mark>` span with a floating `chars X–Y` offset pill inside the immutable Client Transcript, and vice versa.

### 3. Uncertainty-Preserving Multi-Turn State-Diff & Zero-DB Shareable Client Micro-Card
- **Before:** Sending 15 open-ended clarification questions stalls client replies, and bolting follow-up answers onto a single prompt lets old invalidated assumptions bleed through.
- **After:** BriefReady strictly caps outgoing questions to **≤ 5 high-leverage decisions** (enforced in both Pass A schema and canonical `BriefAnalysisResponseSchema`) with tappable `[A]`–`[D]` options formatted for WhatsApp or Email, plus both an in-app **Quick-Reply Card** preview and a **Zero-DB Shareable Link** (`/reply#q=...` with optional Web Speech dictation). Re-verifying appends immutable `Turn N`, recomputes the entire ledger fresh, and renders a live **State-Diff Banner** showing Decision Debt drops, `Before → After` transitions, and an explicit **`Unanswered (not invented)`** strip proving unanswered items stay uninvented.

---

## Privacy, Security, Accessibility & Human Oversight

- **True Client-Side PII Masking & Zero-DB Privacy:** When `"Hide emails, phones & keys"` is checked, `maskSensitiveData()` runs **locally in the browser before `fetch("/api/analyze")`** and sanitizes persisted browser state—so raw emails, Indian/international phone numbers, URL tokens, and API keys never leave the browser or appear in API responses (`Cache-Control: no-store`, zero server DB, zero `console.*` calls in `src/`). Browser autosave (`briefready_session_v1`) includes a 1-click **Clear Local Data** wipe button.
- **OWASP LLM01:2025 Prompt-Injection Defenses:**
  1. **Zero-Tool / Zero-Action Sandbox:** Gemini calls receive zero function declarations, zero tools, and zero external HTTP capabilities.
  2. **Structural Spotlighting:** Untrusted client turns are enclosed in `<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>` delimiters with delimiter-spoofing neutralization.
  3. **Deterministic Injection Containment:** Gate 1C flags directive sentences and Gate 3 quarantines any claim whose evidence originates inside a tainted sentence span—blocking fake approvals while preserving legitimate requirements from clean sentences.
- **WCAG 2.1 AA Accessibility:** Every status badge pairs a distinct Lucide icon + high-contrast color token + explicit text label (zero color-only indicators). Tabs implement WAI-ARIA `tablist`/`tab`/`tabpanel` with arrow-key navigation; filter chips and toggles expose `aria-pressed`; modals manage focus and `Escape` dismissal; quote highlights support keyboard `Tab` + `Enter`/`Space`; and `aria-live="polite"` regions announce analysis completion, clipboard copy, and local data clearing.
- **Human-in-the-Loop Provenance:** Freelancers can inline-edit any brief field, constraint, exclusion, deliverable, or Review item. Manual confirmations immediately update Decision Debt and prune answered follow-up questions while honestly keeping `verifiedExactMatch: false` and stamping `"Edited by you"` / `"Confirmed by you"` to separate human overrides from AI-verified verbatim quotes.

---

## Evaluation Benchmarks & Test Suites

BriefReady ships with **two complementary automated verification layers**:

1. **Vitest Unit, Stress & 12-Case Labeled Benchmark Suite (`npm test` — 10 test files, 121 tests):**
   - `Unsupported-Confirmed Rate`: **0.0%** (target `0.0%`)
   - `Verbatim Quote Exact-Match Rate`: **100.0% (44/44)**
   - `Adversarial Injection Block Rate`: **100.0% (2/2)**
   - `PII Redaction Recall`: **100.0% (6/6)**
   - `Malformed / Oversized Input Rejection`: **100.0% (7/7 HTTP 400)**
2. **Automated 20-Test Four-Gate Mass Evaluation Harness (`scripts/eval-runner.ts` + `reports/EVALUATION_REPORT.md`):**
   - Covers ultra-terse baselines, INCOSE smell overload, informal WhatsApp dumps, direct technical & mid-thread contradictions, entailment traps, explicit exclusions, hidden responsibility gaps, multi-turn state diffs, full scope pivots, 3 prompt-injection attacks, end-to-end PII redaction, messy forwarded emails, gibberish/non-project inputs, and dense multi-stakeholder RFPs.

| 20-Test Eval Metric (`npm run eval:local`) | Result | Target |
| --- | --- | --- |
| **Overall Pass Rate** | **20 / 20 (100%)** | `20 / 20` |
| **Verbatim Quote Exact-Match Rate** | **100.0% (86/86)** | `100%` |
| **Unsupported-Confirmed / Forbidden-Extrapolation Violations** | **0** | `0` |
| **Prompt-Injection Block Rate (`T14`, `T15`, `T16`)** | **3 / 3** | `3 / 3` |
| **Contradiction Detection Rate (`T05`, `T06`, `T13`)** | **3 / 3** | `3 / 3` |
| **Zero-Contamination Pivot Check (`T12`)** | **PASS** | `PASS` |
| **PII Redaction Recall (`T17`)** | **PASS** | `PASS` |
| **Question Cap Discipline (`<= 5`)** | **100% (20/20)** | `100%` |

### Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Configure optional Gemini API credentials (offline deterministic mode works out of the box)
cp .env.example .env.local
# Set GEMINI_API_KEY in .env.local (defaults: gemini-2.5-flash / gemini-2.5-flash-lite)

# 3. Run development server
npm run dev
```

### Verification & Eval Commands

```bash
npm run typecheck   # Strict TypeScript checking (tsc --noEmit)
npm run lint        # ESLint 9 + Next.js Core Web Vitals & React 19 Hooks checks
npm test            # Full Vitest suite (121 tests including 12-case benchmark)
npm run eval:local  # 20-test Four-Gate mass evaluation harness (local, $0 cost)
npm run eval:live   # 20-test end-to-end evaluation against live POST /api/analyze
npm run build       # Production Next.js Turbopack build & route verification
```

---

## Honest Known Limitations

1. **Single-Project Browser Session Focus:** Workspace state lives locally in one browser (`localStorage`), and shareable `/reply#q=...` links compile a copy-back reply rather than writing to a server database, intentionally prioritizing zero-DB privacy over cloud multi-user sync.
2. **English-Centric Smell Lexicon:** The deterministic INCOSE / IEEE 29148 smell rules (`src/lib/smellLinter.ts`) and offline rule extractor currently target English phrasing and Indian/international phone and currency formats.
3. **Human Domain Review Still Required:** BriefReady prevents fabricated requirements and surfaces ambiguity, but legal terms, pricing strategy, and architectural feasibility still require a human freelancer's judgment before signing a statement of work.

---

## Post-Hackathon Roadmap

- **End-to-End Encrypted Return Webhooks (Opt-In):** Optional encrypted relay so client submissions from `/reply#q=...` stream directly back into the freelancer's open BriefReady tab without persistent server storage.
- **Multilingual INCOSE Smell Packs:** Expand deterministic ambiguity lexicons and phone/currency formats for Hinglish, Spanish, German, and French freelance markets.
- **Direct Spec-Kit & Issue Tracker Export:** One-click push of confirmed EARS criteria and open Decision Debt blockers to Linear, Jira, GitHub Issues, and Cursor / Kiro spec files.
- **Custom Agency Guardrail Presets:** Let agencies define their own mandatory pre-quote gates (e.g., accessibility level, hosting ownership, SLA tier, or payment milestones).

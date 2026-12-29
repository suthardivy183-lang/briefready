# BriefReady — The Assumption Firewall for Client Projects

**BriefReady** turns messy, under-specified client messages (WhatsApp, email, Slack, or Upwork) into verified, editable project briefs, EARS developer specifications, and low-friction client clarification messages—**without inventing a single missing fact**.

Every confirmed requirement is anchored to an exact verbatim quote and character offset inside the client's immutable original message. Anything vague, contradictory, injected, or unstated is surfaced transparently as **Decision Debt** and locked to `To be confirmed`.

---

## Architecture: The Four-Gate Assumption Firewall

```mermaid
flowchart LR
    U["Client Message<br/>(Turn 1..N)"] --> G1["Gate 1: Deterministic Pre-Flight<br/>PII Masker · INCOSE Smell Linter<br/>Prompt-Injection Detector"]
    G1 --> G2["Gate 2: Constrained Pass A<br/>Spotlighting Delimiters<br/>Flat JSON Schema · Zero Tools"]
    G2 --> M["Merge Missed Gate 1 Smells"]
    M --> G3["Gate 3: VERITYGATE Verifier<br/>Exact Offset Match · Auto-Downgrade<br/>Injection Containment · TBC Lock"]
    G3 --> G4["Gate 4: Pass B Entailment Auditor<br/>Adversarial Fact-Check on<br/>Surviving Confirmed Claims Only"]
    G4 --> DD["Decision Debt & State-Diff Engine<br/>Tier 1 (×3) · Tier 2 (×2) · Tier 3 (×1)<br/>Readiness Gate + Clarification Loop"]
    G1 -. "Missing API key or<br/>Gemini outage" .-> FB["Offline Deterministic Fallback<br/>(Full Gate 1 + Gate 3 Parity)"]
    FB --> DD
```

```text
Raw Client Turns (1..N)
  │
  ├─► [Gate 1A] Local PII & Secret Masker      (emails, +91/intl phones, sk-/AIza/Bearer tokens)
  ├─► [Gate 1B] INCOSE / IEEE 29148 Linter     (R7 subjective, TIME-01, R8 escape, R9 open list, R1, R26)
  ├─► [Gate 1C] Prompt-Injection Detector      (flags meta-directives & isolates tainted sentence spans)
  │
  ▼
[Gate 2] Spotlighting + Pass A Extraction      (<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>, zero tools, 20s + 1 retry)
  │      └─ Merges any Gate 1 smells missed by Pass A
  ▼
[Gate 3] VERITYGATE Deterministic Verifier     (verbatim substring + offsets; hallucinated → unverified;
  │                                             injected → missing; missing hygiene; DraftBrief TBC lock)
  ▼
[Gate 4] Pass B Semantic Entailment Auditor    (adversarial check ONLY on surviving confirmed items;
  │                                             partially_supported → unclear; unsupported → unverified)
  ▼
[Decision Debt + State-Diff + Clarification Loop]
  └─ Tier 1 (×3) / Tier 2 (×2) / Tier 3 (×1) → BLOCKED_FOR_ESTIMATION | READY_FOR_INDICATIVE_ESTIMATE | READY_TO_BUILD
  └─ Turn 2+ Client Reply / Micro-Card Preview → Fresh recomputation across all turns + live State-Diff Banner
```

---

## Three Named Improvements (Before vs. After)

### 1. VERITYGATE Zero-Fabrication & Pass B Semantic Entailment Firewall
- **Before:** Single-pass LLM brief generators routinely hallucinate page counts, budgets, Stripe integrations, or compliance requirements to produce "polished-looking" briefs—and can be hijacked by client-embedded prompt injections.
- **After:** Every claim must survive **both** deterministic exact-substring & offset verification (Gate 3) and adversarial quote-only entailment verification (Gate 4 / Pass B). Unbacked `confirmed` claims auto-downgrade to `unverified`, prompt-injection claims convert to `missing` with fabricated quotes stripped, and `sanitizeDraftBrief` locks unbacked brief fields strictly to `To be confirmed`.

### 2. Weighted Decision Debt & Bidirectional Verbatim Sync
- **Before:** Arbitrary "% complete" progress bars hide fixed-price estimation risks (e.g., showing "70% complete" when launch date, scope size, and budget are all missing) and force reviewers to manually hunt through raw chat threads.
- **After:** Unresolved items are scored by engineering impact (`Tier 1 Estimation Blockers ×3`, `Tier 2 Implementation Blockers ×2`, `Tier 3 Design Deferrables ×1`) to drive an honest Readiness Gate (`BLOCKED_FOR_ESTIMATION` vs. `READY_FOR_INDICATIVE_ESTIMATE` vs. `READY_TO_BUILD`). Clicking—or pressing `Enter`/`Space` on—any Evidence Ledger card smoothly scrolls and pulses the exact verbatim `<mark>` span (`chars X–Y`) inside the immutable Left Pane, and vice versa.

### 3. Multi-Turn State-Diff Clarification Loop & Zero-Login Client Micro-Card
- **Before:** Sending 15 open-ended clarification questions stalls client replies, and bolting follow-up answers onto a single prompt lets old invalidated assumptions bleed through.
- **After:** BriefReady caps outgoing questions to the **3–5 highest-leverage decisions** with tappable `[A]`/`[B]`/`[C]`/`[D]` options formatted for WhatsApp or Email, plus a zero-login **Client Quick-Reply Micro-Card Preview** (with optional browser Web Speech dictation). Re-verifying appends immutable `Turn N`, recomputes the entire ledger fresh from all turns, and displays a live **State-Diff Banner** showing resolved transitions alongside unanswered items that *still* remain uninvented.

---

## Privacy, Security, Accessibility & Human Oversight

- **Zero-DB Privacy Architecture:** `/api/analyze` is 100% stateless (`Cache-Control: no-store`), never persists client data on a server, and never logs raw request bodies. Workspace autosave uses browser-only `localStorage` (`briefready_session_v1`) with a 1-click **Clear Local Data** wipe button. Optional local PII masking redacts emails, Indian/international phone numbers, URL tokens, and API keys before any model call.
- **OWASP LLM01:2025 Prompt-Injection Defenses:**
  1. **Zero-Tool / Zero-Action Sandbox:** Gemini calls receive zero function declarations, zero tools, and zero external HTTP capabilities.
  2. **Structural Spotlighting:** Untrusted client turns are enclosed in `<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>` delimiters with delimiter-spoofing neutralization.
  3. **Deterministic Injection Containment:** Gate 1C flags directive sentences and Gate 3 quarantines any claim whose evidence originates inside a tainted sentence span—blocking fake approvals while preserving legitimate requirements from clean sentences.
- **WCAG 2.1 AA Accessibility:** Every status badge pairs a distinct Lucide icon + high-contrast color token + explicit text label (zero color-only indicators). Interactive tabs implement WAI-ARIA `tablist`/`tab`/`tabpanel` with arrow-key navigation; filter chips and toggles expose `aria-pressed`; modals manage focus and `Escape` dismissal; quote highlights support keyboard `Tab` + `Enter`/`Space`; and `aria-live="polite"` regions announce analysis completion, clipboard copy, and data clearing.
- **Human-in-the-Loop Provenance:** Freelancers can inline-edit any brief field, constraint, exclusion, deliverable, or Evidence Ledger card. User overrides are explicitly stamped `Human-Edited` or `Manually Confirmed` to preserve provenance distinction from AI-verified verbatim quotes, and all exports carry a UTC timestamp + `"Generated with BriefReady — Human Reviewed"`.

---

## Evaluation Benchmark & Verification

BriefReady includes a **12-case labeled evaluation benchmark** (`src/data/benchmarkDataset.ts` & `src/lib/__tests__/benchmark.test.ts`) exercising vague clinic briefs, contradictory scopes, detailed specs, missing content owners, explicit exclusions, adversarial prompt injections, INCOSE smell-heavy text, multi-turn Turn 1 → Turn 2 state transitions, PII redaction, terse inputs, and malformed/oversized input rejection.

| Benchmark Metric | Result | Target |
| --- | --- | --- |
| **Unsupported-Confirmed Rate** | **0.0%** | `0.0%` |
| **Verbatim Quote Exact-Match Rate** | **100.0% (42/42)** | `100.0%` |
| **Adversarial Injection Block Rate** | **100.0% (2/2)** | `100.0%` |
| **PII Redaction Recall** | **100.0% (6/6)** | `100.0%` |
| **Malformed / Oversized Input Rejection** | **100.0% (7/7 HTTP 400)** | `100.0%` |

### Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Configure optional Gemini API credentials (offline fallback works out of the box)
cp .env.example .env.local
# Set GEMINI_API_KEY in .env.local for live Pass A + Pass B Gemini mode

# 3. Run development server
npm run dev
```

### Verification Commands

```bash
npm run typecheck   # Strict TypeScript checking (tsc --noEmit)
npm run lint        # ESLint 9 + Next.js Core Web Vitals & React Hooks checks
npm test            # Full Vitest suite including the 12-case labeled benchmark
npm run build       # Production Next.js Turbopack build & route check
```

---

## Honest Known Limitations

1. **Single-Project Browser Session Focus:** Workspace state lives locally in one browser (`localStorage`), so multi-device sync, client-facing hosted URLs, and multi-project folders are intentionally omitted to keep privacy strictly zero-DB.
2. **English-Centric Smell Lexicon:** The deterministic INCOSE / IEEE 29148 smell rules (`src/lib/smellLinter.ts`) and offline rule extractor currently target English phrasing and Indian/international phone formats.
3. **Human Domain Review Still Required:** BriefReady prevents fabricated requirements and highlights ambiguity, but legal compliance, pricing strategy, and architectural feasibility still require a human freelancer's judgment before signing a statement of work.

---

## Post-Hackathon Roadmap

- **Signed Zero-Login Client Share Links:** Ephemeral, end-to-end encrypted share links allowing real clients to complete the Micro-Card on mobile and return a signed Turn 2 JSON reply without creating an account.
- **Multilingual INCOSE Smell Packs:** Expand deterministic ambiguity lexicons and phone/currency formats for Hinglish, Spanish, German, and French freelance markets.
- **Direct Spec-Kit & Issue Tracker Export:** One-click push of confirmed EARS criteria and open Decision Debt blockers to Linear, Jira, GitHub Issues, and Cursor `.cursorrules` / Spec Kit markdown files.
- **Custom Agency Guardrail Presets:** Let agencies define their own mandatory pre-quote gates (e.g., accessibility level, hosting ownership, SLA tier, or payment milestones).

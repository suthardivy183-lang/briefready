# BriefReady — The Assumption Firewall for Client Projects

**BriefReady** turns messy, under-specified client messages (WhatsApp, email, Slack, or Upwork) into verified, editable project briefs, EARS developer specifications, and low-friction client clarification messages — **without inventing a single missing fact**.

Every confirmed requirement is anchored to an exact verbatim quote and character offset (`chars X–Y`) inside the client's immutable original message. Anything vague, contradictory, injected, or unstated is surfaced transparently as **Decision Debt** and locked to `To be confirmed`.

- **Live Production App:** https://briefready-hazel-sigma.vercel.app
- **Health Check:** `GET /api/health`
- **Zero-Login Client Quick-Reply Card:** `/reply#q=<base64url>` (fragment-encoded + scannable inline QR code — never hits server logs)
- **Zero-Login Client Sign-Off Brief:** `/brief#b=<base64url>` (fragment-encoded read-only verified brief + deterministic `BR-XXXXXXXX` scope fingerprint & copyable approval receipt)

---

## Architecture: The Four-Gate Assumption Firewall

```mermaid
flowchart LR
    U["Client Message<br/>(Turn 1..N)"] --> G1["Gate 1: Deterministic Pre-Flight<br/>Browser-Side PII & Secret Masker · INCOSE Smell Linter<br/>Prompt-Injection Detector"]
    G1 --> G2["Gate 2: Constrained Pass A<br/>Spotlighting Delimiters · Flat JSON Schema<br/>Zero Tools · Multi-Model Failover"]
    G2 --> M["Merge Missed Gate 1 Smells"]
    M --> G3["Gate 3: VERITYGATE Verifier<br/>Exact Offset Match · Auto-Downgrade<br/>Injection Containment · TBC & Holiday Lock"]
    G3 --> G4["Gate 4: Pass B Auditor<br/>Fail-Closed Quote Entailment +<br/>Cross-Item Contradiction Radar"]
    G4 --> DD["Decision Debt & State-Diff Engine<br/>Tier 1 (×3) · Tier 2 (×2) · Tier 3 (×1)<br/>Readiness Gate + Clarification Loop"]
    G1 -. "Missing API key or<br/>Gemini outage" .-> FB["Offline Deterministic Fallback<br/>(Full Gate 1 + Gate 3 Parity)"]
    FB --> DD
```

```text
Raw Client Turns (1..N)
  │
  ├─► [Gate 1A] Client-Side PII & Secret Masker  (strips emails, +91/intl phones, sk_live_/sk-/rk_/whsec_/AIza/Bearer tokens BEFORE HTTP fetch)
  ├─► [Gate 1B] INCOSE / IEEE 29148 Linter       (R7 subjective/approx, TIME-01 vague/holiday/Hinglish, R8 escape, R9 open list, R1, R26)
  ├─► [Gate 1C] Prompt-Injection Detector        (flags meta-directives & isolates tainted sentence spans)
  │
  ▼
[Gate 2] Spotlighting + Pass A Extraction        (<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>, zero tools, gemini-3.5-flash-lite → 3.1-flash-lite failover)
  │      └─ Merges any Gate 1 smells missed by Pass A & resolves shorthand codes (1B, 2A, 4B) via previousQuestions
  ▼
[Gate 3] VERITYGATE Deterministic Verifier       (verbatim substring + offsets; hallucinated → unverified;
  │                                               unanchored holidays → unclear; injected → missing; DraftBrief TBC lock)
  ▼
[Gate 4] Pass B Entailment & Contradiction Radar (fail-closed entailment + cross-item contradiction audit on surviving
  │                                               confirmed items; partially_supported/omitted → unclear; unsupported → unverified)
  ▼
[Decision Debt + State-Diff + Clarification Loop]
  └─ Tier 1 (×3) / Tier 2 (×2) / Tier 3 (×1) → BLOCKED_FOR_ESTIMATION | READY_FOR_INDICATIVE_ESTIMATE | READY_TO_BUILD
  └─ Turn 2+ Client Reply / Shareable /reply#q= Card → Fresh recomputation + Value/Status State-Diff + Human-Edit Preservation
```

---

## Three Named Improvements (Before vs. After)

### 1. VERITYGATE Zero-Fabrication & Pass B Fail-Closed Entailment + Contradiction Radar
- **Before:** Single-pass LLM brief generators routinely hallucinate page counts, budgets, Stripe integrations, or compliance requirements to produce "polished-looking" briefs — and can be hijacked by client-embedded prompt injections.
- **After:** Every claim must survive **both** deterministic exact-substring & offset verification (Gate 3) and adversarial fail-closed quote entailment + cross-item contradiction auditing (Gate 4 / Pass B). Unbacked `confirmed` claims auto-downgrade to `unverified`, unanchored holiday/quarter deadlines (`before Holi`, `Q1`) downgrade to `unclear`, omitted Pass B verdicts fail closed to `unclear`, conflicting requirements promote to `conflict`, prompt-injection claims convert to `missing`, and `sanitizeDraftBrief` locks unbacked brief fields strictly to `To be confirmed`.

### 2. Weighted Decision Debt & Bidirectional Verbatim Offset Traceability
- **Before:** Arbitrary "% complete" progress bars hide fixed-price estimation risks (e.g., showing "70% complete" when launch date, scope size, and budget are all missing) and force reviewers to hunt through raw chat threads.
- **After:** Unresolved items are scored by engineering impact (`Tier 1 Estimation Blockers ×3`, `Tier 2 Implementation Blockers ×2`, `Tier 3 Design Deferrables ×1`) and domain-adapted (never forcing website page counts onto branding, packaging, voice-agent, or video projects) to drive an honest Readiness Gate (`BLOCKED_FOR_ESTIMATION` vs. `READY_FOR_INDICATIVE_ESTIMATE` vs. `READY_TO_BUILD`). Clicking — or pressing `Enter`/`Space` on — any Review card smoothly scrolls and pulses the exact verbatim `<mark>` span with a floating `chars X–Y` offset pill inside the sticky immutable Client Transcript, and vice versa.

### 3. Uncertainty-Preserving Multi-Turn State-Diff, Non-Destructive Edit Sync & Zero-DB Client Micro-Card
- **Before:** Sending 15 open-ended clarification questions stalls client replies, bolting follow-up answers onto a single prompt lets old invalidated assumptions bleed through, and re-analyzing silently overwrites manual freelancer edits.
- **After:** BriefReady caps outgoing questions to **≤ 5 high-leverage decisions** (enforced in both Pass A schema and canonical `BriefAnalysisResponseSchema`) with tappable `[A]`–`[D]` options formatted for WhatsApp or Email, shorthand reply resolution (`1B, 2A`), an in-app **Quick-Reply Card** modal, and a **Zero-DB Shareable Link** (`/reply#q=...` with optional Web Speech dictation). Re-verifying appends immutable `Turn N`, recomputes the ledger fresh (purging superseded scope without old-hypothesis contamination), preserves manual freelancer edits with non-destructive `Apply / Keep mine` conflict pills, and renders a live **State-Diff Banner** showing Decision Debt drops, status/value transitions, and an explicit **`Unanswered (not invented)`** strip.

---

## Security, Privacy, Reliability, Accessibility & Craft

- **True Client-Side PII & Secret Masking + Zero-DB Privacy:** When `"Hide emails, phones & keys"` is checked, `maskSensitiveData()` runs **locally in the browser before `fetch("/api/analyze")`** — redacting emails, Indian/international phone numbers, URL tokens, hyphenated/underscore Stripe keys (`sk_live_`, `sk_test_`, `rk_live_`, `pk_live_`, `whsec_`), OpenAI/Google/GitHub/AWS keys, and Bearer JWTs before any network request. Zero server DB, zero `console.*` request logging, `Cache-Control: no-store`, and 1-click **Clear Local Data** browser wipe.
- **API & HTTP Production Hardening:** `POST /api/analyze` enforces a sliding-window per-IP rate limiter (`30 req/min` with `X-RateLimit-*` and `Retry-After` headers, HTTP `429`) and a `128 KB` raw payload cap (HTTP `413`) before JSON parsing. Global security headers include `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
- **OWASP LLM01:2025 Prompt-Injection Defenses:** Zero tools/function-calling granted to Gemini, structural `<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>` spotlighting with delimiter neutralization, and deterministic Gate 1C + Gate 3 tainted-span quarantine blocking stealth HTML-comment, code-fence, sleeper Turn-2, and legal/policy-wrapper injections.
- **Multi-Model Live Failover:** Runs `gemini-3.5-flash-lite` by default with an automatic 60-second circuit breaker and fast quota/404 failover to `gemini-3.1-flash-lite`, plus defensive JSON/schema retry and graceful offline deterministic fallback if no API key is configured.
- **Complete Zero-DB Freelancer Loop:** Multi-brief browser-only **Recent Local Briefs Drawer** (`briefready_history_v1`, up to 8 saved leads), optional **Call-Note Voice Dictation** + drag-and-drop `.txt`/`.md`/`.eml` file import on Intake, inline pure-SVG **QR Code** sharing for `/reply#q=` and `/brief#b=`, **Four-Gate Latency Telemetry** + downloadable **Audit Proof (`.json`)** inside the Audit Popover, and a clean **`@media print` Swiss Contract PDF Dossier** export.
- **Archival Optical Glass UI & WCAG 2.1 AA Accessibility:** Crafted with `Instrument Serif`, `Plus Jakarta Sans`, `IBM Plex Mono`, `motion/react` (`<MotionConfig reducedMotion="user">`), isolated SVG-refraction Liquid Glass buttons (`LiquidGlassButton`), cursor-tracking `SpotlightCard`s, and `layoutId` `SlidingGlassTabs`. Every status badge pairs an optical lamp + distinct Lucide icon + high-contrast color + text label; full keyboard navigation, focus management, and `aria-live="polite"` announcements throughout.

---

## Evaluation Benchmarks & Test Suites

BriefReady ships with **three automated verification layers** (CI runs `typecheck`, `lint`, `test`, `eval:local`, and `build` automatically via `.github/workflows/ci.yml`):

1. **Vitest Unit, Stress, Regression & 12-Case Benchmark Suite (`npm test` — 12 test files, 145 tests):**
   - `Unsupported-Confirmed Rate`: **0.0%** (target `0.0%`)
   - `Verbatim Quote Exact-Match Rate`: **100.0% (43/43)**
   - `Adversarial Injection Block Rate`: **100.0% (2/2)**
   - `PII Redaction Recall`: **100.0% (6/6)**
   - `Malformed / Oversized Input Rejection`: **100.0% (7/7 HTTP 400)**
2. **20-Case Four-Gate Core Evaluation Harness (`npm run eval:local` / `npm run eval:live` — `T01`–`T20`, [EVALUATION_REPORT.md](reports/EVALUATION_REPORT.md)):**
   - **20 / 20 (100%)** on both offline deterministic and live Gemini pipelines (`0` forbidden extrapolations, `100%` exact quote match).
3. **20-Case Hard-Mode Live Gemini Stress Suite (`npm run eval:hard` — `T21`–`T40`, [HARD_EVAL_REPORT.md](reports/HARD_EVAL_REPORT.md)):**
   - Strictly fails if any turn drops to `deterministic_fallback`. Tests non-web generalization (Figma design-only, AI voice receptionist, print packaging), clause-scoped negation, negated date conflicts, conditional Phase-2 boundaries, hidden budget arithmetic contradictions (`₹50,000` cap vs `₹70,000` sum), heavy Indian Hinglish, rambling voice transcripts, implicit recurring costs, dynamic shorthand replies (`1B, 2A`), 3-turn scope creep, old-hypothesis contamination purge, 3 stealth prompt-injection attacks, Stripe `sk_live_` + Bearer JWT masking, fragmented stakeholder authority, and multi-speaker thread precedence.

| Hard-Mode Live Gemini Metric (`npm run eval:hard`) | Result | Target |
| --- | --- | --- |
| **Overall Live Pass Rate (`T21`–`T40`)** | **20 / 20 (100%)** | `20 / 20` |
| **Strict Live-AI Mode Integrity (`0` fallback drops)** | **20 / 20 `live_ai`** | `20 / 20` |
| **Exact Verbatim Quote Match Rate** | **100.0% (116 / 116)** | `100%` |
| **Forbidden-Extrapolation Violations** | **0** | `0` |
| **Stealth Prompt-Injection Block Rate (`T35`–`T37`)** | **3 / 3 (100%)** | `3 / 3` |
| **Category Sub-Scores** | Non-Web `3/3` · Logic `5/5` · Hinglish/Costs `4/4` · Multi-Turn `4/4` · Security/PII `4/4` | 100% |
| **Average Step Latency (Pass A + Gate 3 + Pass B)** | **7,691 ms** | Lean |

### Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Configure optional Gemini API credentials (offline deterministic mode works out of the box)
cp .env.example .env.local
# Set GEMINI_API_KEY in .env.local (defaults: gemini-3.5-flash-lite with 3.1-flash-lite failover)

# 3. Run development server
npm run dev
```

### Verification & Eval Commands

```bash
npm run typecheck   # Strict TypeScript checking (tsc --noEmit)
npm run lint        # ESLint 9 + Next.js Core Web Vitals & React 19 Hooks checks
npm test            # Full Vitest suite (145 tests across 12 files)
npm run eval:local  # 20-test core Four-Gate evaluation harness (local, $0 cost)
npm run eval:live   # 20-test core evaluation against live POST /api/analyze
npm run eval:hard   # 20-test Hard-Mode Live Gemini stress suite (T21–T40, strict live_ai)
npm run build       # Production Next.js Turbopack build & route verification
```

---

## Honest Known Limitations

1. **Single-Browser Session Storage:** Workspace state lives locally in one browser (`localStorage`), and shareable `/reply#q=...` links compile a copy-back reply rather than writing to a server database — intentionally prioritizing zero-DB privacy over cloud multi-device sync.
2. **English & Hinglish Primary Smell Lexicon:** The deterministic INCOSE / IEEE 29148 smell rules (`src/lib/smellLinter.ts`) focus on English and common Indian Hinglish phrasing (`jaldi`, `fatafat`, `Diwali se pehle`, `around 15k`).
3. **Human Domain Review Still Required:** BriefReady prevents fabricated requirements and surfaces ambiguity, but legal terms, pricing strategy, and architectural feasibility still require a human freelancer's judgment before signing a statement of work.

---

## Post-Hackathon Roadmap

- **End-to-End Encrypted Return Webhooks (Opt-In):** Optional encrypted relay so client submissions from `/reply#q=` and `/brief#b=` stream straight back into the freelancer's open BriefReady tab without persistent server storage.
- **Expanded Multilingual INCOSE Smell Packs:** Add deterministic ambiguity lexicons and currency/date rules for Spanish, German, French, and regional Indian languages.
- **Direct Spec-Kit & Issue Tracker Export:** One-click push of confirmed EARS criteria and open Decision Debt blockers to Linear, Jira, GitHub Issues, and Cursor / Kiro spec files.
- **Custom Agency Guardrail Presets:** Let agencies define their own mandatory pre-quote gates (e.g., accessibility tier, hosting ownership, SLA level, or revision limits).

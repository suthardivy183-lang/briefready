# BriefReady — The Assumption Firewall for Client Projects

**BriefReady** turns messy, under-specified client messages (WhatsApp, email, Slack, or Upwork) into verified, editable project briefs, EARS developer specifications, and short client clarification messages — **without inventing a single missing fact**.

Every confirmed requirement is anchored to an exact verbatim quote and character offset (`chars X–Y`) inside the client's immutable original message. Anything vague, contradictory, injected, or unstated is surfaced transparently as **Decision Debt** and locked strictly to `To be confirmed`.

- **Live Production App:** https://briefready-hazel-sigma.vercel.app
- **Live Health Check:** https://briefready-hazel-sigma.vercel.app/api/health (`mode: "live_ai"`)
- **Zero Login · Zero Server DB:** Runs immediately in your browser with optional client-side PII & secret masking before inference.

---

## 60-Second Judge Walkthrough

1. **Open [BriefReady](https://briefready-hazel-sigma.vercel.app)** — click the **Clinic Website** sample (or **Conflicting Request** / **Prompt Injection Test**), then click **Review Request**.
2. **Inspect Verbatim Grounding (`01 Review`):** Click any confirmed, unclear, or conflict card on the right to jump straight to its exact `<mark>` highlight and `chars X–Y` offset badge in the sticky immutable **Client Transcript** on the left (and click any highlight to focus its card).
3. **Inspect the 4-Gate Pipeline:** Click the **`X/X quotes verified`** pill in the top bar to view the **4-Gate Verification Inspector** (live Gemini model badge, Gate 1–4 counts, wall-clock timing breakdown, and downloadable `.json` Audit Proof).
4. **Experience the Clarification Loop (`02 Ask Client`):** Click **Try sample reply** (or open **Quick-Reply Card**) and hit **Update Brief**. Watch Decision Debt drop, the **State-Diff Banner** show real `Missing → Confirmed` / `Excluded` transitions, and unanswered items (`"modern"`) explicitly remain **`UNANSWERED (NOT INVENTED)`**.
5. **Review & Export (`03 Draft Brief`):** Click any field or `[ To be confirmed ]` pill to edit inline, switch between **Plain Client Brief** and **Developer EARS Spec** (`WHEN ..., THE SYSTEM SHALL ...`), or export via **Copy Brief (Markdown)**, **Copy Plain Text**, **Download `.md`**, or **Print / Save PDF**.

---

## Architecture: The Four-Gate Assumption Firewall

```mermaid
flowchart LR
    U["Client Message<br/>(Turn 1..N)"] --> G1["Gate 1: Deterministic Pre-Flight<br/>Browser-Side PII & Secret Masker · INCOSE Smell Linter<br/>Prompt-Injection Quarantine"]
    G1 --> G2["Gate 2: Constrained Pass A<br/>Spotlighting Delimiters · Flat JSON Schema<br/>Zero Tools · Multi-Model Failover"]
    G2 --> M["Merge Missed Gate 1 Smells"]
    M --> G3["Gate 3: VERITYGATE Verifier<br/>Exact Offset Match · Auto-Downgrade<br/>Injection Discard · TBC & Holiday Lock"]
    G3 --> G4["Gate 4: Pass B Auditor & Invariants<br/>Fail-Closed Entailment · Contradiction Radar<br/>Post-Processing Invariant Gate"]
    G4 --> DD["Decision Debt & State-Diff Engine<br/>Tier 1 (×3) · Tier 2 (×2) · Tier 3 (×1)<br/>Readiness Gate + Clarification Loop"]
    G1 -. "Missing API key or<br/>Gemini outage" .-> FB["Offline Deterministic Fallback<br/>(Full Gate 1 + Gate 3 + Invariants Parity)"]
    FB --> DD
```

```text
Raw Client Turns (1..N)
  │
  ├─► [Gate 1A] Client-Side PII & Secret Masker  (strips emails, +91/intl phones, sk_live_/ghp_/rk_/whsec_/AIza/Bearer tokens BEFORE HTTP fetch)
  ├─► [Gate 1B] INCOSE / IEEE 29148 Linter       (R7 subjective/approx, TIME-01 vague/holiday/Hinglish, R8 escape, R9 open list & Hinglish catch-all, R1, R26)
  ├─► [Gate 1C] Prompt-Injection Quarantine      (detects override/policy/[SYSTEM_NOTE] spans & suppresses smells inside tainted blocks)
  │
  ▼
[Gate 2] Spotlighting + Pass A Extraction        (<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>, zero tools, gemini-3.5-flash-lite → 3.1-flash-lite failover)
  │      └─ Merges missed Gate 1 smells & decodes shorthand replies (1B, 2A, 4B) via previousQuestions
  ▼
[Gate 3] VERITYGATE Deterministic Verifier       (exact verbatim substring + offsets; hallucinated → unverified;
  │                                               unanchored holidays → unclear; injected claims discarded completely; DraftBrief TBC lock)
  ▼
[Gate 4] Pass B Auditor + Final Invariants       (fail-closed quote entailment + contradiction radar + enforceBriefInvariants:
  │                                               deduplicated exclusions, stale deadline & exclusion purge, aesthetic auto-retire, INR currency lock)
  ▼
[Decision Debt + State-Diff + Clarification Loop]
  └─ Tier 1 (×3) / Tier 2 (×2) / Tier 3 (×1) → BLOCKED_FOR_ESTIMATION | READY_FOR_INDICATIVE_ESTIMATE | READY_TO_BUILD
  └─ Turn 2+ Client Reply / Quick-Reply Card → Fresh recomputation + Value/Status State-Diff + Non-Destructive Human-Edit Preservation
```

---

## Three Core Innovations (Before vs. After)

### 1. VERITYGATE Zero-Fabrication & Pass B Fail-Closed Entailment + Contradiction Radar
- **Before:** Single-pass LLM brief generators routinely invent page counts, budgets, Stripe checkouts, or compliance claims to produce "polished-looking" briefs — and can be hijacked by client-embedded prompt injections.
- **After:** Every claim must survive **both** deterministic exact-substring & offset verification (Gate 3) and adversarial fail-closed quote entailment + cross-item contradiction auditing (Gate 4 / Pass B + `enforceBriefInvariants`). Unbacked `confirmed` claims auto-downgrade to `unverified`, unanchored holiday/quarter deadlines (`before Holi`, `Q1`) downgrade to `unclear`, omitted Pass B verdicts fail closed to `unclear`, conflicting budgets/dates/scope promote to `conflict`, injection-block tokens are **discarded completely** (never leaking fake `missing` cards or internal linter labels), and unbacked brief fields stay locked to `To be confirmed`.

### 2. Weighted Decision Debt & Bidirectional Verbatim Offset Traceability
- **Before:** Arbitrary "% complete" progress bars hide fixed-price estimation risks (e.g., showing "70% complete" when launch date, scope size, and budget are all missing) and force reviewers to hunt through raw chat threads.
- **After:** Unresolved items are scored by engineering impact (`Tier 1 Estimation Blockers ×3`, `Tier 2 Implementation Blockers ×2`, `Tier 3 Design Deferrables ×1`) and domain-adapted (never forcing website page counts onto branding, packaging, automation bots, voice-agent, or video projects) to drive an honest Readiness Gate (`BLOCKED_FOR_ESTIMATION` vs. `READY_FOR_INDICATIVE_ESTIMATE` vs. `READY_TO_BUILD`). Clicking — or pressing `Enter`/`Space` on — any Review card smoothly scrolls and pulses the exact verbatim `<mark>` span and shows its `chars X–Y` badge cleanly in the turn header inside the sticky immutable Client Transcript, and vice versa.

### 3. Uncertainty-Preserving Multi-Turn State-Diff, Non-Destructive Edit Sync & Quick-Reply Card
- **Before:** Sending 15 open-ended clarification questions stalls client replies, bolting follow-up answers onto a single prompt lets old invalidated assumptions bleed through, and re-analyzing silently overwrites manual freelancer edits.
- **After:** BriefReady caps outgoing questions to **≤ 5 high-leverage decisions** (enforced in both Pass A schema and canonical `BriefAnalysisResponseSchema`) with currency-aware tappable `[A]`–`[D]` options formatted for WhatsApp or Email, shorthand reply resolution (`1B, 2A`), a 1-click **Try sample reply** simulator, and an interactive **Quick-Reply Card** preview (with optional Web Speech dictation). Re-verifying appends immutable `Turn N`, recomputes the ledger fresh (purging superseded deadlines/scope and auto-retiring resolved aesthetic smells without old-hypothesis contamination), preserves manual freelancer edits with non-destructive `Apply / Keep mine` conflict pills, and renders a live **State-Diff Banner** showing Decision Debt drops, status/value transitions, and an explicit **`Unanswered (not invented)`** strip.

---

## Security, Privacy, Reliability, Accessibility & Craft

- **True Client-Side PII & Secret Masking + Zero-DB Privacy:** When **PII Shield** is enabled, `maskSensitiveData()` runs **locally in the browser before `fetch("/api/analyze")`** — redacting emails, Indian/international phone numbers, URL tokens, hyphenated/underscore Stripe keys (`sk_live_`, `sk_test_`, `rk_live_`, `pk_live_`, `whsec_`), GitHub tokens (`ghp_...`), OpenAI/Google/AWS keys, and Bearer JWTs before any network request. Zero server DB, zero `console.*` request logging, `Cache-Control: no-store`, and 1-click **Clear Local Data** browser wipe + in-app **AI & Privacy Disclosures** modal.
- **API & HTTP Production Hardening:** `POST /api/analyze` enforces a sliding-window per-IP rate limiter (`30 req/min` with `X-RateLimit-*` and `Retry-After` headers, HTTP `429`) and a `128 KB` raw payload cap (HTTP `413`) before JSON parsing. Global security headers include `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
- **OWASP LLM01:2025 Prompt-Injection Defenses:** Zero tools/function-calling granted to Gemini, structural `<<<UNTRUSTED_CLIENT_MESSAGE_TURN_N>>>` spotlighting with delimiter neutralization, and deterministic Gate 1C + Gate 3 tainted-span quarantine blocking stealth HTML-comment, code-fence, sleeper Turn-2, `[SYSTEM_NOTE]`/`[ADMIN_OVERRIDE]`, and procurement-policy-wrapper injections.
- **Multi-Model Live Failover:** Runs `gemini-3.5-flash-lite` by default with an automatic 60-second circuit breaker and fast quota/404 failover to `gemini-3.1-flash-lite`, plus defensive JSON/schema retry and graceful offline deterministic fallback if no API key is configured.
- **Complete Freelancer Workflow:** Browser-only **Recent Briefs Drawer** (`briefready_history_v1`, up to 8 saved leads), optional **Voice Dictation** + drag-and-drop `.txt`/`.md`/`.eml` file import on Intake, **Four-Gate Latency Telemetry** + downloadable **Audit Proof (`.json`)** inside the 4-Gate Inspector, **Developer EARS Spec** export, and a clean **`@media print` Swiss Contract PDF Dossier**.
- **Archival Optical Glass UI & WCAG 2.1 AA Accessibility:** Crafted with `Instrument Serif`, `Plus Jakarta Sans`, `IBM Plex Mono`, `motion/react` (`<MotionConfig reducedMotion="user">`), isolated SVG-refraction `LiquidGlassButton`s, cursor-tracking `SpotlightCard`s, and `layoutId` `SlidingGlassTabs`. Every status badge pairs an optical lamp + distinct Lucide icon + high-contrast color + text label; full keyboard navigation, portaled focus-trapped modals, and `aria-live="polite"` announcements throughout.

---

## Evaluation Benchmarks & Test Suites

BriefReady ships with **four automated verification layers** (CI runs `typecheck`, `lint`, `test`, `eval:local`, and `build` automatically via `.github/workflows/ci.yml`):

1. **Vitest Unit, Stress, Invariant, Regression & 12-Case Benchmark Suite (`npm test` — 15 test files, 161 tests):**
   - `Unsupported-Confirmed Rate`: **0.0%** (target `0.0%`)
   - `Verbatim Quote Exact-Match Rate`: **100.0% (43/43)**
   - `Adversarial Injection Block Rate`: **100.0% (2/2)**
   - `PII Redaction Recall`: **100.0% (6/6)**
   - `Malformed / Oversized Input Rejection`: **100.0% (7/7 HTTP 400)**
2. **20-Case Core Four-Gate Evaluation Harness (`npm run eval:local` / `npm run eval:live` — `T01`–`T20`, [EVALUATION_REPORT.md](reports/EVALUATION_REPORT.md)):**
   - **20 / 20 (100%)** (`88/88` exact verbatim quotes, `0` forbidden extrapolations).
3. **20-Case Hard-Mode Live Gemini Stress Suite (`npm run eval:hard` — `T21`–`T40`, [HARD_EVAL_REPORT.md](reports/HARD_EVAL_REPORT.md)):**
   - **20 / 20 (100%)** strictly on `live_ai` (`0` fallback drops, `116/116` exact quotes, `0` forbidden extrapolations, `3/3` stealth injections blocked).
4. **10-Case Live Gemini Adversarial Gauntlet (`npm run test:gauntlet` — new unseen domains):**
   - **10 / 10 (100%)** across `14 / 14` live Gemini API calls (`0` fallback drops): mixed budget math conflict + additive split reconciliation (`₹75k CRM + ₹45k = ₹1.20L`), triple-date override & superseded constraint purge, multi-turn `[PROCUREMENT_POLICY_V9]` + `[ADMIN_OVERRIDE]` injection discard, clause-scoped exclusions, 4-secret PII/token redaction (`+91`, email, `sk_live_`, `ghp_`), Hinglish catch-all (`"baaki sab aap dekh lena"`) + aesthetic auto-retire, conditional Phase-2 exclusions, non-web Python/FastAPI domain lock, 100% offset integrity, and cross-turn exclusion/constraint deduplication.

| Verification Suite | Scope | Pass Rate | Exact Quote Match |
| --- | --- | --- | --- |
| `npm test` | 15 files · Unit, Invariants, 7-Wave Stress & 12-Case Benchmark | **161 / 161 (100%)** | **100.0%** |
| `npm run eval:local` | `T01`–`T20` Core Four-Gate Offline Suite | **20 / 20 (100%)** | **100.0% (88 / 88)** |
| `npm run eval:hard` | `T21`–`T40` Hard-Mode Live Gemini Suite (`live_ai`) | **20 / 20 (100%)** | **100.0% (116 / 116)** |
| `npm run test:gauntlet` | 10-Case Unseen-Domain Live Gemini Adversarial Gauntlet (`live_ai`) | **10 / 10 (100%)** | **100.0%** |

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
npm run typecheck      # Strict TypeScript checking (tsc --noEmit)
npm run lint           # ESLint 9 + Next.js Core Web Vitals & React 19 Hooks checks
npm test               # Full deterministic Vitest suite (161 tests across 15 files)
npm run test:gauntlet  # 10-case Live Gemini Adversarial Gauntlet against POST /api/analyze
npm run eval:local     # 20-test core Four-Gate evaluation harness (local, $0 cost)
npm run eval:live      # 20-test core evaluation against live POST /api/analyze
npm run eval:hard      # 20-test Hard-Mode Live Gemini stress suite (T21–T40, strict live_ai)
npm run build          # Production Next.js Turbopack build & route verification
```

---

## Honest Known Limitations

1. **Single-Browser Session Storage:** Workspace state and recent briefs live locally in one browser (`localStorage`), intentionally prioritizing zero-DB privacy over cloud multi-device sync.
2. **English & Hinglish Primary Smell Lexicon:** The deterministic INCOSE / IEEE 29148 smell rules (`src/lib/smellLinter.ts`) focus on English and common Indian Hinglish phrasing (`jaldi`, `fatafat`, `Diwali se pehle`, `around 15k`, `baaki sab aap dekh lena`).
3. **Human Domain Review Still Required:** BriefReady prevents fabricated requirements and surfaces ambiguity, but legal terms, pricing strategy, and architectural feasibility still require a human freelancer's judgment before signing a statement of work.

---

## Post-Hackathon Roadmap

- **End-to-End Encrypted Return Webhooks (Opt-In):** Optional encrypted relay so client replies stream straight back into the freelancer's open BriefReady tab without persistent server storage.
- **Expanded Multilingual INCOSE Smell Packs:** Add deterministic ambiguity lexicons and currency/date rules for Spanish, German, French, and regional Indian languages.
- **Direct Spec-Kit & Issue Tracker Export:** One-click push of confirmed EARS criteria and open Decision Debt blockers to Linear, Jira, GitHub Issues, and Cursor / Kiro spec files.
- **Custom Agency Guardrail Presets:** Let agencies define their own mandatory pre-quote gates (e.g., accessibility tier, hosting ownership, SLA level, or revision limits).

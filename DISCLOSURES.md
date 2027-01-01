# BriefReady Disclosures

This document provides transparent disclosures of external APIs, AI models, open-source frameworks/libraries, AI-assisted development tools, and build-window milestones for **BriefReady**.

---

## 1. External APIs & AI Models

| Provider | Model / Service | Environment Variable | Role in Four-Gate Pipeline | Privacy & Fallback Behavior |
| --- | --- | --- | --- | --- |
| Google AI (Gemini API) | `gemini-3.5-flash-lite` (default extraction model, with automatic `gemini-3.1-flash-lite` circuit-breaker failover) | `GEMINI_EXTRACT_MODEL` | **Gate 2 / Pass A:** Constrained structured requirement extraction via native JSON Schema (`responseMimeType: "application/json"`, zero tools, 22s timeout + exponential-backoff retry + 60s per-model circuit breaker) | Configured via `GEMINI_API_KEY`; client text is spotlighted inside untrusted delimiters and optionally masked locally in the browser *before* HTTP transmission. Automatically fails over to `gemini-3.1-flash-lite` on `429`/`503`/`404` spikes and falls back cleanly to offline deterministic analysis if no key is configured or all models are unavailable. |
| Google AI (Gemini API) | `gemini-3.5-flash-lite` (default verification model, with automatic `gemini-3.1-flash-lite` circuit-breaker failover) | `GEMINI_VERIFY_MODEL` | **Gate 4 / Pass B:** Adversarial fail-closed semantic entailment & cross-item contradiction auditing run strictly on Gate 3-verified `confirmed` items (+ verified exclusions context) | Receives only verbatim quotes + claimed requirement titles/summaries (never raw unverified prompts), zero tools; omitted verdicts fail closed to `unclear`. |
| Google Fonts (via `next/font/google`) | `Instrument Serif`, `Plus Jakarta Sans`, `IBM Plex Mono` | N/A | Build-time self-hosted font loading for editorial display titles, UI prose, and monospace verbatim evidence quotes | Bundled by Next.js with no client-side tracking cookies. |
| Browser Web Speech API (Optional) | `SpeechRecognition` / `webkitSpeechRecognition` | N/A | Strictly optional voice dictation inside the Client Quick-Reply Micro-Card modal and `/reply` shareable card | Feature-detected at runtime; never required and only activated when explicitly clicked by the user. |

---

## 2. Open-Source Frameworks & Libraries

All packages listed below are installed directly in `package.json`:

### Runtime Dependencies
- **Next.js** (`next@^16.5.3`) — App Router framework, Turbopack bundler, static `/reply` & OpenGraph image routes, and stateless API routes (`/api/analyze`, `/api/health`) (MIT)
- **React & React DOM** (`react@^19.3.1`, `react-dom@^19.3.1`) — Component UI runtime and `useSyncExternalStore` browser persistence / hash decoding (MIT)
- **Motion** (`motion@^15.1.0`) — React 19 physics-based spring transitions, `layoutId` shared tab pills, `AnimatePresence`, and `<MotionConfig reducedMotion="user">` accessibility support (MIT)
- **Zod** (`zod@^4.6.7`) — Strict runtime schema validation, canonical `<= 5` question cap, and inferred TypeScript data contracts (MIT)
- **Lucide React** (`lucide-react@^1.96.0`) — Accessible SVG iconography paired with semantic status text labels (ISC)
- **Google Gen AI SDK** (`@google/genai@^3.12.0`) — Official TypeScript SDK for structured Gemini JSON output (Apache-2.0)
- **clsx & tailwind-merge** (`clsx`, `tailwind-merge`) — Composable conditional Tailwind class merging (`src/lib/cn.ts`) powering the `src/components/ui/` design system (MIT)
- **uqr** (`uqr`) — Zero-dependency pure TypeScript QR matrix encoder powering client-side SVG QR codes for `/reply#q=` and `/brief#b=` fragment links with zero external network calls (MIT)

### Styling, Testing, Evaluation & Quality Tooling
- **Tailwind CSS** (`tailwindcss@^4.3.5`, `@tailwindcss/postcss@^4.3.5`) — Design tokens and utility-first Archival Optical Glass styling (MIT)
- **TypeScript** (`typescript@^5.9.3`) — Strict static type checking with `noUncheckedIndexedAccess` (Apache-2.0)
- **Vitest & Vite React Plugin** (`vitest@^5.1.2`, `@vitejs/plugin-react@^6.4.0`) — Unit testing, stress suites, regression suites, and 12-case labeled evaluation benchmark harness (MIT)
- **tsx** (`tsx@^4.23.18`) — TypeScript runner powering the 20-case core and 20-case Hard-Mode evaluation CLIs (`npm run eval:local`, `eval:live`, `eval:hard`) (MIT)
- **ESLint & Next.js Config** (`eslint@^9.39.5`, `eslint-config-next@^16.5.3`) — Core Web Vitals, TypeScript, and React 19 Hooks lint enforcement (MIT)

---

## 3. AI-Assisted Development Tools

| Assistant / Environment | Usage Scope | Human Oversight & Verification |
| --- | --- | --- |
| Antigravity AI Coding Assistant (Google DeepMind) | Assisted with Next.js scaffolding, deterministic Gate 1 & Gate 3 algorithms, post-processing invariant enforcement (`enforceInvariants.ts`), Gemini Pass A/B pipeline and multi-model failover wiring, Archival Optical Glass UI components (`LiquidGlassButton`, `SpotlightCard`, `SlidingGlassTabs`, `MotionPrimitives`), WCAG 2.1 AA accessibility hardening, 161-test Vitest suite, 10-case Live Adversarial Gauntlet, 40-case evaluation harnesses (`T01`–`T40`), CI/security hardening, and documentation. | Every generated file was verified via strict TypeScript checking (`npm run typecheck`), ESLint (`npm run lint`), Vitest unit + stress + invariant + regression + 12-case benchmark assertions (`npm test` — 161/161), the 10-case Live Adversarial Gauntlet (`test:gauntlet` — 10/10 `live_ai`), the 20-case core eval (`eval:local` & `eval:live` — 20/20), the 20-case Hard-Mode Live Gemini eval (`eval:hard` — 20/20 `live_ai`, `116/116` exact quotes), Next.js production builds (`npm run build`), and live Vercel end-to-end verification. All zero-fabrication, injection-quarantine, fail-closed auditing, rate limiting, and PII masking guarantees are enforced in deterministic TypeScript code rather than trusting LLM outputs. |

---

## 4. Build Window Log

| Phase | Milestone | Key Deliverables | Verification |
| --- | --- | --- | --- |
| Phase 1 | Project Scaffold & Design Tokens | Initialized Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4 tokens, `Plus Jakarta Sans` + `IBM Plex Mono`, strict Zod schemas (`src/types/brief.ts`), and 4 built-in presets (`src/data/samples.ts`). | `typecheck`, `test` (7/7), `lint`, `build` |
| Phase 2 | Deterministic Core (Gates 1 & 3) | Implemented local PII/secret masker (`piiMasker.ts`), INCOSE/IEEE 29148 smell linter (`smellLinter.ts`), prompt-injection detector & spotlighting (`injectionGuard.ts`), VERITYGATE citation verifier & brief sanitizer (`citationVerifier.ts`), weighted Decision Debt calculator (`decisionDebt.ts`), and offline deterministic fallback (`deterministicFallback.ts`). | `typecheck`, `test` (20/20), `lint`, `build` |
| Phase 3 | Stateless API & Gemini Pass A/B | Implemented `POST /api/analyze`, Gemini Pass A structured extraction (`passAExtract.ts`), Pass B adversarial entailment auditor (`passBVerify.ts`), multi-turn state diff engine (`stateDiff.ts`), and zero-log/fallback orchestration (`analyzePipeline.ts`). | `typecheck`, `test` (27/27), `lint`, `build` |
| Phase 4 | Primary Editorial UI & Bidirectional Sync | Built focused `IntakeView`, animated `AnalysisLoader`, sticky split-screen `WorkspaceView`, immutable `SourceMessagePane` with verbatim `<mark>` offset highlight sync, and `EvidenceLedgerTab` with inline `Edited by you` overrides. | `typecheck`, `test` (27/27), `lint`, `build` |
| Phase 5 | Tab 2 Decision Debt, Brief Exports & Tab 3 Builder | Built zero-fabrication Markdown/Plain Text/Developer EARS exporters (`exportBrief.ts`), `DraftBriefTab` (3-tier Decision Debt breakdown, click-to-edit TBC pills, Exclusions Shield, editable checklist), and `QuestionsTab` with WhatsApp/Email tone switcher. | `typecheck`, `test` (30/30), `lint`, `build` |
| Phase 6 | Multi-Turn Loop, Micro-Card & Local Privacy | Built `ClarificationLoop` (with 1-click Clinic reply simulator), passwordless `ClientMicroCardModal` (with optional Web Speech dictation), live `StateDiffBanner`, and `useBriefPersistence` (`briefready_session_v1` + Clear Local Data). | `typecheck`, `test` (32/32), `lint`, `build` |
| Phase 7 | Round 2 Final: Benchmark, Reliability, A11y & Docs | Added 12-case labeled evaluation benchmark (`benchmarkDataset.ts` + `benchmark.test.ts`), Next.js Error Boundary (`src/app/error.tsx`), oversized-input trim & offline fallback recovery, full WCAG 2.1 AA keyboard/ARIA audit, `README.md`, and `DISCLOSURES.md`. | `typecheck`, `lint`, `test` (33/33), `build` |
| Phase 8 | 20-Case Mass Eval Harness & Editorial-Swiss Redesign | Built `scripts/eval-cases.ts` & `scripts/eval-runner.ts` (`eval:local` / `eval:live`), expanded stress tests across 7 waves + upgraded Gate 1 smells, zero-leak PII hygiene, and contradiction detectors to reach `20/20 (100%)`; redesigned UI with `Instrument Serif`, warm archival alabaster palette, asymmetric Intake Desk, and reusable `BrandMark` / `ToastBanner` / `useToast` primitives. | `typecheck`, `lint`, `test` (114/114), `eval:local` (20/20), `build` |
| Phase 9 | Principal Audit Hardening, Shareable `/reply` & Production Vercel Deploy | Enforced true browser-side PII masking before `fetch`, canonical `.max(5)` Zod question cap, Pass B fail-closed verdicts + cross-item Contradiction Radar, `StateDiffBanner` debt drop + unanswered proof, floating `chars X–Y` offset pills, `briefEditSync` manual edit reconciliation, zero-DB `#q=` shareable `/reply` route, `/api/health`, `maxDuration = 60`, security headers, and vector favicon (`icon.svg`). | `typecheck`, `lint`, `test` (121/121), `eval:local` (20/20), `build`, live Vercel E2E |
| Phase 10 | P0 Multi-Turn Hardening & 20-Case Hard-Mode Live Gemini Eval (`T21`–`T40`) | Added non-destructive human edit conflict preservation (`Apply / Keep mine`), confirmed-to-confirmed value diffs, negation-aware date conflict guard, clause-scoped exclusions, shorthand reply mapping (`previousQuestions`), Stripe underscore key redaction (`sk_live_`/`rk_live_`/`whsec_`), holiday/Hinglish/style Gate 1 & Gate 3 locks, multi-model failover (`gemini-3.5-flash-lite` → `3.1-flash-lite` with 60s circuit breaker), and built `scripts/eval-hard-cases.ts` + `eval-hard-runner.ts`. | `typecheck`, `lint`, `test` (138/138), `eval:hard` (20/20 `live_ai`, `116/116` quotes), `build` |
| Phase 11 | Archival Optical Glass UI & Motion Overhaul | Built `src/components/ui/` design kit (`LiquidGlassButton` with isolated SVG `<feTurbulence>` + `<feDisplacementMap>` refraction lens & cursor specular sheen, `SpotlightCard`, `SlidingGlassTabs` with `layoutId`, `NumberTicker`, `MotionPrimitives`) and upgraded every BriefReady screen and modal via parallel agent swarm. | `typecheck`, `lint`, `test` (138/138), `build`, live Vercel deploy |
| Phase 12 | Production Security, CI, Social Metadata & Docs Lock | Added sliding-window per-IP rate limiting (`30 req/min`, HTTP `429`) and `128 KB` payload cap (HTTP `413`) on `POST /api/analyze`, `Content-Security-Policy` + `Strict-Transport-Security` headers, GitHub Actions CI (`.github/workflows/ci.yml`), generated `1200×630` OpenGraph social card (`opengraph-image.tsx`), branded `not-found.tsx`, `robots.ts`, Liquid Glass `error.tsx`, and synchronized `README.md` + `DISCLOSURES.md`. | `typecheck`, `lint`, `test` (141/141), `eval:local` (20/20), `build` |
| Phase 13 | Complete Freelancer Loop & Demo Ergonomics | Shipped Four-Gate wall-clock latency telemetry (`pipelineTelemetry`) + downloadable Audit Proof `.json` (`auditProof.ts`), `@media print` Swiss Contract PDF Dossier, browser-only Multi-Brief History Drawer (`briefready_history_v1`, 8 recent leads), and Intake optional Voice Dictation + `.txt`/`.md`/`.eml` drag-and-drop import. | `typecheck`, `lint`, `test` (145/145), `eval:local` (20/20), `build` |
| Phase 14 | Final Judge Readiness, Invariant Gate & 10/10 Live Adversarial Gauntlet | Added context-aware 1-click `Try sample reply`, upgraded 4-Gate Verification Inspector, in-app `AI & Privacy Disclosures` modal, unified post-processing invariant gate (`enforceInvariants.ts`: exclusion deduplication, stale deadline & exclusion purge, subsumed constraint dedupe, aesthetic smell auto-retire, Phase-1 conditional exclusion promotion, actionable deliverables checklist, INR budget currency lock), additive budget split reconciliation + `CR`/`CRM` word-boundary fix + expanded cancellation lexicon, portaled focus-trapped modals & streamlined minimal editorial UI, and passed the 10-case Live Gemini Adversarial Gauntlet (`10/10` `live_ai`). | `typecheck`, `lint`, `test` (161/161), `test:gauntlet` (10/10 `live_ai`), `eval:local` (20/20), `build`, live Vercel deploy |

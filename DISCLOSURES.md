# BriefReady Disclosures

This document provides transparent disclosures of external APIs, AI models, open-source frameworks/libraries, AI-assisted development tools, and build-window milestones for **BriefReady**.

---

## 1. External APIs & AI Models

| Provider | Model / Service | Environment Variable | Role in Four-Gate Pipeline | Privacy & Fallback Behavior |
| --- | --- | --- | --- | --- |
| Google AI (Gemini API) | `gemini-helium` (default extraction model) | `GEMINI_EXTRACT_MODEL` | **Gate 2 / Pass A:** Constrained structured requirement extraction via native JSON Schema (`responseMimeType: "application/json"`, zero tools, 20s timeout + 1 transient retry) | Configured via `GEMINI_API_KEY`; client text is spotlighted inside untrusted delimiters and optionally PII-masked locally. Automatically falls back to deterministic offline analysis when key is absent or API is unavailable. |
| Google AI (Gemini API) | `gemini-3.5-flash-lite` (default verification model) | `GEMINI_VERIFY_MODEL` | **Gate 4 / Pass B:** Adversarial semantic entailment auditing run strictly on Gate 3-verified `confirmed` items | Receives only verbatim quotes + claimed requirement titles/summaries (never raw unverified prompts), zero tools. |
| Google Fonts (via `next/font/google`) | `Plus Jakarta Sans`, `IBM Plex Mono` | N/A | Build-time self-hosted font loading for editorial UI prose and monospace verbatim evidence quotes | Bundled by Next.js with no client-side tracking cookies. |
| Browser Web Speech API (Optional) | `SpeechRecognition` / `webkitSpeechRecognition` | N/A | Strictly optional voice dictation inside the Client Quick-Reply Micro-Card Preview modal | Feature-detected at runtime; never required and only activated when explicitly clicked by the user. |

---

## 2. Open-Source Frameworks & Libraries

All packages listed below are installed directly in `package.json`:

### Runtime Dependencies
- **Next.js** (`next@^16.5.3`) — App Router framework, Turbopack bundler, and stateless API route handler (MIT)
- **React & React DOM** (`react@^19.3.1`, `react-dom@^19.3.1`) — Component UI runtime and `useSyncExternalStore` browser persistence (MIT)
- **Zod** (`zod@^4.6.7`) — Strict runtime schema validation and inferred TypeScript data contracts (MIT)
- **Lucide React** (`lucide-react@^1.96.0`) — Accessible SVG iconography paired with semantic status text labels (ISC)
- **Google Gen AI SDK** (`@google/genai@^3.12.0`) — Official TypeScript SDK for structured Gemini JSON output (Apache-2.0)

### Styling, Testing & Quality Tooling
- **Tailwind CSS** (`tailwindcss@^4.3.5`, `@tailwindcss/postcss@^4.3.5`) — Design tokens and utility-first editorial styling (MIT)
- **TypeScript** (`typescript@^5.9.3`) — Strict static type checking with `noUncheckedIndexedAccess` (Apache-2.0)
- **Vitest & Vite React Plugin** (`vitest@^5.1.2`, `@vitejs/plugin-react@^6.4.0`) — Unit testing and 12-case labeled evaluation benchmark harness (MIT)
- **ESLint & Next.js Config** (`eslint@^9.39.5`, `eslint-config-next@^16.5.3`) — Core Web Vitals, TypeScript, and React 19 Hooks lint enforcement (MIT)

---

## 3. AI-Assisted Development Tools

| Assistant / Environment | Usage Scope | Human Oversight & Verification |
| --- | --- | --- |
| Antigravity AI Coding Assistant (Google DeepMind) | Assisted with Next.js scaffolding, deterministic Gate 1 & Gate 3 algorithms, Gemini Pass A/B pipeline wiring, editorial React 19 UI components, WCAG 2.1 AA accessibility hardening, 12-case benchmark tests, and documentation drafting. | Every generated file was verified via strict TypeScript checking (`npm run typecheck`), ESLint (`npm run lint`), Vitest unit + 12-case benchmark assertions (`npm test`), and Next.js production builds (`npm run build`). All zero-fabrication, injection-containment, and PII masking guarantees are enforced in deterministic TypeScript code rather than trusting LLM outputs. |

---

## 4. Build Window Log

| Phase | Milestone | Key Deliverables | Verification |
| --- | --- | --- | --- |
| Phase 1 | Project Scaffold & Design Tokens | Initialized Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4 tokens, `Plus Jakarta Sans` + `IBM Plex Mono`, strict Zod schemas (`src/types/brief.ts`), and 4 built-in presets (`src/data/samples.ts`). | `typecheck`, `test` (7/7), `lint`, `build` |
| Phase 2 | Deterministic Core (Gates 1 & 3) | Implemented local PII/secret masker (`piiMasker.ts`), INCOSE/IEEE 29148 smell linter (`smellLinter.ts`), prompt-injection detector & spotlighting (`injectionGuard.ts`), VERITYGATE citation verifier & brief sanitizer (`citationVerifier.ts`), weighted Decision Debt calculator (`decisionDebt.ts`), and offline deterministic fallback (`deterministicFallback.ts`). | `typecheck`, `test` (20/20), `lint`, `build` |
| Phase 3 | Stateless API & Gemini Pass A/B | Implemented `POST /api/analyze`, Gemini Pass A structured extraction (`passAExtract.ts`), Pass B adversarial entailment auditor (`passBVerify.ts`), multi-turn state diff engine (`stateDiff.ts`), and zero-log/fallback orchestration (`analyzePipeline.ts`). | `typecheck`, `test` (27/27), `lint`, `build` |
| Phase 4 | Primary Editorial UI & Bidirectional Sync | Built focused `IntakeView`, animated `AnalysisLoader`, sticky split-screen `WorkspaceView`, immutable `SourceMessagePane` with verbatim `<mark>` offset highlight sync, and `EvidenceLedgerTab` with inline `Human-Edited` overrides. | `typecheck`, `test` (27/27), `lint`, `build` |
| Phase 5 | Tab 2 Decision Debt, Brief Exports & Tab 3 Builder | Built zero-fabrication Markdown/Plain Text/Developer EARS exporters (`exportBrief.ts`), upgraded `DraftBriefTab` (3-tier Decision Debt cards, click-to-edit TBC pills, Exclusions Shield, editable checklist), and built `QuestionsTab` with WhatsApp/Email tone switcher. | `typecheck`, `test` (30/30), `lint`, `build` |
| Phase 6 | Multi-Turn Loop, Micro-Card & Local Privacy | Built `ClarificationLoop` (with 1-click Clinic reply simulator), passwordless `ClientMicroCardModal` (with optional Web Speech dictation), live `StateDiffBanner`, and `useBriefPersistence` (`briefready_session_v1` + Clear Local Data). | `typecheck`, `test` (32/32), `lint`, `build` |
| Phase 7 | Round 3 Benchmark, Reliability, A11y & Docs | Added 12-case labeled evaluation benchmark (`benchmarkDataset.ts` + `benchmark.test.ts`), Next.js Error Boundary (`src/app/error.tsx`), oversized-input trim & offline fallback recovery, full WCAG 2.1 AA keyboard/ARIA audit, judge-ready `README.md`, and updated `DISCLOSURES.md`. | `typecheck`, `lint`, `test` (33/33), `build` |

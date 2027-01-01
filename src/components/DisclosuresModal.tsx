"use client";

import { useEffect, useRef } from "react";
import {
  Bot,
  Code2,
  Cpu,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EDITORIAL_SPRING, LiquidGlassButton } from "@/components/ui";

export interface DisclosureSection {
  readonly id: "apis" | "libraries" | "dev_tools" | "privacy";
  readonly heading: string;
  readonly summary: string;
  readonly bullets: readonly string[];
}

/**
 * Structured disclosure content kept strictly consistent with DISCLOSURES.md
 * (External APIs & AI Models, Open-Source Libraries, AI Dev Tools, Privacy).
 */
export const DISCLOSURE_SECTIONS: readonly DisclosureSection[] = [
  {
    id: "apis",
    heading: "AI & External APIs Used",
    summary:
      "BriefReady uses Google Gemini strictly for schema-constrained extraction and quote entailment verification — with zero tool calling and deterministic offline fallback.",
    bullets: [
      "Google Gemini API (@google/genai): gemini-3.5-flash-lite (default Pass A extraction & Pass B entailment verification) with automatic circuit-breaker failover to gemini-3.1-flash-lite, configurable via GEMINI_EXTRACT_MODEL and GEMINI_VERIFY_MODEL.",
      "Self-hosted Google Fonts via next/font/google: Instrument Serif, Plus Jakarta Sans, and IBM Plex Mono (bundled at build time with zero tracking cookies).",
      "Optional Browser Web Speech API (SpeechRecognition): strictly opt-in client-side voice dictation on Intake and Quick-Reply Cards.",
    ],
  },
  {
    id: "libraries",
    heading: "Frameworks & Open-Source Libraries",
    summary:
      "Built on modern, audited open-source TypeScript packages with strict compile-time and runtime schema validation.",
    bullets: [
      "Core Web Stack: Next.js 16 (App Router), React 19, TypeScript 5.9, Tailwind CSS v4.",
      "Validation & UI Craft: Zod (strict runtime schemas & <= 5 question cap), Motion (motion/react), Lucide Icons, clsx, tailwind-merge.",
      "Testing & Verification: Vitest, Vite React Plugin, tsx (40-case evaluation suites), and ESLint 9.",
    ],
  },
  {
    id: "dev_tools",
    heading: "AI Development Tools Disclosed",
    summary:
      "Transparent disclosure of AI-assisted engineering used during development, paired with human review and deterministic code verification.",
    bullets: [
      "Antigravity AI Coding Assistant (Google DeepMind) assisted with Next.js scaffolding, deterministic Gate 1 & Gate 3 algorithms, Gemini Pass A/B pipeline wiring, Archival Optical Glass UI components, evaluation suites, and documentation.",
      "All zero-fabrication, exact-offset citation, injection-containment, fail-closed entailment, rate-limiting, and PII masking guarantees are enforced in deterministic TypeScript code and verified via typecheck, lint, Vitest, and build checks.",
    ],
  },
  {
    id: "privacy",
    heading: "Privacy & Zero-DB Guarantee",
    summary:
      "Client project messages are never persisted to any server database or logged to server consoles.",
    bullets: [
      "Zero server database and zero raw client-message logging on POST /api/analyze (Cache-Control: no-store, per-IP rate limiting, 128 KB body guard).",
      "Optional browser-side PII & secret masking strips emails, Indian/international phone numbers, Stripe/API keys, and Bearer tokens locally BEFORE external API inference.",
      "Workspace sessions and recent leads auto-save strictly inside your browser's localStorage with 1-click Clear Local Data wipe.",
    ],
  },
] as const;

const SECTION_ICONS: Readonly<
  Record<DisclosureSection["id"], typeof Cpu>
> = {
  apis: Cpu,
  libraries: Code2,
  dev_tools: Bot,
  privacy: Lock,
};

export interface DisclosuresModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function DisclosuresModal({ isOpen, onClose }: DisclosuresModalProps) {
  const prefersReducedMotion = useReducedMotion();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen ? (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="disclosures-modal-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.18 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onClose();
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian/45 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{
              opacity: 0,
              scale: prefersReducedMotion ? 1 : 0.96,
              y: prefersReducedMotion ? 0 : 12,
            }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{
              opacity: 0,
              scale: prefersReducedMotion ? 1 : 0.97,
              y: prefersReducedMotion ? 0 : 8,
            }}
            transition={
              prefersReducedMotion ? { duration: 0.01 } : EDITORIAL_SPRING
            }
            className="relative flex max-h-[calc(100vh-2.5rem)] w-full max-w-[min(40rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border border-white/60 bg-[#FAF9F5]/96 shadow-[0_24px_64px_-20px_rgba(20,21,23,0.45),inset_0_1px_1px_rgba(255,255,255,0.95)] backdrop-blur-2xl"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent"
            />

            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-border-subtle/80 px-5 py-4 sm:px-6">
              <div className="min-w-0 space-y-1">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-confirmed-border bg-confirmed-bg/90 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-confirmed-text">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  Transparency &amp; Privacy
                </span>
                <h2
                  id="disclosures-modal-title"
                  className="font-serif text-2xl text-ink-primary"
                >
                  AI &amp; Privacy Disclosures
                </h2>
                <p className="text-xs leading-relaxed text-ink-secondary">
                  Summary of external AI models, open-source libraries, AI-assisted
                  development tools, and local-first privacy guarantees (synced
                  with <code className="font-mono text-[11px]">DISCLOSURES.md</code>).
                </p>
              </div>

              <LiquidGlassButton
                ref={closeButtonRef}
                variant="ghost"
                size="xs"
                onClick={onClose}
                aria-label="Close AI and Privacy Disclosures"
                iconLeft={<X className="h-3.5 w-3.5" />}
              />
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
              {DISCLOSURE_SECTIONS.map((section) => {
                const Icon = SECTION_ICONS[section.id];
                return (
                  <section
                    key={section.id}
                    aria-label={section.heading}
                    className="rounded-2xl border border-border-subtle/90 bg-white/85 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.92)]"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-confirmed-text">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <h3 className="text-xs font-semibold tracking-[-0.01em] text-ink-primary">
                        {section.heading}
                      </h3>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                      {section.summary}
                    </p>
                    <ul className="mt-2.5 space-y-1.5 text-[11.5px] leading-relaxed text-ink-secondary">
                      {section.bullets.map((bullet) => (
                        <li key={bullet} className="flex items-start gap-2">
                          <span
                            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-confirmed-text/70"
                            aria-hidden="true"
                          />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle/80 bg-canvas/70 px-5 py-3.5 sm:px-6">
              <span className="font-mono text-[10.5px] text-ink-muted">
                Zero DB · Local Browser Storage · Press Esc to close
              </span>
              <LiquidGlassButton
                variant="obsidian"
                size="sm"
                onClick={onClose}
              >
                Done
              </LiquidGlassButton>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

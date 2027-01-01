"use client";

import { useEffect, useState } from "react";
import { Check, Lock, ShieldCheck } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";
import {
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  NumberTicker,
  SpotlightCard,
} from "@/components/ui";

const LOADER_STEPS = [
  {
    id: "scan",
    num: "01",
    title: "Input & PII Guard",
    label: "Scanning for vague words, hidden risks & private info…",
  },
  {
    id: "extract",
    num: "02",
    title: "Fact Extraction",
    label: "Separating confirmed facts from missing answers…",
  },
  {
    id: "verify",
    num: "03",
    title: "Verbatim Quote Lock",
    label: "Verifying every quote verbatim against the original text…",
  },
  {
    id: "questions",
    num: "04",
    title: "Brief & Follow-Ups",
    label: "Drafting short follow-up questions & your scope brief…",
  },
] as const;

interface AnalysisLoaderProps {
  subtitle?: string;
}

export function AnalysisLoader({
  subtitle = "Checking every detail strictly against what your client wrote.",
}: AnalysisLoaderProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    const interval = setInterval(() => {
      setActiveIndex((prev) =>
        prev < LOADER_STEPS.length - 1 ? prev + 1 : prev,
      );
    }, 1350);

    return () => clearInterval(interval);
  }, []);

  const progressPct = Math.min(
    92,
    Math.round(((activeIndex + 1) / LOADER_STEPS.length) * 92),
  );
  const activeStep = LOADER_STEPS[activeIndex] ?? LOADER_STEPS[0];

  return (
    <SpotlightCard
      as="section"
      elevated
      borderBeam
      accent="emerald"
      className="overflow-hidden"
      role="status"
      aria-live="polite"
      aria-label="Reviewing client message"
    >
      {/* Top Animated Optical Scan Rail */}
      <div className="relative h-1.5 w-full overflow-hidden bg-obsidian/[0.06]">
        <motion.div
          className="relative h-full overflow-hidden rounded-r-full bg-gradient-to-r from-emerald-700 via-emerald-500 to-teal-400 shadow-[0_0_12px_rgba(16,185,129,0.5)]"
          initial={{ width: "12%" }}
          animate={{ width: `${progressPct}%` }}
          transition={
            prefersReducedMotion
              ? { duration: 0.01 }
              : { type: "spring", stiffness: 170, damping: 26, mass: 0.9 }
          }
        >
          {!prefersReducedMotion && (
            <motion.span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-24 bg-gradient-to-r from-transparent via-white/80 to-transparent"
              initial={{ x: "-120%" }}
              animate={{ x: "420%" }}
              transition={{
                duration: 1.75,
                repeat: Infinity,
                ease: "easeInOut",
              }}
            />
          )}
        </motion.div>
      </div>

      {/* Scanner Header */}
      <div className="border-b border-border-subtle/75 bg-gradient-to-b from-confirmed-bg/45 via-white/40 to-transparent px-6 pt-6 pb-5 sm:px-7 sm:pt-7">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <span className="relative isolate flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-confirmed-border/90 bg-gradient-to-b from-white via-confirmed-bg/90 to-emerald-100/60 text-confirmed-text shadow-[0_2px_8px_rgba(4,120,87,0.12),inset_0_1px_0_rgba(255,255,255,0.95)]">
              {!prefersReducedMotion && (
                <motion.span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[inherit] border border-emerald-500/45"
                  animate={{ scale: [1, 1.24, 1], opacity: [0.55, 0, 0.55] }}
                  transition={{
                    duration: 2.2,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                />
              )}
              <ShieldCheck className="relative z-10 h-5 w-5" aria-hidden="true" />
            </span>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-confirmed-text">
                  Four-Gate Optical Firewall
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-obsidian/10 bg-white/80 px-2 py-0.5 font-mono text-[10px] font-medium text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                  Gate <NumberTicker value={activeIndex + 1} /> / {LOADER_STEPS.length}
                </span>
              </div>

              <h2 className="mt-1.5 font-serif text-[1.65rem] leading-[1.1] tracking-[-0.015em] text-ink-primary sm:text-[1.8rem]">
                Reviewing client message
              </h2>

              <div className="mt-1.5 min-h-[1.25rem]">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p
                    key={activeStep.id}
                    initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -4 }}
                    transition={{
                      duration: prefersReducedMotion ? 0.01 : 0.22,
                      ease: EDITORIAL_EASE,
                    }}
                    className="text-xs font-medium text-ink-secondary"
                  >
                    {activeStep.label}
                  </motion.p>
                </AnimatePresence>
              </div>
              <p className="mt-0.5 text-[11px] text-ink-muted">{subtitle}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Four Sequential Firewall Gates */}
      <div className="p-5 sm:p-7">
        <ol className="space-y-2.5">
          {LOADER_STEPS.map((step, index) => {
            const isComplete = index < activeIndex;
            const isActive = index === activeIndex;

            return (
              <motion.li
                key={step.id}
                initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 8 }}
                animate={{
                  opacity: isActive || isComplete ? 1 : 0.52,
                  y: 0,
                }}
                transition={{
                  duration: prefersReducedMotion ? 0.01 : 0.3,
                  delay: prefersReducedMotion ? 0 : index * 0.05,
                  ease: EDITORIAL_EASE,
                }}
                className={cn(
                  "relative flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-[background-color,border-color,box-shadow] duration-300",
                  isActive
                    ? "border-confirmed-border/95 bg-gradient-to-r from-confirmed-bg/85 via-white/90 to-unclear-bg/35 shadow-[0_8px_22px_-16px_rgba(4,120,87,0.45),inset_0_1px_0_rgba(255,255,255,0.95)]"
                    : isComplete
                      ? "border-border-subtle/85 bg-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                      : "border-border-subtle/55 bg-canvas/45",
                )}
              >
                <div className="flex min-w-0 items-center gap-3">
                  {/* Gate Number */}
                  <span
                    className={cn(
                      "w-5 shrink-0 font-mono text-[11px] font-semibold tabular-nums",
                      isActive
                        ? "text-confirmed-text"
                        : isComplete
                          ? "text-ink-secondary"
                          : "text-ink-muted",
                    )}
                  >
                    {step.num}
                  </span>

                  {/* Optical Gate Indicator */}
                  <span className="relative flex h-6 w-6 shrink-0 items-center justify-center">
                    {isComplete ? (
                      <motion.span
                        key={`${step.id}-done`}
                        initial={{ scale: 0.45, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={EDITORIAL_SPRING}
                        className="flex h-6 w-6 items-center justify-center rounded-full border border-confirmed-border bg-confirmed-bg text-confirmed-text shadow-[0_2px_8px_-2px_rgba(4,120,87,0.3),inset_0_1px_0_rgba(255,255,255,0.9)]"
                      >
                        <Check
                          className="h-3.5 w-3.5"
                          strokeWidth={2.6}
                          aria-hidden="true"
                        />
                      </motion.span>
                    ) : isActive ? (
                      <span className="relative flex h-6 w-6 items-center justify-center">
                        {!prefersReducedMotion && (
                          <motion.span
                            aria-hidden="true"
                            className="absolute inset-0 rounded-full border border-emerald-500/60 bg-amber-300/15"
                            animate={{ scale: [0.85, 1.45], opacity: [0.75, 0] }}
                            transition={{
                              duration: 1.35,
                              repeat: Infinity,
                              ease: "easeOut",
                            }}
                          />
                        )}
                        <span
                          className="relative h-2.5 w-2.5 rounded-full bg-gradient-to-tr from-emerald-600 to-amber-400 shadow-[0_0_10px_rgba(16,185,129,0.75)]"
                          aria-hidden="true"
                        />
                      </span>
                    ) : (
                      <span
                        className="block h-3.5 w-3.5 rounded-full border border-border-strong/75 bg-white/60"
                        aria-hidden="true"
                      />
                    )}
                  </span>

                  {/* Gate Title & Detail */}
                  <div className="min-w-0">
                    <p
                      className={cn(
                        "truncate text-xs font-semibold tracking-[-0.005em]",
                        isActive
                          ? "text-ink-primary"
                          : isComplete
                            ? "text-ink-secondary"
                            : "text-ink-muted",
                      )}
                    >
                      {step.title}
                    </p>
                    <p
                      className={cn(
                        "truncate text-[11px]",
                        isActive ? "text-ink-secondary" : "text-ink-muted",
                      )}
                    >
                      {step.label}
                    </p>
                  </div>
                </div>

                {/* Right Status Readout */}
                <span
                  className={cn(
                    "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium",
                    isComplete
                      ? "border-confirmed-border/80 bg-confirmed-bg/85 text-confirmed-text"
                      : isActive
                        ? "border-unclear-border/90 bg-unclear-bg/90 text-unclear-text"
                        : "border-border-subtle/80 bg-white/60 text-ink-muted",
                  )}
                >
                  {isComplete ? "Passed" : isActive ? "Scanning" : "Queued"}
                </span>
              </motion.li>
            );
          })}
        </ol>
      </div>

      {/* Scanner Provenance Micro-Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-border-subtle/75 bg-canvas/65 px-6 py-2.5 font-mono text-[10.5px] text-ink-muted sm:px-7">
        <span className="inline-flex items-center gap-1.5">
          <Lock className="h-3 w-3 text-confirmed-text" aria-hidden="true" />
          Strict verbatim grounding · Uncited claims blocked
        </span>
        <NumberTicker
          value={progressPct}
          suffix="%"
          className="font-semibold text-ink-secondary"
        />
      </div>
    </SpotlightCard>
  );
}

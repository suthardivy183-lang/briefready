"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";

const LOADER_STEPS = [
  {
    id: "scan",
    num: "01",
    label: "Scanning for vague words, hidden risks & private info…",
  },
  {
    id: "extract",
    num: "02",
    label: "Separating confirmed facts from missing answers…",
  },
  {
    id: "verify",
    num: "03",
    label: "Verifying every quote verbatim against the original text…",
  },
  {
    id: "questions",
    num: "04",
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

  useEffect(() => {
    const interval = setInterval(() => {
      setActiveIndex((prev) =>
        prev < LOADER_STEPS.length - 1 ? prev + 1 : prev,
      );
    }, 750);

    return () => clearInterval(interval);
  }, []);

  const progressPct = Math.round(((activeIndex + 1) / LOADER_STEPS.length) * 100);

  return (
    <div
      className="editorial-sheet animate-editorial-in overflow-hidden"
      role="status"
      aria-live="polite"
      aria-label="Reviewing client message"
    >
      {/* Top Progress Hairline */}
      <div className="h-1 w-full bg-surface-subtle">
        <div
          className="h-full bg-confirmed-text transition-all duration-500 ease-out"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="p-6 sm:p-8">
        <div className="flex items-start gap-3.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-confirmed-border bg-confirmed-bg text-confirmed-text">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-serif text-2xl leading-tight text-ink-primary">
              Reviewing client message
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
          </div>
        </div>

        <ol className="mt-6 divide-y divide-border-subtle border-y border-border-subtle">
          {LOADER_STEPS.map((step, index) => {
            const isComplete = index < activeIndex;
            const isActive = index === activeIndex;

            return (
              <li
                key={step.id}
                className={`flex items-center gap-3.5 py-3.5 transition-opacity duration-300 ${
                  isActive || isComplete ? "opacity-100" : "opacity-45"
                }`}
              >
                <span className="font-mono text-[11px] font-medium text-ink-muted">
                  {step.num}
                </span>

                <span className="shrink-0">
                  {isComplete ? (
                    <CheckCircle2
                      className="h-4 w-4 text-confirmed-text"
                      aria-hidden="true"
                    />
                  ) : isActive ? (
                    <Loader2
                      className="h-4 w-4 animate-spin text-confirmed-text"
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className="block h-3.5 w-3.5 rounded-full border border-border-strong"
                      aria-hidden="true"
                    />
                  )}
                </span>

                <span
                  className={`text-xs font-medium ${
                    isActive
                      ? "text-ink-primary"
                      : isComplete
                        ? "text-ink-secondary"
                        : "text-ink-muted"
                  }`}
                >
                  {step.label}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

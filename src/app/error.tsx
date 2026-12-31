"use client";

import { RotateCcw, ShieldAlert, Trash2 } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { LiquidGlassButton, SpotlightCard } from "@/components/ui";
import { BRIEFREADY_STORAGE_KEY } from "@/hooks/useBriefPersistence";

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: ErrorBoundaryProps) {
  const handleClearAndRestart = () => {
    try {
      window.localStorage.removeItem(BRIEFREADY_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
    reset();
  };

  return (
    <div className="intake-backdrop relative flex min-h-screen flex-col">
      <div className="editorial-grain fixed inset-0 z-0" aria-hidden="true" />

      <header className="liquid-glass-topbar">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <BrandMark showSubtitle />
        </div>
      </header>

      <main
        role="alert"
        className="relative z-10 flex flex-1 items-center justify-center px-5 py-12"
      >
        <SpotlightCard
          elevated
          borderBeam
          accent="crimson"
          className="w-full max-w-lg space-y-5 p-6 sm:p-8"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-conflict-border bg-conflict-bg text-conflict-text">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="font-serif text-2xl text-ink-primary">
                Something interrupted BriefReady
              </h1>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                An unexpected interface error occurred. Your client text was
                never stored in any database — you can safely retry or clear
                local browser state to start fresh.
              </p>
            </div>
          </div>

          {error.digest && (
            <p className="rounded-xl border border-border-subtle bg-canvas/90 px-3 py-2 font-mono text-[11px] text-ink-muted">
              Reference ID: {error.digest}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <LiquidGlassButton
              variant="obsidian"
              size="sm"
              onClick={reset}
              iconLeft={<RotateCcw className="h-3.5 w-3.5" />}
            >
              Try Again
            </LiquidGlassButton>

            <LiquidGlassButton
              variant="crimson"
              size="sm"
              onClick={handleClearAndRestart}
              iconLeft={<Trash2 className="h-3.5 w-3.5" />}
            >
              Clear Local Data &amp; Restart
            </LiquidGlassButton>
          </div>
        </SpotlightCard>
      </main>
    </div>
  );
}

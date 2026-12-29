"use client";

import { RotateCcw, ShieldAlert, Trash2 } from "lucide-react";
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
    <div className="intake-backdrop flex min-h-screen items-center justify-center px-5 py-12">
      <main
        role="alert"
        className="editorial-card w-full max-w-lg p-6 sm:p-8 space-y-5"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-conflict-border bg-conflict-bg text-conflict-text">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-base font-semibold text-ink-primary">
              Something interrupted BriefReady
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              An unexpected interface error occurred. Your client text was never
              sent to any database—you can safely retry or clear local browser
              state to start fresh.
            </p>
          </div>
        </div>

        {error.digest && (
          <p className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 font-mono text-[11px] text-ink-muted">
            Reference ID: {error.digest}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={reset}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Try Again
          </button>

          <button
            type="button"
            onClick={handleClearAndRestart}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-conflict-border bg-conflict-bg px-4 py-2 text-xs font-semibold text-conflict-text transition-colors hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear Local Data &amp; Restart
          </button>
        </div>
      </main>
    </div>
  );
}

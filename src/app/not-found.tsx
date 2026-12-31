import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { SpotlightCard } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="intake-backdrop relative flex min-h-screen flex-col">
      <div className="editorial-grain fixed inset-0 z-0" aria-hidden="true" />

      <header className="liquid-glass-topbar">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="rounded-lg">
            <BrandMark showSubtitle />
          </Link>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <SpotlightCard
          elevated
          borderBeam
          accent="neutral"
          className="w-full max-w-lg p-7 sm:p-9"
        >
          <div className="space-y-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-subtle text-ink-primary">
                <Compass className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                  404 · Route Not Found
                </p>
                <h1 className="font-serif text-2xl text-ink-primary sm:text-3xl">
                  This page does not exist in BriefReady.
                </h1>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-ink-secondary">
              The link may be incomplete or expired. Return to the Assumption
              Firewall workspace to paste a client message or review your local
              session.
            </p>

            <div className="pt-1">
              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-xl border border-white/16 bg-gradient-to-b from-[#262A31] via-[#15171B] to-[#0D0F12] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_8px_22px_-10px_rgba(20,21,23,0.6),inset_0_1px_0.5px_rgba(255,255,255,0.28)] transition-transform duration-200 hover:-translate-y-0.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Return to BriefReady
              </Link>
            </div>
          </div>
        </SpotlightCard>
      </main>
    </div>
  );
}

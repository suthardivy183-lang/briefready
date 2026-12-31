"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  History,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  MAX_BRIEF_HISTORY_ENTRIES,
  type SavedBriefEntry,
} from "@/hooks/useBriefHistory";
import { cn } from "@/lib/cn";
import type { ReadinessStatus } from "@/types/brief";
import {
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  SpotlightCard,
  type SpotlightCardAccent,
} from "@/components/ui";

export interface BriefHistoryDrawerProps {
  isOpen: boolean;
  entries: readonly SavedBriefEntry[];
  activeBriefId: string | null;
  onClose: () => void;
  onSelectEntry: (entry: SavedBriefEntry) => void;
  onDeleteEntry: (id: string) => void;
  onNewBrief: () => void;
  onClearAll: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ReadinessVisualMeta {
  label: string;
  accent: SpotlightCardAccent;
  lampClass: string;
  badgeClass: string;
  icon: typeof CheckCircle2;
}

const READINESS_META: Readonly<Record<ReadinessStatus, ReadinessVisualMeta>> = {
  READY_TO_BUILD: {
    label: "Ready to build",
    accent: "emerald",
    lampClass:
      "bg-emerald-500 text-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]",
    badgeClass:
      "border-confirmed-border/90 bg-confirmed-bg/90 text-confirmed-text",
    icon: CheckCircle2,
  },
  READY_FOR_INDICATIVE_ESTIMATE: {
    label: "Ballpark ready",
    accent: "amber",
    lampClass:
      "bg-amber-500 text-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.6)]",
    badgeClass: "border-unclear-border/90 bg-unclear-bg/90 text-unclear-text",
    icon: AlertTriangle,
  },
  BLOCKED_FOR_ESTIMATION: {
    label: "Blocked",
    accent: "crimson",
    lampClass: "bg-red-500 text-red-500 shadow-[0_0_8px_rgba(220,38,38,0.6)]",
    badgeClass:
      "border-conflict-border/90 bg-conflict-bg/90 text-conflict-text",
    icon: ShieldAlert,
  },
};

function subscribeClock(callback: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const timerId = window.setInterval(callback, 30_000);
  return () => window.clearInterval(timerId);
}

function getClockSnapshot(): number {
  return Math.floor(Date.now() / 30_000) * 30_000;
}

function getServerClockSnapshot(): number {
  return 0;
}

function formatShortTimestamp(isoString: string, nowBucketMs: number): string {
  const parsedMs = Date.parse(isoString);
  if (Number.isNaN(parsedMs)) {
    return "Saved locally";
  }

  if (nowBucketMs > 0) {
    const diffMs = Math.max(0, nowBucketMs - parsedMs);
    const diffMins = Math.floor(diffMs / 60_000);

    if (diffMins < 1) {
      return "Just now";
    }
    if (diffMins < 60) {
      return `${diffMins}m ago`;
    }
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) {
      return `${diffHours}h ago`;
    }
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) {
      return `${diffDays}d ago`;
    }
  }

  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
    }).format(new Date(parsedMs));
  } catch {
    return isoString.slice(0, 10);
  }
}

export function BriefHistoryDrawer({
  isOpen,
  entries,
  activeBriefId,
  onClose,
  onSelectEntry,
  onDeleteEntry,
  onNewBrief,
  onClearAll,
}: BriefHistoryDrawerProps) {
  const prefersReducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const nowBucketMs = useSyncExternalStore(
    subscribeClock,
    getClockSnapshot,
    getServerClockSnapshot,
  );

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const previousActive = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const rafId = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === "Tab" && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) {
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) {
          return;
        }

        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || active === first || !panelRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !panelRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousActive?.focus();
    };
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen ? (
        <motion.div
          key="brief-history-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="brief-history-drawer-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{
            duration: prefersReducedMotion ? 0.01 : 0.2,
            ease: EDITORIAL_EASE,
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onClose();
            }
          }}
          className="fixed inset-0 z-50 flex justify-end bg-obsidian/40 backdrop-blur-md"
        >
          <motion.aside
            ref={panelRef}
            tabIndex={-1}
            initial={
              prefersReducedMotion ? { opacity: 0 } : { x: "100%", opacity: 0.96 }
            }
            animate={prefersReducedMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
            exit={
              prefersReducedMotion ? { opacity: 0 } : { x: "100%", opacity: 0.96 }
            }
            transition={
              prefersReducedMotion ? { duration: 0.01 } : EDITORIAL_SPRING
            }
            className="relative flex h-full w-full max-w-md flex-col overflow-hidden border-l border-white/65 bg-[#FAF9F5]/96 shadow-[-18px_0_52px_-16px_rgba(20,21,23,0.34),inset_1px_0_0_rgba(255,255,255,0.94)] backdrop-blur-2xl focus:outline-none"
          >
            {/* Archival micro-grain + specular left edge */}
            <div
              aria-hidden="true"
              className="editorial-grain pointer-events-none absolute inset-0 z-0"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-8 left-0 z-20 w-px bg-gradient-to-b from-transparent via-white to-transparent"
            />

            {/* Drawer Header */}
            <header className="relative z-10 border-b border-border-subtle/85 bg-gradient-to-b from-white/88 to-[#FAF9F5]/75 px-5 py-4 backdrop-blur-md">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-confirmed-border/90 bg-confirmed-bg/90 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-confirmed-text shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      Browser-only · Zero DB
                    </span>
                    <span className="font-mono text-[10.5px] text-ink-muted">
                      {entries.length} / {MAX_BRIEF_HISTORY_ENTRIES}
                    </span>
                  </div>

                  <h2
                    id="brief-history-drawer-title"
                    className="flex items-center gap-2 font-serif text-[1.65rem] leading-tight tracking-[-0.015em] text-ink-primary"
                  >
                    <History
                      className="h-4.5 w-4.5 text-ink-secondary"
                      aria-hidden="true"
                    />
                    <span>Recent Local Briefs</span>
                  </h2>
                </div>

                <LiquidGlassButton
                  ref={closeButtonRef}
                  variant="ghost"
                  size="xs"
                  onClick={onClose}
                  aria-label="Close recent local briefs drawer"
                  iconLeft={<X className="h-4 w-4" />}
                  className="shrink-0"
                />
              </div>
            </header>

            {/* Saved Brief List */}
            <div className="relative z-10 flex-1 overflow-y-auto px-5 py-4">
              {entries.length === 0 ? (
                <div className="liquid-glass-surface flex flex-col items-center justify-center rounded-2xl px-6 py-10 text-center">
                  <span
                    aria-hidden="true"
                    className="flex h-11 w-11 items-center justify-center rounded-2xl border border-border-subtle bg-white/90 text-ink-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]"
                  >
                    <FileText className="h-5 w-5" />
                  </span>
                  <p className="mt-3 text-sm font-semibold text-ink-primary">
                    No saved briefs yet
                  </p>
                  <p className="mt-1 max-w-xs text-xs leading-relaxed text-ink-muted">
                    Every analyzed client thread is automatically saved in this
                    browser (up to {MAX_BRIEF_HISTORY_ENTRIES} recent briefs) so
                    you can switch clients without an account.
                  </p>
                </div>
              ) : (
                <ul className="space-y-3" aria-label="Saved local briefs">
                  {entries.map((entry) => {
                    const isActive = entry.id === activeBriefId;
                    const readiness = READINESS_META[entry.readinessStatus];
                    const ReadinessIcon = readiness.icon;
                    const turnLabel =
                      entry.turnCount === 1
                        ? "1 turn"
                        : `${entry.turnCount} turns`;
                    const timestampLabel = formatShortTimestamp(
                      entry.savedAt,
                      nowBucketMs,
                    );

                    return (
                      <li key={entry.id}>
                        <SpotlightCard
                          as="article"
                          interactive
                          accent={readiness.accent}
                          role="button"
                          tabIndex={0}
                          aria-label={`Open brief ${entry.title}`}
                          aria-current={isActive ? "true" : undefined}
                          onClick={() => onSelectEntry(entry)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onSelectEntry(entry);
                            }
                          }}
                          className={cn(
                            "p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-obsidian",
                            isActive &&
                              "border-obsidian/35 bg-white/96 ring-2 ring-obsidian/15",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium",
                                    readiness.badgeClass,
                                  )}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      "status-lamp",
                                      readiness.lampClass,
                                    )}
                                  />
                                  <ReadinessIcon
                                    className="h-3 w-3 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>{readiness.label}</span>
                                </span>

                                {isActive && (
                                  <span className="inline-flex items-center rounded-full border border-obsidian/20 bg-obsidian px-2 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.08em] text-white">
                                    Active
                                  </span>
                                )}
                              </div>

                              <h3 className="mt-2 truncate text-sm font-semibold tracking-[-0.01em] text-ink-primary">
                                {entry.title}
                              </h3>

                              {entry.snippet && (
                                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-secondary">
                                  {entry.snippet}
                                </p>
                              )}
                            </div>

                            <LiquidGlassButton
                              variant="ghost"
                              size="xs"
                              aria-label={`Delete brief ${entry.title}`}
                              title="Remove from local history"
                              onClick={(event) => {
                                event.stopPropagation();
                                onDeleteEntry(entry.id);
                              }}
                              onKeyDown={(event) => {
                                event.stopPropagation();
                              }}
                              iconLeft={<Trash2 className="h-3.5 w-3.5" />}
                              className="shrink-0 px-1.5 text-ink-muted hover:border-conflict-border hover:text-conflict-text"
                            />
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle/75 pt-2.5 font-mono text-[11px] text-ink-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <Clock
                                className="h-3 w-3 shrink-0 text-ink-muted/80"
                                aria-hidden="true"
                              />
                              <span>
                                {turnLabel} · {entry.debtPoints} debt pts ·{" "}
                                {timestampLabel}
                              </span>
                            </span>
                            <span className="text-[10.5px] text-confirmed-text">
                              {entry.confirmedCount} confirmed
                            </span>
                          </div>
                        </SpotlightCard>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Drawer Footer */}
            <footer className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 border-t border-border-subtle/85 bg-gradient-to-t from-canvas/95 to-white/80 px-5 py-3.5 backdrop-blur-md">
              <LiquidGlassButton
                variant="obsidian"
                size="sm"
                onClick={onNewBrief}
                iconLeft={<Plus className="h-3.5 w-3.5" />}
              >
                New Brief
              </LiquidGlassButton>

              <LiquidGlassButton
                variant="crimson"
                size="xs"
                onClick={onClearAll}
                iconLeft={<Trash2 className="h-3.5 w-3.5" />}
              >
                Clear All Local Data
              </LiquidGlassButton>
            </footer>
          </motion.aside>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

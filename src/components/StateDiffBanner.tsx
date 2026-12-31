"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  TrendingDown,
  X,
} from "lucide-react";
import type {
  DecisionDebt,
  EvidenceItem,
  StateTransition,
} from "@/types/brief";
import { StatusBadge } from "@/components/StatusBadge";

interface StateDiffBannerProps {
  turnCount: number;
  stateTransitions: readonly StateTransition[];
  previousItems: readonly EvidenceItem[];
  currentItems: readonly EvidenceItem[];
  previousDecisionDebt: DecisionDebt | null;
  currentDecisionDebt: DecisionDebt;
  onDismiss?: () => void;
  onSelectItem?: (itemId: string) => void;
}

function truncateQuote(quote: string, maxLen = 28): string {
  const trimmed = quote.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 1)}…`;
}

export function StateDiffBanner({
  turnCount,
  stateTransitions,
  previousItems,
  currentItems,
  previousDecisionDebt,
  currentDecisionDebt,
  onDismiss,
  onSelectItem,
}: StateDiffBannerProps) {
  const [showAllDetails, setShowAllDetails] = useState(false);

  const newExclusions = useMemo(() => {
    const transitionedIds = new Set(stateTransitions.map((t) => t.itemId));
    return currentItems.filter(
      (item) =>
        item.status === "excluded" &&
        item.turnNumber === turnCount &&
        !transitionedIds.has(item.id),
    );
  }, [currentItems, stateTransitions, turnCount]);

  // Identify ambiguities/missing decisions that STILL remained unresolved (proving zero fabrication!)
  const stillUnanswered = useMemo(() => {
    const prevOpenCategories = new Set(
      previousItems
        .filter(
          (item) =>
            item.status === "unclear" ||
            item.status === "missing" ||
            item.status === "conflict",
        )
        .map((item) => item.category),
    );

    const openNow = currentItems.filter(
      (item) =>
        item.status === "unclear" ||
        item.status === "missing" ||
        item.status === "conflict",
    );

    // Prioritize items that were already open before this reply so the zero-fabrication proof is crystal clear
    const sorted = [...openNow].sort((a, b) => {
      const aPersisted = prevOpenCategories.has(a.category) ? 0 : 1;
      const bPersisted = prevOpenCategories.has(b.category) ? 0 : 1;
      if (aPersisted !== bPersisted) return aPersisted - bPersisted;
      // Show unclear ambiguities (e.g. "modern") prominently alongside Tier 1 missing items
      if (a.status === "unclear" && b.status !== "unclear") return -1;
      if (b.status === "unclear" && a.status !== "unclear") return 1;
      return (a.debtTier ?? 3) - (b.debtTier ?? 3);
    });

    return sorted.slice(0, 4);
  }, [previousItems, currentItems]);

  if (turnCount < 2) {
    return null;
  }

  const resolvedCount = stateTransitions.length + newExclusions.length;
  const remainingOpen =
    currentDecisionDebt.estimationBlockers +
    currentDecisionDebt.implementationBlockers +
    currentDecisionDebt.designDeferrables;

  const debtDropped =
    previousDecisionDebt !== null &&
    currentDecisionDebt.totalDebtPoints < previousDecisionDebt.totalDebtPoints;

  const visibleTransitions = showAllDetails
    ? stateTransitions
    : stateTransitions.slice(0, 3);
  const hiddenTransitionCount = Math.max(
    0,
    stateTransitions.length - visibleTransitions.length,
  );

  return (
    <section
      aria-label="Reply state diff summary"
      className="editorial-sheet quote-focus-pulse overflow-hidden border-confirmed-border/90"
    >
      {/* Header Strip with Real Decision Debt Delta */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-confirmed-border/60 bg-confirmed-bg/55 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <CheckCircle2
            className="h-4 w-4 shrink-0 text-confirmed-text"
            aria-hidden="true"
          />
          <span className="font-semibold text-ink-primary">
            Updated from Reply #{turnCount - 1}
          </span>
          <span className="text-ink-secondary">
            · {resolvedCount} resolved ·{" "}
            {remainingOpen === 0 ? "all clear" : `${remainingOpen} left`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {previousDecisionDebt !== null && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                debtDropped
                  ? "border-confirmed-border bg-surface text-confirmed-text"
                  : "border-border-subtle bg-surface text-ink-secondary"
              }`}
            >
              {debtDropped && (
                <TrendingDown className="h-3 w-3" aria-hidden="true" />
              )}
              <span>
                Debt {previousDecisionDebt.totalDebtPoints} →{" "}
                {currentDecisionDebt.totalDebtPoints} pts
              </span>
            </span>
          )}

          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss update summary"
              className="cursor-pointer rounded-lg p-1 text-ink-muted hover:bg-surface/80 hover:text-ink-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Live Before → After Transitions */}
      {resolvedCount > 0 && (
        <div className="space-y-1.5 px-4 py-3">
          {visibleTransitions.map((entry, idx) => {
            const isValueUpdate = entry.changeType === "value_updated";
            return (
              <button
                key={`${entry.itemId}-${idx}`}
                type="button"
                onClick={() => onSelectItem?.(entry.itemId)}
                className="flex w-full cursor-pointer flex-wrap items-center gap-2 rounded-xl border border-border-subtle bg-canvas/60 px-3 py-1.5 text-left text-xs transition-colors hover:border-confirmed-border hover:bg-surface"
              >
                <span className="font-semibold text-ink-primary">
                  {entry.title}:
                </span>
                {isValueUpdate ? (
                  <>
                    <span className="rounded-full border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] text-ink-secondary line-through">
                      &ldquo;{truncateQuote(entry.fromValue ?? "", 26)}&rdquo;
                    </span>
                    <ArrowRight
                      className="h-3 w-3 shrink-0 text-ink-muted"
                      aria-hidden="true"
                    />
                    <StatusBadge
                      status="confirmed"
                      labelOverride={`Updated "${truncateQuote(entry.toValue ?? entry.evidenceQuote, 28)}"`}
                      className="!py-0 !text-[10px]"
                    />
                  </>
                ) : (
                  <>
                    <StatusBadge
                      status={entry.fromStatus}
                      className="!py-0 !text-[10px]"
                    />
                    <ArrowRight
                      className="h-3 w-3 shrink-0 text-ink-muted"
                      aria-hidden="true"
                    />
                    <StatusBadge
                      status={entry.toStatus}
                      labelOverride={
                        entry.evidenceQuote
                          ? `"${truncateQuote(entry.evidenceQuote, 30)}"`
                          : undefined
                      }
                      className="!py-0 !text-[10px]"
                    />
                  </>
                )}
              </button>
            );
          })}

          {newExclusions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectItem?.(item.id)}
              className="flex w-full cursor-pointer flex-wrap items-center gap-2 rounded-xl border border-excluded-border/80 bg-excluded-bg/30 px-3 py-1.5 text-left text-xs transition-colors hover:border-excluded-text/60 hover:bg-surface"
            >
              <span className="font-semibold text-ink-primary">
                Out of scope:
              </span>
              <StatusBadge
                status="missing"
                className="!py-0 !text-[10px]"
              />
              <ArrowRight
                className="h-3 w-3 shrink-0 text-ink-muted"
                aria-hidden="true"
              />
              <span className="inline-flex items-center gap-1 rounded-full border border-excluded-border bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-excluded-text">
                <Ban className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                <span className="line-through">
                  &ldquo;
                  {truncateQuote(item.sourceQuote ?? item.title, 32)}
                  &rdquo;
                </span>
              </span>
            </button>
          ))}

          {(hiddenTransitionCount > 0 || showAllDetails) &&
            stateTransitions.length > 3 && (
              <button
                type="button"
                aria-expanded={showAllDetails}
                onClick={() => setShowAllDetails((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1 pt-0.5 font-mono text-[11px] font-medium text-confirmed-text hover:underline"
              >
                {showAllDetails ? (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    Show fewer transitions
                  </>
                ) : (
                  <>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    +{hiddenTransitionCount} more{" "}
                    {hiddenTransitionCount === 1 ? "change" : "changes"}
                  </>
                )}
              </button>
            )}
        </div>
      )}

      {/* Zero-Fabrication Proof: Unanswered Items Stay Explicitly Unconfirmed */}
      {stillUnanswered.length > 0 && (
        <div className="border-t border-border-subtle bg-canvas/70 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              <ShieldCheck
                className="h-3 w-3 text-confirmed-text"
                aria-hidden="true"
              />
              Unanswered (not invented):
            </span>
            {stillUnanswered.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem?.(item.id)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-subtle bg-surface px-2 py-0.5 text-[11px] text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary"
              >
                <span className="max-w-[180px] truncate font-medium">
                  {item.title}
                </span>
                <span
                  className={`font-mono text-[10px] font-semibold ${
                    item.status === "unclear"
                      ? "text-unclear-text"
                      : item.status === "conflict"
                        ? "text-conflict-text"
                        : "text-missing-accent"
                  }`}
                >
                  · {item.status === "unclear" ? "stays Unclear" : item.status === "conflict" ? "Conflict" : "stays Missing"}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

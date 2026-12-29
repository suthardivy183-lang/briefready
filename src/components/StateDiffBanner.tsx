"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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
  currentItems,
  currentDecisionDebt,
  onDismiss,
  onSelectItem,
}: StateDiffBannerProps) {
  const [expanded, setExpanded] = useState(false);

  const newExclusions = useMemo(() => {
    const transitionedIds = new Set(stateTransitions.map((t) => t.itemId));
    return currentItems.filter(
      (item) =>
        item.status === "excluded" &&
        item.turnNumber === turnCount &&
        !transitionedIds.has(item.id),
    );
  }, [currentItems, stateTransitions, turnCount]);

  if (turnCount < 2) {
    return null;
  }

  const resolvedCount = stateTransitions.length + newExclusions.length;
  const remainingOpen =
    currentDecisionDebt.estimationBlockers +
    currentDecisionDebt.implementationBlockers +
    currentDecisionDebt.designDeferrables;

  return (
    <section
      aria-label="Reply update summary"
      className="quote-focus-pulse rounded-2xl border border-confirmed-border bg-confirmed-bg/60 px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <CheckCircle2
            className="h-4 w-4 shrink-0 text-confirmed-text"
            aria-hidden="true"
          />
          <span className="font-semibold text-ink-primary">
            Updated from Reply #{turnCount - 1}
          </span>
          <span className="text-ink-secondary">
            · {resolvedCount} updated ·{" "}
            {remainingOpen === 0 ? "all clear" : `${remainingOpen} left`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {resolvedCount > 0 && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-confirmed-text hover:bg-surface/70"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {expanded ? "Hide" : "What changed"}
            </button>
          )}

          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss update summary"
              className="cursor-pointer rounded-lg p-1 text-ink-muted hover:bg-surface/70 hover:text-ink-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Compact Chips Row (1 clean horizontal row instead of 6 giant boxes) */}
      {!expanded && resolvedCount > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stateTransitions.map((entry, idx) => (
            <button
              key={`${entry.itemId}-${idx}`}
              type="button"
              onClick={() => onSelectItem?.(entry.itemId)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-confirmed-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-confirmed-text hover:bg-emerald-50"
            >
              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{entry.title}</span>
            </button>
          ))}
          {newExclusions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectItem?.(item.id)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-excluded-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-excluded-text hover:bg-indigo-50"
            >
              <Ban className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="line-through">
                {item.sourceQuote
                  ? truncateQuote(item.sourceQuote, 26)
                  : item.title}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Optional Expandable Before → After Details */}
      {expanded && resolvedCount > 0 && (
        <div className="mt-2.5 space-y-1.5 border-t border-confirmed-border/60 pt-2.5">
          {stateTransitions.map((entry, idx) => (
            <button
              key={`${entry.itemId}-${idx}`}
              type="button"
              onClick={() => onSelectItem?.(entry.itemId)}
              className="flex w-full cursor-pointer flex-wrap items-center gap-2 rounded-xl border border-confirmed-border/60 bg-surface px-3 py-1.5 text-left text-xs hover:border-confirmed-border"
            >
              <span className="font-semibold text-ink-primary">
                {entry.title}:
              </span>
              <StatusBadge
                status={entry.fromStatus}
                className="!py-0 !text-[10px]"
              />
              <ArrowRight
                className="h-3 w-3 text-ink-muted"
                aria-hidden="true"
              />
              <StatusBadge
                status={entry.toStatus}
                labelOverride={
                  entry.evidenceQuote
                    ? `"${truncateQuote(entry.evidenceQuote, 32)}"`
                    : undefined
                }
                className="!py-0 !text-[10px]"
              />
            </button>
          ))}
          {newExclusions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectItem?.(item.id)}
              className="flex w-full cursor-pointer flex-wrap items-center gap-2 rounded-xl border border-excluded-border bg-surface px-3 py-1.5 text-left text-xs hover:border-indigo-400"
            >
              <span className="font-semibold text-ink-primary">
                Out of scope:
              </span>
              <StatusBadge
                status="excluded"
                labelOverride={
                  item.sourceQuote
                    ? `"${truncateQuote(item.sourceQuote, 36)}"`
                    : item.title
                }
                className="!py-0 !text-[10px]"
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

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
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";
import type {
  DecisionDebt,
  EvidenceItem,
  StateTransition,
} from "@/types/brief";
import { StatusBadge } from "@/components/StatusBadge";
import {
  AnimatedDisclosure,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  NumberTicker,
  SpotlightCard,
  StaggerItem,
  StaggerList,
} from "@/components/ui";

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
  const prefersReducedMotion = useReducedMotion();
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

  const primaryTransitions = stateTransitions.slice(0, 3);
  const extraTransitions = stateTransitions.slice(3);
  const hiddenTransitionCount = extraTransitions.length;

  const renderTransitionRow = (entry: StateTransition, idx: number) => {
    const isValueUpdate = entry.changeType === "value_updated";
    return (
      <button
        key={`${entry.itemId}-${idx}`}
        type="button"
        onClick={() => onSelectItem?.(entry.itemId)}
        className="flex w-full cursor-pointer flex-wrap items-center gap-2 rounded-xl border border-border-subtle/90 bg-white/80 px-3 py-2 text-left text-xs shadow-[0_1px_2px_rgba(20,21,23,0.03),inset_0_1px_0_rgba(255,255,255,0.9)] backdrop-blur-xs transition-all duration-150 hover:border-confirmed-border hover:bg-white hover:shadow-xs"
      >
        <span className="font-semibold text-ink-primary">{entry.title}:</span>
        {isValueUpdate ? (
          <>
            <span className="rounded-full border border-border-strong bg-canvas px-2 py-0.5 font-mono text-[10px] text-ink-secondary line-through">
              &ldquo;{truncateQuote(entry.fromValue ?? "", 26)}&rdquo;
            </span>
            <ArrowRight
              className="h-3 w-3 shrink-0 text-confirmed-text"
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
              className="h-3 w-3 shrink-0 text-confirmed-text"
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
  };

  return (
    <motion.div
      initial={{
        opacity: 0,
        y: prefersReducedMotion ? 0 : -8,
        scale: prefersReducedMotion ? 1 : 0.99,
      }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        y: prefersReducedMotion ? 0 : -6,
        scale: prefersReducedMotion ? 1 : 0.985,
      }}
      transition={prefersReducedMotion ? { duration: 0.01 } : EDITORIAL_SPRING}
    >
      <SpotlightCard
        as="section"
        accent="emerald"
        elevated
        borderBeam={debtDropped}
        aria-label="Reply state diff summary"
        className="border-confirmed-border/90 bg-gradient-to-b from-white/95 via-white/92 to-emerald-50/35"
      >
        {/* Liquid-Emerald Header Strip with NumberTicker Debt Drop */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-confirmed-border/65 bg-gradient-to-r from-emerald-50/90 via-confirmed-bg/70 to-white/75 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-emerald-300/70 bg-gradient-to-b from-emerald-500 to-emerald-600 text-white shadow-[0_2px_10px_-2px_rgba(4,120,87,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.45)]"
              aria-hidden="true"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
            </span>
            <span className="font-semibold text-ink-primary">
              Updated from Reply #{turnCount - 1}
            </span>
            <span className="inline-flex items-baseline gap-1 text-ink-secondary">
              <span>·</span>
              <NumberTicker
                value={resolvedCount}
                className="font-mono font-semibold text-confirmed-text"
              />
              <span>resolved ·</span>
              {remainingOpen === 0 ? (
                <span className="font-medium text-confirmed-text">
                  all clear
                </span>
              ) : (
                <>
                  <NumberTicker
                    value={remainingOpen}
                    className="font-mono font-semibold text-ink-primary"
                  />
                  <span>left</span>
                </>
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {previousDecisionDebt !== null && (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] backdrop-blur-xs",
                  debtDropped
                    ? "border-confirmed-border bg-white/90 text-confirmed-text"
                    : "border-border-subtle bg-white/85 text-ink-secondary",
                )}
              >
                {debtDropped && (
                  <TrendingDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>Debt</span>
                <NumberTicker value={previousDecisionDebt.totalDebtPoints} />
                <span aria-hidden="true">→</span>
                <NumberTicker
                  value={currentDecisionDebt.totalDebtPoints}
                  suffix=" pts"
                />
              </span>
            )}

            {onDismiss && (
              <LiquidGlassButton
                variant="ghost"
                size="xs"
                onClick={onDismiss}
                aria-label="Dismiss update summary"
                className="min-h-7 w-7 px-0 text-ink-muted hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </LiquidGlassButton>
            )}
          </div>
        </div>

        {/* Spring-Staggered Before → After Transition Pills */}
        {resolvedCount > 0 && (
          <div className="px-4 py-3">
            <StaggerList className="space-y-1.5" stagger={0.045}>
              {primaryTransitions.map((entry, idx) => (
                <StaggerItem key={`${entry.itemId}-${idx}`} y={6}>
                  {renderTransitionRow(entry, idx)}
                </StaggerItem>
              ))}

              {newExclusions.map((item) => (
                <StaggerItem key={item.id} y={6}>
                  <button
                    type="button"
                    onClick={() => onSelectItem?.(item.id)}
                    className="flex w-full cursor-pointer flex-wrap items-center gap-2 rounded-xl border border-excluded-border/80 bg-excluded-bg/35 px-3 py-2 text-left text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] transition-all duration-150 hover:border-excluded-text/60 hover:bg-white"
                  >
                    <span className="font-semibold text-ink-primary">
                      Out of scope:
                    </span>
                    <StatusBadge
                      status="missing"
                      className="!py-0 !text-[10px]"
                    />
                    <ArrowRight
                      className="h-3 w-3 shrink-0 text-excluded-text"
                      aria-hidden="true"
                    />
                    <span className="inline-flex items-center gap-1 rounded-full border border-excluded-border bg-white/90 px-2 py-0.5 font-mono text-[10px] font-medium text-excluded-text">
                      <Ban
                        className="h-2.5 w-2.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="line-through">
                        &ldquo;
                        {truncateQuote(item.sourceQuote ?? item.title, 32)}
                        &rdquo;
                      </span>
                    </span>
                  </button>
                </StaggerItem>
              ))}
            </StaggerList>

            {hiddenTransitionCount > 0 && (
              <>
                <AnimatedDisclosure open={showAllDetails}>
                  <div className="mt-1.5 space-y-1.5">
                    {extraTransitions.map((entry, idx) =>
                      renderTransitionRow(entry, idx + 3),
                    )}
                  </div>
                </AnimatedDisclosure>

                <div className="mt-2">
                  <LiquidGlassButton
                    variant="ghost"
                    size="xs"
                    aria-expanded={showAllDetails}
                    onClick={() => setShowAllDetails((prev) => !prev)}
                    iconLeft={
                      showAllDetails ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )
                    }
                    className="font-mono text-confirmed-text hover:text-confirmed-text"
                  >
                    {showAllDetails
                      ? "Show fewer transitions"
                      : `+${hiddenTransitionCount} more ${hiddenTransitionCount === 1 ? "change" : "changes"}`}
                  </LiquidGlassButton>
                </div>
              </>
            )}
          </div>
        )}

        {/* Zero-Fabrication Proof: Unanswered (Not Invented) Honesty Chips */}
        {stillUnanswered.length > 0 && (
          <div className="border-t border-border-subtle/80 bg-canvas/75 px-4 py-3 backdrop-blur-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-muted">
                <ShieldCheck
                  className="h-3.5 w-3.5 text-confirmed-text"
                  aria-hidden="true"
                />
                Unanswered (Not Invented):
              </span>
              {stillUnanswered.map((item) => (
                <motion.button
                  key={item.id}
                  type="button"
                  whileHover={prefersReducedMotion ? undefined : { y: -1 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  transition={EDITORIAL_SPRING}
                  onClick={() => onSelectItem?.(item.id)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border-subtle bg-white/90 px-2.5 py-0.5 text-[11px] text-ink-secondary shadow-[0_1px_2px_rgba(20,21,23,0.04),inset_0_1px_0_rgba(255,255,255,0.95)] transition-colors hover:border-border-strong hover:text-ink-primary"
                >
                  <span className="max-w-[180px] truncate font-medium">
                    {item.title}
                  </span>
                  <span
                    className={cn(
                      "font-mono text-[10px] font-semibold",
                      item.status === "unclear"
                        ? "text-unclear-text"
                        : item.status === "conflict"
                          ? "text-conflict-text"
                          : "text-missing-accent",
                    )}
                  >
                    ·{" "}
                    {item.status === "unclear"
                      ? "stays Unclear"
                      : item.status === "conflict"
                        ? "Conflict"
                        : "stays Missing"}
                  </span>
                </motion.button>
              ))}
            </div>
          </div>
        )}
      </SpotlightCard>
    </motion.div>
  );
}

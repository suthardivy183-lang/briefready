"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  PenLine,
  Quote,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";
import type {
  DecisionDebt,
  EvidenceItem,
  ItemStatus,
  LintSmell,
} from "@/types/brief";
import {
  CategoryTag,
  DebtTierBadge,
  StatusBadge,
} from "@/components/StatusBadge";
import {
  AnimatedDisclosure,
  EDITORIAL_EASE,
  LiquidGlassButton,
  NumberTicker,
  SlidingGlassTabs,
  SpotlightCard,
  type SlidingGlassTabBadgeTone,
  type SlidingGlassTabItem,
  type SpotlightCardAccent,
} from "@/components/ui";

export type LedgerFilter =
  | "all"
  | "confirmed"
  | "unclear"
  | "missing"
  | "conflict"
  | "excluded"
  | "unverified";

const GROUP_ORDER: readonly {
  status: ItemStatus;
  heading: string;
}[] = [
  { status: "conflict", heading: "Conflicts" },
  { status: "missing", heading: "Missing Details" },
  { status: "unclear", heading: "Vague Phrases" },
  { status: "unverified", heading: "Needs Double-Check" },
  { status: "confirmed", heading: "Confirmed" },
  { status: "excluded", heading: "Out of Scope" },
];

const EDITABLE_STATUS_OPTIONS: readonly { value: ItemStatus; label: string }[] = [
  { value: "confirmed", label: "Confirmed" },
  { value: "unclear", label: "Unclear" },
  { value: "missing", label: "Missing" },
  { value: "conflict", label: "Conflict" },
  { value: "excluded", label: "Out of Scope" },
];

const STATUS_SPOTLIGHT_ACCENT: Readonly<Record<ItemStatus, SpotlightCardAccent>> = {
  confirmed: "emerald",
  unclear: "amber",
  missing: "rose",
  conflict: "crimson",
  excluded: "indigo",
  unverified: "neutral",
};

const STATUS_LEFT_EDGE_BAR: Readonly<Record<ItemStatus, string>> = {
  confirmed:
    "bg-gradient-to-b from-emerald-400 via-emerald-600 to-emerald-500/70 shadow-[0_0_8px_rgba(16,185,129,0.4)]",
  unclear:
    "bg-gradient-to-b from-amber-400 via-amber-500 to-amber-500/70 shadow-[0_0_8px_rgba(245,158,11,0.38)]",
  missing:
    "bg-gradient-to-b from-rose-400 via-rose-600 to-rose-400/70 shadow-[0_0_8px_rgba(225,29,72,0.32)]",
  conflict:
    "bg-gradient-to-b from-red-500 via-red-600 to-red-500/80 shadow-[0_0_10px_rgba(220,38,38,0.45)]",
  excluded:
    "bg-gradient-to-b from-indigo-400 via-indigo-600 to-indigo-400/70 shadow-[0_0_8px_rgba(79,70,229,0.35)]",
  unverified: "bg-gradient-to-b from-zinc-400 via-zinc-500 to-zinc-400/70",
};

interface EvidenceLedgerTabProps {
  items: readonly EvidenceItem[];
  lintSmells: readonly LintSmell[];
  decisionDebt: DecisionDebt;
  humanEditedIds: ReadonlySet<string>;
  activeItemId: string | null;
  syncOrigin: "ledger" | "source" | null;
  scrollSignal: number;
  activeFilter: LedgerFilter;
  onFilterChange: (filter: LedgerFilter) => void;
  onSelectItemFromLedger: (itemId: string) => void;
  onHoverItem: (itemId: string | null) => void;
  onUpdateItem: (itemId: string, updates: Partial<EvidenceItem>) => void;
  onGoToQuestions: () => void;
  onGoToBrief: () => void;
}

function findMatchingSmell(
  item: EvidenceItem,
  lintSmells: readonly LintSmell[],
): LintSmell | undefined {
  if (item.startOffset !== null && item.endOffset !== null) {
    const exact = lintSmells.find(
      (smell) =>
        smell.startOffset === item.startOffset &&
        smell.endOffset === item.endOffset,
    );
    if (exact) return exact;
  }

  const quoteLower = item.sourceQuote?.toLowerCase() ?? "";
  if (quoteLower) {
    const byQuote = lintSmells.find(
      (smell) =>
        smell.phrase.toLowerCase() === quoteLower ||
        quoteLower.includes(smell.phrase.toLowerCase()),
    );
    if (byQuote) return byQuote;
  }

  const titleLower = item.title.toLowerCase();
  return lintSmells.find((smell) =>
    titleLower.includes(smell.phrase.toLowerCase()),
  );
}

export function EvidenceLedgerTab({
  items,
  lintSmells,
  decisionDebt,
  humanEditedIds,
  activeItemId,
  syncOrigin,
  scrollSignal,
  activeFilter,
  onFilterChange,
  onSelectItemFromLedger,
  onHoverItem,
  onUpdateItem,
  onGoToQuestions,
  onGoToBrief,
}: EvidenceLedgerTabProps) {
  const prefersReducedMotion = useReducedMotion();
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [expandedEarsIds, setExpandedEarsIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editStatus, setEditStatus] = useState<ItemStatus>("confirmed");

  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());

  const counts = useMemo(() => {
    const tally: Record<ItemStatus, number> = {
      confirmed: 0,
      unclear: 0,
      missing: 0,
      conflict: 0,
      excluded: 0,
      unverified: 0,
    };
    for (const item of items) {
      tally[item.status] += 1;
    }
    return tally;
  }, [items]);

  const filterTabItems = useMemo<ReadonlyArray<SlidingGlassTabItem<LedgerFilter>>>(
    () => {
      const candidates: Array<{
        id: LedgerFilter;
        label: string;
        count: number;
        tone: SlidingGlassTabBadgeTone;
      }> = [
        { id: "all", label: "All", count: items.length, tone: "neutral" },
        {
          id: "confirmed",
          label: "Confirmed",
          count: counts.confirmed,
          tone: "emerald",
        },
        {
          id: "missing",
          label: "Missing",
          count: counts.missing,
          tone: "crimson",
        },
        {
          id: "unclear",
          label: "Unclear",
          count: counts.unclear,
          tone: "amber",
        },
        {
          id: "conflict",
          label: "Conflicts",
          count: counts.conflict,
          tone: "crimson",
        },
        {
          id: "excluded",
          label: "Excluded",
          count: counts.excluded,
          tone: "neutral",
        },
      ];

      if (counts.unverified > 0) {
        candidates.push({
          id: "unverified",
          label: "Unverified",
          count: counts.unverified,
          tone: "neutral",
        });
      }

      return candidates
        .filter((chip) => chip.id === "all" || chip.count > 0)
        .map((chip) => ({
          id: chip.id,
          label: chip.label,
          badge: <NumberTicker value={chip.count} />,
          badgeTone: chip.tone,
        }));
    },
    [items.length, counts],
  );

  const visibleGroups = useMemo(() => {
    const filtered =
      activeFilter === "all"
        ? items
        : items.filter((item) => item.status === activeFilter);

    return GROUP_ORDER.map((group) => ({
      ...group,
      items: filtered.filter((item) => item.status === group.status),
    })).filter((group) => group.items.length > 0);
  }, [items, activeFilter]);

  useEffect(() => {
    if (!activeItemId || syncOrigin !== "source") {
      return;
    }

    const card = cardRefs.current.get(activeItemId);
    if (card) {
      card.scrollIntoView({
        behavior: "smooth",
        block: "center",
        inline: "nearest",
      });
    }
  }, [activeItemId, syncOrigin, scrollSignal]);

  const toggleEars = (itemId: string) => {
    setExpandedEarsIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  };

  const startEditing = (item: EvidenceItem) => {
    setEditingItemId(item.id);
    setEditTitle(item.title);
    setEditSummary(item.summary);
    setEditStatus(item.status === "unverified" ? "confirmed" : item.status);
  };

  const saveEdit = (item: EvidenceItem) => {
    const trimmedTitle = editTitle.trim() || item.title;
    const trimmedSummary = editSummary.trim() || item.summary;
    onUpdateItem(item.id, {
      title: trimmedTitle,
      summary: trimmedSummary,
      status: editStatus,
      debtTier:
        editStatus === "confirmed" || editStatus === "excluded"
          ? null
          : item.debtTier ?? 2,
    });
    setEditingItemId(null);
  };

  const handleToggleExclude = (item: EvidenceItem) => {
    if (item.status === "excluded") {
      onUpdateItem(item.id, {
        status: item.verifiedExactMatch ? "confirmed" : "unclear",
      });
    } else {
      onUpdateItem(item.id, {
        status: "excluded",
        debtTier: null,
      });
    }
  };

  const hasBlockers =
    decisionDebt.estimationBlockers > 0 ||
    decisionDebt.implementationBlockers > 0;

  const bannerAccent: SpotlightCardAccent =
    decisionDebt.estimationBlockers > 0
      ? "crimson"
      : decisionDebt.implementationBlockers > 0
        ? "amber"
        : "emerald";

  return (
    <div className="space-y-5">
      {/* Clear Freelancer Next-Step Banner */}
      <SpotlightCard
        accent={bannerAccent}
        elevated
        borderBeam={decisionDebt.estimationBlockers > 0 || !hasBlockers}
        className={cn(
          "flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between",
          decisionDebt.estimationBlockers > 0
            ? "bg-gradient-to-r from-conflict-bg/75 via-white/90 to-white/85"
            : decisionDebt.implementationBlockers > 0
              ? "bg-gradient-to-r from-unclear-bg/80 via-white/90 to-white/85"
              : "bg-gradient-to-r from-confirmed-bg/75 via-white/90 to-white/85",
        )}
      >
        <div className="flex items-start gap-2.5">
          {hasBlockers ? (
            <ShieldAlert
              className={cn(
                "mt-0.5 h-4 w-4 shrink-0",
                decisionDebt.estimationBlockers > 0
                  ? "text-conflict-text"
                  : "text-unclear-text",
              )}
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-confirmed-text"
              aria-hidden="true"
            />
          )}
          <p className="text-xs font-semibold text-ink-primary">
            {decisionDebt.estimationBlockers > 0 ? (
              <>
                <NumberTicker
                  value={decisionDebt.estimationBlockers}
                  className="font-mono font-bold text-conflict-text"
                />{" "}
                key{" "}
                {decisionDebt.estimationBlockers === 1
                  ? "detail needs"
                  : "details need"}{" "}
                an answer before you quote.
              </>
            ) : decisionDebt.implementationBlockers > 0 ? (
              <>
                <NumberTicker
                  value={decisionDebt.implementationBlockers}
                  className="font-mono font-bold text-unclear-text"
                />{" "}
                {decisionDebt.implementationBlockers === 1
                  ? "detail"
                  : "details"}{" "}
                left before kickoff.
              </>
            ) : (
              "Everything is clear — ready to share your brief."
            )}
          </p>
        </div>

        <LiquidGlassButton
          variant="obsidian"
          size="sm"
          onClick={hasBlockers ? onGoToQuestions : onGoToBrief}
          iconRight={<ArrowRight className="h-3.5 w-3.5" />}
          className="shrink-0"
        >
          {hasBlockers ? "Ask the Client" : "Open Draft Brief"}
        </LiquidGlassButton>
      </SpotlightCard>

      {/* Filter Strip (SlidingGlassTabs) + Audit Tags Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <SlidingGlassTabs
          items={filterTabItems}
          value={activeFilter}
          onChange={onFilterChange}
          layoutId="ledger-filter-tabs"
          ariaLabel="Filter items by status"
          variant="compact"
        />

        <LiquidGlassButton
          variant={showTechnicalDetails ? "obsidian" : "glass"}
          size="xs"
          active={showTechnicalDetails}
          aria-pressed={showTechnicalDetails}
          onClick={() => setShowTechnicalDetails((prev) => !prev)}
          iconLeft={<SlidersHorizontal className="h-3 w-3" />}
        >
          {showTechnicalDetails ? "Hide audit tags" : "Audit tags"}
        </LiquidGlassButton>
      </div>

      {visibleGroups.length === 0 ? (
        <SpotlightCard accent="neutral" className="p-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            No items match this filter.
          </p>
        </SpotlightCard>
      ) : (
        <div className="space-y-6">
          {visibleGroups.map((group) => (
            <section key={group.status} className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.11em] text-ink-muted">
                  {group.heading}
                </h3>
                <span className="rounded-full border border-border-subtle bg-white/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-muted tabular-nums">
                  {group.items.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {group.items.map((item, itemIdx) => {
                  const isActive = item.id === activeItemId;
                  const isHumanEdited = humanEditedIds.has(item.id);
                  const isEditing = editingItemId === item.id;
                  const isEarsOpen = expandedEarsIds.has(item.id);
                  const matchedSmell =
                    item.status === "unclear"
                      ? findMatchingSmell(item, lintSmells)
                      : undefined;
                  const hasQuoteOffsets =
                    item.sourceQuote !== null &&
                    item.startOffset !== null &&
                    item.endOffset !== null;
                  const accent = STATUS_SPOTLIGHT_ACCENT[item.status];
                  const edgeBarClass = STATUS_LEFT_EDGE_BAR[item.status];

                  return (
                    <motion.div
                      key={`${activeFilter}-${item.id}`}
                      ref={(node) => {
                        if (node) {
                          cardRefs.current.set(item.id, node);
                        } else {
                          cardRefs.current.delete(item.id);
                        }
                      }}
                      initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: prefersReducedMotion ? 0.01 : 0.28,
                        delay: prefersReducedMotion
                          ? 0
                          : Math.min(itemIdx * 0.035, 0.18),
                        ease: EDITORIAL_EASE,
                      }}
                    >
                      <SpotlightCard
                        as="article"
                        accent={accent}
                        interactive={hasQuoteOffsets && !isEditing}
                        tabIndex={!isEditing && hasQuoteOffsets ? 0 : undefined}
                        onClick={() => {
                          if (!isEditing && hasQuoteOffsets) {
                            onSelectItemFromLedger(item.id);
                          }
                        }}
                        onKeyDown={(event) => {
                          if (
                            !isEditing &&
                            hasQuoteOffsets &&
                            event.target === event.currentTarget &&
                            (event.key === "Enter" || event.key === " ")
                          ) {
                            event.preventDefault();
                            onSelectItemFromLedger(item.id);
                          }
                        }}
                        onMouseEnter={() => onHoverItem(item.id)}
                        onMouseLeave={() => onHoverItem(null)}
                        className={cn(
                          "group relative py-4 pl-5 pr-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2",
                          item.status === "conflict" && "bg-conflict-bg/30",
                          item.status === "missing" && "border-dashed",
                          isActive &&
                            "ring-2 ring-obsidian/85 ring-offset-2 ring-offset-canvas",
                        )}
                      >
                        {/* 3px Semantic Left Refraction Edge Bar */}
                        <span
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full",
                            edgeBarClass,
                          )}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={item.status} />
                            <CategoryTag category={item.category} />

                            {item.debtTier !== null &&
                              item.status !== "confirmed" &&
                              item.status !== "excluded" && (
                                <DebtTierBadge tier={item.debtTier} />
                              )}

                            {isHumanEdited && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100/90 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                                <PenLine
                                  className="h-2.5 w-2.5"
                                  aria-hidden="true"
                                />
                                Edited by you
                              </span>
                            )}

                            {showTechnicalDetails && (
                              <>
                                {item.status === "confirmed" &&
                                  item.verifiedExactMatch &&
                                  item.entailmentVerdict === "supported" &&
                                  !isHumanEdited && (
                                    <span className="inline-flex items-center gap-1 rounded-md border border-confirmed-border bg-confirmed-bg/85 px-1.5 py-0.5 font-mono text-[10px] font-medium text-confirmed-text">
                                      <ShieldCheck
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                      Verified Exact
                                    </span>
                                  )}
                                {matchedSmell && (
                                  <span className="rounded-md border border-unclear-border bg-unclear-bg/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-unclear-text">
                                    {matchedSmell.ruleCode}
                                  </span>
                                )}
                              </>
                            )}
                          </div>

                          {!isEditing && (
                            <div
                              className="flex items-center gap-1.5 opacity-90 transition-opacity group-hover:opacity-100"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <LiquidGlassButton
                                variant="glass"
                                size="xs"
                                onClick={() => startEditing(item)}
                                iconLeft={<PenLine className="h-3 w-3" />}
                              >
                                Promote / Edit
                              </LiquidGlassButton>
                              <LiquidGlassButton
                                variant="ghost"
                                size="xs"
                                onClick={() => handleToggleExclude(item)}
                                iconLeft={
                                  item.status === "excluded" ? (
                                    <RotateCcw className="h-3 w-3" />
                                  ) : (
                                    <Ban className="h-3 w-3" />
                                  )
                                }
                                className="hover:text-excluded-text"
                              >
                                {item.status === "excluded"
                                  ? "Restore"
                                  : "Mark Excluded"}
                              </LiquidGlassButton>
                            </div>
                          )}
                        </div>

                        {isEditing ? (
                          <div
                            className="mt-3 space-y-3 rounded-xl border border-border-subtle bg-canvas/85 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="block text-[11px] font-medium text-ink-secondary">
                                Title
                                <input
                                  type="text"
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-obsidian focus:outline-none"
                                />
                              </label>
                              <label className="block text-[11px] font-medium text-ink-secondary">
                                Status
                                <select
                                  value={editStatus}
                                  onChange={(e) =>
                                    setEditStatus(e.target.value as ItemStatus)
                                  }
                                  className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-obsidian focus:outline-none"
                                >
                                  {EDITABLE_STATUS_OPTIONS.map((option) => (
                                    <option
                                      key={option.value}
                                      value={option.value}
                                    >
                                      {option.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <label className="block text-[11px] font-medium text-ink-secondary">
                              Note
                              <textarea
                                rows={2}
                                value={editSummary}
                                onChange={(e) => setEditSummary(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-obsidian focus:outline-none"
                              />
                            </label>
                            <div className="flex items-center justify-end gap-2">
                              <LiquidGlassButton
                                variant="ghost"
                                size="xs"
                                onClick={() => setEditingItemId(null)}
                                iconLeft={<X className="h-3.5 w-3.5" />}
                              >
                                Cancel
                              </LiquidGlassButton>
                              <LiquidGlassButton
                                variant="obsidian"
                                size="xs"
                                onClick={() => saveEdit(item)}
                                iconLeft={<Check className="h-3.5 w-3.5" />}
                              >
                                Save
                              </LiquidGlassButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            <h4
                              className={cn(
                                "mt-2.5 text-sm font-semibold tracking-[-0.01em]",
                                item.status === "conflict"
                                  ? "text-conflict-text"
                                  : item.status === "excluded"
                                    ? "text-ink-secondary line-through decoration-indigo-300"
                                    : "text-ink-primary",
                              )}
                            >
                              {item.title}
                            </h4>

                            {item.status === "missing" ? (
                              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                                {item.riskReason ?? item.summary}
                              </p>
                            ) : (
                              <>
                                {item.sourceQuote && (
                                  <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-border-subtle/85 bg-canvas/90 px-2.5 py-1.5 font-mono text-xs text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
                                    <Quote
                                      className="h-3 w-3 shrink-0 text-ink-muted"
                                      aria-hidden="true"
                                    />
                                    <span className="break-words text-ink-primary">
                                      &ldquo;{item.sourceQuote}&rdquo;
                                    </span>
                                    {item.startOffset !== null &&
                                      item.endOffset !== null && (
                                        <span className="text-[10px] tabular-nums text-ink-muted">
                                          · chars {item.startOffset}–
                                          {item.endOffset}
                                        </span>
                                      )}
                                  </div>
                                )}

                                {(item.riskReason ||
                                  item.status === "conflict") && (
                                  <p
                                    className={cn(
                                      "mt-2 text-xs leading-relaxed",
                                      item.status === "conflict"
                                        ? "font-medium text-conflict-text"
                                        : item.status === "unclear"
                                          ? "text-unclear-text"
                                          : "text-ink-muted",
                                    )}
                                  >
                                    {item.riskReason ?? item.summary}
                                  </p>
                                )}
                              </>
                            )}

                            {item.status === "confirmed" &&
                              item.earsCriterion && (
                                <div
                                  className="mt-3 border-t border-border-subtle/80 pt-2.5"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    aria-expanded={isEarsOpen}
                                    aria-controls={`ears-${item.id}`}
                                    onClick={() => toggleEars(item.id)}
                                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 font-mono text-[11px] font-medium text-confirmed-text transition-colors hover:bg-confirmed-bg/70"
                                  >
                                    {isEarsOpen ? (
                                      <ChevronDown
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <ChevronRight
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>EARS Acceptance Criterion</span>
                                  </button>
                                  <AnimatedDisclosure
                                    open={isEarsOpen}
                                    id={`ears-${item.id}`}
                                  >
                                    <p className="mt-2 rounded-xl border border-confirmed-border/80 bg-confirmed-bg/65 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-emerald-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
                                      {item.earsCriterion}
                                    </p>
                                  </AnimatedDisclosure>
                                </div>
                              )}
                          </>
                        )}
                      </SpotlightCard>
                    </motion.div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

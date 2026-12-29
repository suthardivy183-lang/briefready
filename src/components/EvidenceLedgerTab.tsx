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
import type {
  DecisionDebt,
  EvidenceItem,
  ItemStatus,
  LintSmell,
} from "@/types/brief";
import {
  CATEGORY_LABELS,
  DebtTierBadge,
  StatusBadge,
} from "@/components/StatusBadge";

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

  const filterChips = useMemo(() => {
    const chips: Array<{ id: LedgerFilter; label: string; count: number }> = [
      { id: "all", label: "All", count: items.length },
      { id: "confirmed", label: "Confirmed", count: counts.confirmed },
      { id: "missing", label: "Missing", count: counts.missing },
      { id: "unclear", label: "Unclear", count: counts.unclear },
      { id: "conflict", label: "Conflicts", count: counts.conflict },
      { id: "excluded", label: "Out of Scope", count: counts.excluded },
    ];
    if (counts.unverified > 0) {
      chips.push({
        id: "unverified",
        label: "Unverified",
        count: counts.unverified,
      });
    }
    return chips.filter((chip) => chip.id === "all" || chip.count > 0);
  }, [items.length, counts]);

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

  return (
    <div className="space-y-5">
      {/* Clear Freelancer Next-Step Banner */}
      <div
        className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
          decisionDebt.estimationBlockers > 0
            ? "border-conflict-border bg-conflict-bg/50"
            : decisionDebt.implementationBlockers > 0
              ? "border-unclear-border bg-unclear-bg/60"
              : "border-confirmed-border bg-confirmed-bg/60"
        }`}
      >
        <div className="flex items-start gap-2.5">
          {hasBlockers ? (
            <ShieldAlert
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                decisionDebt.estimationBlockers > 0
                  ? "text-conflict-text"
                  : "text-unclear-text"
              }`}
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-confirmed-text"
              aria-hidden="true"
            />
          )}
          <p className="text-xs font-semibold text-ink-primary">
            {decisionDebt.estimationBlockers > 0
              ? `${decisionDebt.estimationBlockers} key ${decisionDebt.estimationBlockers === 1 ? "detail needs" : "details need"} an answer before you quote.`
              : decisionDebt.implementationBlockers > 0
                ? `${decisionDebt.implementationBlockers} ${decisionDebt.implementationBlockers === 1 ? "detail" : "details"} left before kickoff.`
                : "Everything is clear — ready to share your brief."}
          </p>
        </div>

        <button
          type="button"
          onClick={hasBlockers ? onGoToQuestions : onGoToBrief}
          className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-obsidian px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-obsidian-hover"
        >
          <span>{hasBlockers ? "Ask the Client" : "Open Draft Brief"}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Filter Bar + Quiet Technical Details Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label="Filter items by status"
        >
          {filterChips.map((chip) => {
            const isSelected = activeFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onFilterChange(chip.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
                  isSelected
                    ? "border-obsidian bg-obsidian text-white"
                    : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                }`}
              >
                <span>{chip.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                    isSelected
                      ? "bg-white/20 text-white"
                      : "bg-surface-subtle text-ink-muted"
                  }`}
                >
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-pressed={showTechnicalDetails}
          onClick={() => setShowTechnicalDetails((prev) => !prev)}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
            showTechnicalDetails
              ? "border-obsidian bg-obsidian text-white"
              : "border-border-subtle bg-surface text-ink-muted hover:text-ink-primary"
          }`}
        >
          <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
          {showTechnicalDetails ? "Hide audit tags" : "Audit tags"}
        </button>
      </div>

      {visibleGroups.length === 0 ? (
        <div className="editorial-card p-8 text-center">
          <p className="text-sm font-medium text-ink-primary">
            No items match this filter.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleGroups.map((group) => (
            <section key={group.status} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  {group.heading}
                </h3>
                <span className="font-mono text-xs text-ink-muted">
                  {group.items.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {group.items.map((item) => {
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

                  const cardBorderClass =
                    item.status === "conflict"
                      ? "border-conflict-border border-l-4 border-l-conflict-text bg-conflict-bg/25"
                      : item.status === "missing"
                        ? "border-dashed border-missing-border/75 bg-surface"
                        : "border-border-subtle bg-surface";

                  return (
                    <article
                      key={item.id}
                      ref={(node) => {
                        if (node) {
                          cardRefs.current.set(item.id, node);
                        } else {
                          cardRefs.current.delete(item.id);
                        }
                      }}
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
                      className={`group rounded-2xl border p-4 shadow-2xs transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${cardBorderClass} ${
                        hasQuoteOffsets ? "cursor-pointer" : ""
                      } ${
                        isActive
                          ? "ring-2 ring-obsidian/80 ring-offset-2"
                          : "hover:border-border-strong hover:shadow-xs"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={item.status} />
                          <span className="text-[11px] font-medium text-ink-muted">
                            {CATEGORY_LABELS[item.category]}
                          </span>

                          {isHumanEdited && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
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
                                  <span className="inline-flex items-center gap-1 rounded-md border border-confirmed-border bg-confirmed-bg/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-confirmed-text">
                                    <ShieldCheck
                                      className="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                    Verified Exact
                                  </span>
                                )}
                              {matchedSmell && (
                                <span className="rounded-md border border-unclear-border bg-unclear-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-unclear-text">
                                  {matchedSmell.ruleCode}
                                </span>
                              )}
                              {item.debtTier !== null &&
                                item.status !== "confirmed" &&
                                item.status !== "excluded" && (
                                  <DebtTierBadge tier={item.debtTier} />
                                )}
                            </>
                          )}
                        </div>

                        {!isEditing && (
                          <div
                            className="flex items-center gap-2 opacity-80 transition-opacity group-hover:opacity-100"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => startEditing(item)}
                              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink-primary"
                            >
                              <PenLine className="h-3 w-3" aria-hidden="true" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleExclude(item)}
                              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-excluded-text"
                            >
                              {item.status === "excluded" ? (
                                <>
                                  <RotateCcw
                                    className="h-3 w-3"
                                    aria-hidden="true"
                                  />
                                  Restore
                                </>
                              ) : (
                                <>
                                  <Ban className="h-3 w-3" aria-hidden="true" />
                                  Exclude
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>

                      {isEditing ? (
                        <div
                          className="mt-3 space-y-3 rounded-xl border border-border-subtle bg-canvas p-3.5"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="block text-[11px] font-medium text-ink-secondary">
                              Title
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-slate-500 focus:outline-none"
                              />
                            </label>
                            <label className="block text-[11px] font-medium text-ink-secondary">
                              Status
                              <select
                                value={editStatus}
                                onChange={(e) =>
                                  setEditStatus(e.target.value as ItemStatus)
                                }
                                className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-slate-500 focus:outline-none"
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
                              className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-slate-500 focus:outline-none"
                            />
                          </label>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingItemId(null)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary hover:bg-surface-subtle"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => saveEdit(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <h4
                            className={`mt-2 text-sm font-semibold ${
                              item.status === "conflict"
                                ? "text-conflict-text"
                                : item.status === "excluded"
                                  ? "text-ink-secondary line-through decoration-indigo-300"
                                  : "text-ink-primary"
                            }`}
                          >
                            {item.title}
                          </h4>

                          {item.status === "missing" ? (
                            <p className="mt-1 text-xs text-ink-secondary">
                              {item.riskReason ?? item.summary}
                            </p>
                          ) : (
                            <>
                              {item.sourceQuote && (
                                <div className="mt-2 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg bg-canvas px-2.5 py-1 font-mono text-xs text-ink-secondary">
                                  <Quote
                                    className="h-3 w-3 shrink-0 text-ink-muted"
                                    aria-hidden="true"
                                  />
                                  <span className="break-words text-ink-primary">
                                    &ldquo;{item.sourceQuote}&rdquo;
                                  </span>
                                  {showTechnicalDetails &&
                                    item.startOffset !== null &&
                                    item.endOffset !== null && (
                                      <span className="text-[10px] text-ink-muted">
                                        · chars {item.startOffset}–
                                        {item.endOffset}
                                      </span>
                                    )}
                                </div>
                              )}

                              {(item.riskReason ||
                                item.status === "conflict") && (
                                <p
                                  className={`mt-2 text-xs leading-relaxed ${
                                    item.status === "conflict"
                                      ? "font-medium text-conflict-text"
                                      : item.status === "unclear"
                                        ? "text-unclear-text"
                                        : "text-ink-muted"
                                  }`}
                                >
                                  {item.riskReason ?? item.summary}
                                </p>
                              )}
                            </>
                          )}

                          {showTechnicalDetails &&
                            item.status === "confirmed" &&
                            item.earsCriterion && (
                              <div
                                className="mt-3 border-t border-border-subtle pt-2.5"
                                onClick={(event) => event.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleEars(item.id)}
                                  className="inline-flex cursor-pointer items-center gap-1 font-mono text-[11px] font-medium text-confirmed-text hover:underline"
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
                                  EARS Acceptance Criterion
                                </button>
                                {isEarsOpen && (
                                  <p className="mt-2 rounded-lg border border-confirmed-border/70 bg-confirmed-bg/50 px-3 py-2 font-mono text-[11px] leading-relaxed text-emerald-950">
                                    {item.earsCriterion}
                                  </p>
                                )}
                              </div>
                            )}
                        </>
                      )}
                    </article>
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

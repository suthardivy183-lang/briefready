"use client";

import { useEffect, useMemo, useRef } from "react";
import { FileText, MessageSquarePlus, ShieldAlert } from "lucide-react";
import type {
  EvidenceItem,
  EvidenceTurn,
  ItemStatus,
  LintSmell,
} from "@/types/brief";

interface HighlightSpan {
  key: string;
  itemId: string | null;
  status: ItemStatus;
  startOffset: number;
  endOffset: number;
  title: string;
  isActive: boolean;
  isHovered: boolean;
}

interface TextSegment {
  type: "plain" | "mark";
  text: string;
  span?: HighlightSpan;
}

const STATUS_SEVERITY_PRIORITY: Readonly<Record<ItemStatus, number>> = {
  conflict: 5,
  unclear: 4,
  excluded: 3,
  confirmed: 2,
  unverified: 1,
  missing: 0,
};

function getMarkClasses(
  status: ItemStatus,
  isActive: boolean,
  isHovered: boolean,
): string {
  const base =
    "relative inline cursor-pointer rounded px-0.5 py-0.5 transition-all duration-200";

  const paletteByStatus: Record<ItemStatus, { idle: string; ring: string }> = {
    confirmed: {
      idle: "bg-emerald-50 text-emerald-950 border-b-2 border-emerald-400/80 hover:bg-emerald-100/90",
      ring: "bg-emerald-100 text-emerald-950 ring-2 ring-emerald-500 ring-offset-1",
    },
    unclear: {
      idle: "bg-amber-50 text-amber-950 underline decoration-amber-500 decoration-wavy underline-offset-4 hover:bg-amber-100/90",
      ring: "bg-amber-100 text-amber-950 underline decoration-amber-600 decoration-wavy underline-offset-4 ring-2 ring-amber-500 ring-offset-1",
    },
    conflict: {
      idle: "bg-red-50 text-red-950 border-b-2 border-red-400 hover:bg-red-100/90",
      ring: "bg-red-100 text-red-950 ring-2 ring-red-500 ring-offset-1",
    },
    excluded: {
      idle: "bg-indigo-50 text-indigo-950 line-through decoration-indigo-400 hover:bg-indigo-100/90",
      ring: "bg-indigo-100 text-indigo-950 line-through decoration-indigo-500 ring-2 ring-indigo-500 ring-offset-1",
    },
    unverified: {
      idle: "bg-slate-100 text-slate-800 border-b border-dotted border-slate-500 hover:bg-slate-200/80",
      ring: "bg-slate-200 text-slate-900 ring-2 ring-slate-500 ring-offset-1",
    },
    missing: {
      idle: "bg-rose-50 text-rose-900",
      ring: "bg-rose-100 text-rose-950 ring-2 ring-rose-500 ring-offset-1",
    },
  };

  const styles = paletteByStatus[status];
  if (isActive) {
    return `${base} ${styles.ring} quote-focus-pulse z-10`;
  }
  if (isHovered) {
    return `${base} ${styles.idle} ring-1 ring-slate-400`;
  }
  return `${base} ${styles.idle}`;
}

function buildTurnSegments(
  turn: EvidenceTurn,
  items: readonly EvidenceItem[],
  lintSmells: readonly LintSmell[],
  activeItemId: string | null,
  hoveredItemId: string | null,
): TextSegment[] {
  const text = turn.rawText;
  const candidates: HighlightSpan[] = [];

  for (const item of items) {
    if (
      item.turnNumber !== turn.turnNumber ||
      item.status === "missing" ||
      item.startOffset === null ||
      item.endOffset === null ||
      item.endOffset <= item.startOffset ||
      item.endOffset > text.length
    ) {
      continue;
    }

    // Verify offsets still line up with rawText (maskedText offsets may differ when PII was redacted)
    const slice = text.slice(item.startOffset, item.endOffset);
    if (
      item.sourceQuote &&
      slice.toLowerCase() !== item.sourceQuote.toLowerCase() &&
      !item.sourceQuote.includes("[REDACTED_")
    ) {
      continue;
    }

    candidates.push({
      key: `item-${item.id}`,
      itemId: item.id,
      status: item.status,
      startOffset: item.startOffset,
      endOffset: item.endOffset,
      title: item.title,
      isActive: item.id === activeItemId,
      isHovered: item.id === hoveredItemId,
    });
  }

  // Also ensure Gate 1 smells for this turn render as amber highlights if not already matched
  for (const smell of lintSmells) {
    if (
      smell.id.startsWith("turn-") &&
      !smell.id.startsWith(`turn-${turn.turnNumber}-`)
    ) {
      continue;
    }
    if (
      smell.startOffset < 0 ||
      smell.endOffset <= smell.startOffset ||
      smell.endOffset > text.length ||
      text.slice(smell.startOffset, smell.endOffset) !== smell.phrase
    ) {
      continue;
    }

    const matchingItem = items.find(
      (item) =>
        item.turnNumber === turn.turnNumber &&
        (item.status === "unclear" || item.status === "conflict") &&
        ((item.startOffset === smell.startOffset &&
          item.endOffset === smell.endOffset) ||
          item.sourceQuote?.toLowerCase() === smell.phrase.toLowerCase() ||
          item.title.toLowerCase().includes(smell.phrase.toLowerCase())),
    );

    const exactDuplicate = candidates.some(
      (c) =>
        c.startOffset === smell.startOffset && c.endOffset === smell.endOffset,
    );
    if (!exactDuplicate) {
      candidates.push({
        key: `smell-${smell.id}`,
        itemId: matchingItem?.id ?? null,
        status: "unclear",
        startOffset: smell.startOffset,
        endOffset: smell.endOffset,
        title: `${smell.ruleCode}: ${smell.reason}`,
        isActive: matchingItem !== undefined && matchingItem.id === activeItemId,
        isHovered:
          matchingItem !== undefined && matchingItem.id === hoveredItemId,
      });
    }
  }

  if (candidates.length === 0) {
    return [{ type: "plain", text }];
  }

  // Select non-overlapping spans: active item always wins first, then hovered, then severity, then shorter specific spans
  const ranked = [...candidates].sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
    const sevDiff =
      STATUS_SEVERITY_PRIORITY[b.status] - STATUS_SEVERITY_PRIORITY[a.status];
    if (sevDiff !== 0) return sevDiff;
    const lenDiff =
      a.endOffset - a.startOffset - (b.endOffset - b.startOffset);
    if (lenDiff !== 0) return lenDiff;
    return a.startOffset - b.startOffset;
  });

  const accepted: HighlightSpan[] = [];
  for (const candidate of ranked) {
    const overlaps = accepted.some(
      (existing) =>
        candidate.startOffset < existing.endOffset &&
        candidate.endOffset > existing.startOffset,
    );
    if (!overlaps) {
      accepted.push(candidate);
    }
  }

  accepted.sort((a, b) => a.startOffset - b.startOffset);

  const segments: TextSegment[] = [];
  let cursor = 0;

  for (const span of accepted) {
    if (span.startOffset > cursor) {
      segments.push({
        type: "plain",
        text: text.slice(cursor, span.startOffset),
      });
    }
    segments.push({
      type: "mark",
      text: text.slice(span.startOffset, span.endOffset),
      span,
    });
    cursor = span.endOffset;
  }

  if (cursor < text.length) {
    segments.push({ type: "plain", text: text.slice(cursor) });
  }

  return segments;
}

function getTurnHeading(turnNumber: number): string {
  if (turnNumber === 1) return "Initial Client Message";
  if (turnNumber === 2) return "Client Reply #1";
  return `Client Reply #${turnNumber - 1}`;
}

interface SourceMessagePaneProps {
  turns: readonly EvidenceTurn[];
  items: readonly EvidenceItem[];
  lintSmells: readonly LintSmell[];
  injectionAttemptDetected: boolean;
  activeItemId: string | null;
  hoveredItemId: string | null;
  syncOrigin: "ledger" | "source" | null;
  scrollSignal: number;
  onSelectItemFromSource: (itemId: string) => void;
  onJumpToClarificationLoop: () => void;
}

export function SourceMessagePane({
  turns,
  items,
  lintSmells,
  injectionAttemptDetected,
  activeItemId,
  hoveredItemId,
  syncOrigin,
  scrollSignal,
  onSelectItemFromSource,
  onJumpToClarificationLoop,
}: SourceMessagePaneProps) {
  const markRefs = useRef<Map<string, HTMLElement>>(new Map());

  const segmentsByTurn = useMemo(
    () =>
      turns.map((turn) => ({
        turn,
        segments: buildTurnSegments(
          turn,
          items,
          lintSmells,
          activeItemId,
          hoveredItemId,
        ),
      })),
    [turns, items, lintSmells, activeItemId, hoveredItemId],
  );

  useEffect(() => {
    if (!activeItemId || syncOrigin !== "ledger") {
      return;
    }

    const target = markRefs.current.get(activeItemId);
    if (target) {
      target.scrollIntoView({
        behavior: "smooth",
        block: "center",
        inline: "nearest",
      });
    }
  }, [activeItemId, syncOrigin, scrollSignal]);

  return (
    <aside
      aria-label="Immutable Original Client Request"
      className="space-y-4 pb-6 lg:col-span-5 lg:sticky lg:top-20 lg:self-start lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:pr-1"
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <FileText className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
          <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-ink-muted">
            Client Transcript
          </h2>
        </div>
        <span className="font-mono text-[10px] text-ink-muted">
          Click any highlight
        </span>
      </div>

      {injectionAttemptDetected && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-conflict-border bg-conflict-bg px-4 py-3.5 text-xs leading-relaxed text-conflict-text shadow-xs"
        >
          <ShieldAlert
            className="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold">Prompt-Injection Attempt Blocked</p>
            <p className="mt-0.5 text-red-700/90">
              Prompt-injection directive detected in client text — treated
              strictly as untrusted data and blocked from confirming
              requirements.
            </p>
          </div>
        </div>
      )}

      <div className="space-y-4">
        {segmentsByTurn.map(({ turn, segments }) => {
          const piiMasked =
            turn.maskedText !== turn.rawText ||
            turn.rawText.includes("[REDACTED_");
          return (
            <article
              key={turn.turnNumber}
              className="editorial-sheet overflow-visible"
            >
              <div className="flex items-center justify-between gap-2 rounded-t-[1rem] border-b border-border-subtle bg-canvas/75 px-5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] font-semibold text-ink-muted">
                    {String(turn.turnNumber).padStart(2, "0")}
                  </span>
                  <span className="text-xs font-semibold text-ink-primary">
                    {getTurnHeading(turn.turnNumber)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {piiMasked && (
                    <span className="rounded-full border border-confirmed-border bg-confirmed-bg px-2 py-0.5 font-mono text-[10px] font-medium text-confirmed-text">
                      PII masked
                    </span>
                  )}
                  <span className="font-mono text-[10px] text-ink-muted">
                    {turn.rawText.length} chars
                  </span>
                </div>
              </div>

              <div className="whitespace-pre-wrap break-words px-5 pb-6 pt-7 font-mono text-[13px] leading-7 text-ink-secondary">
                {segments.map((segment, index) => {
                  if (segment.type === "plain" || !segment.span) {
                    return <span key={`plain-${index}`}>{segment.text}</span>;
                  }

                  const { span } = segment;
                  const markClass = getMarkClasses(
                    span.status,
                    span.isActive,
                    span.isHovered,
                  );

                  return (
                    <mark
                      key={`${span.key}-${span.isActive ? scrollSignal : 0}`}
                      ref={(node) => {
                        if (!span.itemId) return;
                        if (node) {
                          markRefs.current.set(span.itemId, node);
                        } else {
                          markRefs.current.delete(span.itemId);
                        }
                      }}
                      role={span.itemId ? "button" : undefined}
                      tabIndex={span.itemId ? 0 : undefined}
                      aria-label={
                        span.itemId
                          ? `Inspect ${span.status} evidence: ${span.title} (chars ${span.startOffset} to ${span.endOffset})`
                          : undefined
                      }
                      title={`${span.title} (chars ${span.startOffset}–${span.endOffset})`}
                      onClick={() => {
                        if (span.itemId) {
                          onSelectItemFromSource(span.itemId);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (
                          span.itemId &&
                          (event.key === "Enter" || event.key === " ")
                        ) {
                          event.preventDefault();
                          onSelectItemFromSource(span.itemId);
                        }
                      }}
                      className={markClass}
                    >
                      {segment.text}
                      {span.isActive && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -top-6 left-1/2 z-20 max-w-[calc(100vw-3rem)] -translate-x-1/2 whitespace-nowrap rounded-md bg-obsidian px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-white shadow-md"
                        >
                          chars {span.startOffset}–{span.endOffset}
                        </span>
                      )}
                    </mark>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 font-mono text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-emerald-400 bg-emerald-100" />
            Confirmed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-amber-400 bg-amber-100" />
            Unclear / Smell
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-red-400 bg-red-100" />
            Conflict
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-indigo-400 bg-indigo-100" />
            Excluded
          </span>
        </div>

        <button
          type="button"
          onClick={onJumpToClarificationLoop}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink-primary shadow-2xs transition-colors hover:border-obsidian hover:bg-obsidian hover:text-white"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
          + Paste Client Reply
        </button>
      </div>
    </aside>
  );
}

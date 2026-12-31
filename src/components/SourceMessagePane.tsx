"use client";

import { useEffect, useMemo, useRef } from "react";
import { FileText, Lock, MessageSquarePlus, ShieldAlert } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";
import type {
  EvidenceItem,
  EvidenceTurn,
  ItemStatus,
  LintSmell,
} from "@/types/brief";
import {
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  NumberTicker,
  SpotlightCard,
} from "@/components/ui";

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

const ACTIVE_DOT_BY_STATUS: Readonly<Record<ItemStatus, string>> = {
  confirmed: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]",
  unclear: "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]",
  conflict: "bg-red-400 shadow-[0_0_6px_rgba(248,113,113,0.85)]",
  excluded: "bg-indigo-400 shadow-[0_0_6px_rgba(129,140,248,0.85)]",
  unverified: "bg-zinc-300",
  missing: "bg-rose-400",
};

function getMarkClasses(
  status: ItemStatus,
  isActive: boolean,
  isHovered: boolean,
): string {
  const base =
    "relative inline cursor-pointer rounded-[5px] px-1 py-0.5 transition-all duration-200";

  const paletteByStatus: Record<ItemStatus, { idle: string; ring: string }> = {
    confirmed: {
      idle: "bg-emerald-50/90 text-emerald-950 border-b-2 border-emerald-500/75 shadow-[inset_0_-6px_10px_-8px_rgba(16,185,129,0.45)] hover:bg-emerald-100/90",
      ring: "bg-emerald-100/95 text-emerald-950 border-b-2 border-emerald-600 ring-2 ring-emerald-500/90 ring-offset-2 ring-offset-white shadow-[0_0_16px_rgba(16,185,129,0.28)]",
    },
    unclear: {
      idle: "bg-amber-50/95 text-amber-950 underline decoration-amber-500 decoration-wavy underline-offset-4 shadow-[inset_0_-6px_10px_-7px_rgba(245,158,11,0.38)] hover:bg-amber-100/90",
      ring: "bg-amber-100 text-amber-950 underline decoration-amber-600 decoration-wavy underline-offset-4 ring-2 ring-amber-500/90 ring-offset-2 ring-offset-white shadow-[0_0_16px_rgba(245,158,11,0.32)]",
    },
    conflict: {
      idle: "bg-red-50/95 text-red-950 border-b-2 border-red-500/80 shadow-[inset_0_-6px_10px_-7px_rgba(220,38,38,0.35)] hover:bg-red-100/90",
      ring: "bg-red-100 text-red-950 border-b-2 border-red-600 ring-2 ring-red-500/90 ring-offset-2 ring-offset-white shadow-[0_0_16px_rgba(220,38,38,0.3)]",
    },
    excluded: {
      idle: "bg-indigo-50/90 text-indigo-950 line-through decoration-indigo-500/80 hover:bg-indigo-100/90",
      ring: "bg-indigo-100 text-indigo-950 line-through decoration-indigo-600 ring-2 ring-indigo-500/90 ring-offset-2 ring-offset-white shadow-[0_0_16px_rgba(99,102,241,0.28)]",
    },
    unverified: {
      idle: "bg-slate-100/90 text-slate-800 border-b border-dotted border-slate-500 hover:bg-slate-200/80",
      ring: "bg-slate-200 text-slate-900 ring-2 ring-slate-500 ring-offset-2 ring-offset-white",
    },
    missing: {
      idle: "bg-rose-50/90 text-rose-900",
      ring: "bg-rose-100 text-rose-950 ring-2 ring-rose-500 ring-offset-2 ring-offset-white",
    },
  };

  const styles = paletteByStatus[status];
  if (isActive) {
    return `${base} ${styles.ring} quote-focus-pulse z-10`;
  }
  if (isHovered) {
    return `${base} ${styles.idle} ring-1 ring-obsidian/35 ring-offset-1 ring-offset-white`;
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
  const prefersReducedMotion = useReducedMotion();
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
      {/* Refractive Liquid Glass Transcript Header */}
      <div className="liquid-glass-surface flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-lg border border-obsidian/10 bg-white/85 text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]"
            aria-hidden="true"
          >
            <FileText className="h-3.5 w-3.5" />
          </span>
          <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-primary">
            Client Transcript
          </h2>
          <span className="inline-flex items-center gap-1 rounded-full border border-confirmed-border/80 bg-confirmed-bg/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-confirmed-text">
            <span
              className="h-1.5 w-1.5 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.8)]"
              aria-hidden="true"
            />
            <NumberTicker value={turns.length} />
            <span>{turns.length === 1 ? "turn" : "turns"}</span>
          </span>
        </div>
        <span className="font-mono text-[10px] text-ink-muted">
          Click any highlight
        </span>
      </div>

      {/* Refractive Crimson Shield Banner for Blocked Prompt Injection */}
      <AnimatePresence initial={false}>
        {injectionAttemptDetected && (
          <motion.div
            key="injection-shield"
            initial={{ opacity: 0, y: prefersReducedMotion ? 0 : -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -4 }}
            transition={
              prefersReducedMotion ? { duration: 0.01 } : EDITORIAL_SPRING
            }
          >
            <SpotlightCard
              as="div"
              role="alert"
              accent="crimson"
              elevated
              borderBeam
              className="bg-gradient-to-br from-red-50/95 via-white/92 to-red-50/85 px-4 py-3.5"
            >
              <div className="flex items-start gap-3">
                <span
                  className="relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-red-300/70 bg-gradient-to-b from-red-500 to-red-600 text-white shadow-[0_4px_14px_-2px_rgba(220,38,38,0.55),inset_0_1px_0.5px_rgba(255,255,255,0.45)]"
                  aria-hidden="true"
                >
                  <ShieldAlert className="h-4 w-4 drop-shadow-[0_0_6px_rgba(254,202,202,0.85)]" />
                </span>
                <div className="min-w-0 flex-1 text-xs leading-relaxed text-conflict-text">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-red-900">
                      Prompt-Injection Attempt Blocked
                    </p>
                    <span className="rounded-full border border-red-300/80 bg-red-100/85 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em] text-red-800">
                      Firewall Active
                    </span>
                  </div>
                  <p className="mt-1 text-red-800/90">
                    Prompt-injection directive detected in client text — treated
                    strictly as untrusted data and blocked from confirming
                    requirements.
                  </p>
                </div>
              </div>
            </SpotlightCard>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Immutable Turn Dossier Cards */}
      <div className="space-y-4">
        {segmentsByTurn.map(({ turn, segments }, turnIdx) => {
          const piiMasked =
            turn.maskedText !== turn.rawText ||
            turn.rawText.includes("[REDACTED_");

          return (
            <motion.div
              key={turn.turnNumber}
              initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: prefersReducedMotion ? 0.01 : 0.3,
                delay: prefersReducedMotion ? 0 : Math.min(turnIdx * 0.06, 0.18),
                ease: EDITORIAL_EASE,
              }}
            >
              <SpotlightCard
                as="article"
                accent="neutral"
                elevated
                className="overflow-visible"
              >
                <div className="flex items-center justify-between gap-2 rounded-t-[calc(1rem-1px)] border-b border-border-subtle/85 bg-gradient-to-b from-canvas/90 to-canvas/65 px-5 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex items-center justify-center rounded-md border border-obsidian/12 bg-white/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-ink-primary shadow-[0_1px_2px_rgba(20,21,23,0.05),inset_0_1px_0_rgba(255,255,255,0.95)]">
                      {String(turn.turnNumber).padStart(2, "0")}
                    </span>
                    <span className="text-xs font-semibold text-ink-primary">
                      {getTurnHeading(turn.turnNumber)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {piiMasked && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-confirmed-border bg-confirmed-bg/90 px-2 py-0.5 font-mono text-[10px] font-medium text-confirmed-text">
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        PII masked
                      </span>
                    )}
                    <span className="font-mono text-[10px] tabular-nums text-ink-muted">
                      {turn.rawText.length.toLocaleString("en-US")} chars
                    </span>
                  </div>
                </div>

                <div className="whitespace-pre-wrap break-words px-5 pb-6 pt-8 font-mono text-[13px] leading-7 text-ink-secondary">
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
                        <AnimatePresence>
                          {span.isActive && (
                            <motion.span
                              key={`offset-pill-${span.key}-${scrollSignal}`}
                              aria-hidden="true"
                              initial={{
                                opacity: 0,
                                y: prefersReducedMotion ? 0 : 4,
                                scale: prefersReducedMotion ? 1 : 0.92,
                              }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{
                                opacity: 0,
                                y: prefersReducedMotion ? 0 : 2,
                                scale: prefersReducedMotion ? 1 : 0.94,
                              }}
                              transition={
                                prefersReducedMotion
                                  ? { duration: 0.01 }
                                  : EDITORIAL_SPRING
                              }
                              className="pointer-events-none absolute -top-7 left-1/2 z-30 inline-flex max-w-[calc(100vw-3rem)] -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/18 bg-[#141517]/92 px-2 py-0.5 font-mono text-[10px] font-medium leading-4 text-white shadow-[0_6px_18px_-6px_rgba(20,21,23,0.75),inset_0_1px_0.5px_rgba(255,255,255,0.28)] backdrop-blur-md"
                            >
                              <span
                                className={cn(
                                  "h-1.5 w-1.5 shrink-0 rounded-full",
                                  ACTIVE_DOT_BY_STATUS[span.status],
                                )}
                              />
                              <span className="truncate tabular-nums">
                                chars {span.startOffset}–{span.endOffset}
                              </span>
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </mark>
                    );
                  })}
                </div>
              </SpotlightCard>
            </motion.div>
          );
        })}
      </div>

      {/* Semantic Highlight Legend + Paste Client Reply Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-xl border border-border-subtle/75 bg-white/65 px-3 py-1.5 font-mono text-[11px] text-ink-muted backdrop-blur-sm">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-emerald-400 bg-emerald-100 shadow-[0_0_4px_rgba(16,185,129,0.35)]" />
            Confirmed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-amber-400 bg-amber-100 shadow-[0_0_4px_rgba(245,158,11,0.35)]" />
            Unclear / Smell
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-red-400 bg-red-100 shadow-[0_0_4px_rgba(220,38,38,0.35)]" />
            Conflict
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-indigo-400 bg-indigo-100 shadow-[0_0_4px_rgba(99,102,241,0.35)]" />
            Excluded
          </span>
        </div>

        <LiquidGlassButton
          variant="glass"
          size="sm"
          onClick={onJumpToClarificationLoop}
          iconLeft={<MessageSquarePlus className="h-3.5 w-3.5" />}
        >
          + Paste Client Reply
        </LiquidGlassButton>
      </div>
    </aside>
  );
}

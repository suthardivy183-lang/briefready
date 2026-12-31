"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Cpu,
  FileCheck2,
  FileJson,
  History,
  Lock,
  MessageSquareQuote,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { downloadAuditCertificate } from "@/lib/auditProof";
import type { PendingFieldConflicts } from "@/lib/briefEditSync";
import { cn } from "@/lib/cn";
import type {
  BriefAnalysisResponse,
  DecisionDebt,
  EvidenceItem,
} from "@/types/brief";
import { BrandMark } from "@/components/BrandMark";
import {
  DraftBriefTab,
  type EditableScalarBriefKey,
} from "@/components/DraftBriefTab";
import {
  EvidenceLedgerTab,
  type LedgerFilter,
} from "@/components/EvidenceLedgerTab";
import { QuestionsTab } from "@/components/QuestionsTab";
import { SourceMessagePane } from "@/components/SourceMessagePane";
import { StateDiffBanner } from "@/components/StateDiffBanner";
import {
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  NumberTicker,
  SlidingGlassTabs,
  type LiquidGlassButtonVariant,
  type SlidingGlassTabItem,
} from "@/components/ui";

type WorkspaceTab = "ledger" | "questions" | "brief";

interface WorkspaceViewProps {
  analysis: BriefAnalysisResponse;
  previousDecisionDebt: DecisionDebt | null;
  previousItems: readonly EvidenceItem[];
  humanEditedIds: ReadonlySet<string>;
  editedBriefFields: ReadonlySet<string>;
  manuallyConfirmedFields: ReadonlySet<string>;
  pendingFieldConflicts: PendingFieldConflicts;
  isSubmittingFollowUp: boolean;
  isRetryingLiveAi: boolean;
  followUpError: string | null;
  onReset: () => void;
  onClearLocalData: () => void;
  onRetryLiveAi: () => void;
  onUpdateItem: (itemId: string, updates: Partial<EvidenceItem>) => void;
  onUpdateBriefField: (
    key: EditableScalarBriefKey,
    value: string,
    wasPreviouslyTbc: boolean,
  ) => void;
  onResolveFieldConflict: (
    key: EditableScalarBriefKey,
    action: "apply_client" | "keep_mine",
  ) => void;
  onUpdateConstraints: (constraints: string[]) => void;
  onUpdateExclusions: (exclusions: string[]) => void;
  onToggleChecklistItem: (id: string) => void;
  onUpdateChecklistTask: (id: string, task: string) => void;
  onDeleteChecklistItem: (id: string) => void;
  onAddChecklistItem: (task: string) => void;
  onUpdateQuestionText: (questionId: string, nextText: string) => void;
  onSubmitFollowUp: (replyText: string) => void;
  historyCount?: number;
  onOpenHistory?: () => void;
}

export function WorkspaceView({
  analysis,
  previousDecisionDebt,
  previousItems,
  humanEditedIds,
  editedBriefFields,
  manuallyConfirmedFields,
  pendingFieldConflicts,
  isSubmittingFollowUp,
  isRetryingLiveAi,
  followUpError,
  onReset,
  onClearLocalData,
  onRetryLiveAi,
  onUpdateItem,
  onUpdateBriefField,
  onResolveFieldConflict,
  onUpdateConstraints,
  onUpdateExclusions,
  onToggleChecklistItem,
  onUpdateChecklistTask,
  onDeleteChecklistItem,
  onAddChecklistItem,
  onUpdateQuestionText,
  onSubmitFollowUp,
  historyCount,
  onOpenHistory,
}: WorkspaceViewProps) {
  const prefersReducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("ledger");
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>("all");
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [syncOrigin, setSyncOrigin] = useState<"ledger" | "source" | null>(
    null,
  );
  const [scrollSignal, setScrollSignal] = useState(0);
  const [focusClarificationSignal, setFocusClarificationSignal] = useState(0);
  const [dismissedDiffTurn, setDismissedDiffTurn] = useState<number | null>(
    null,
  );
  const [isAuditPopoverOpen, setIsAuditPopoverOpen] = useState(false);

  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isAuditPopoverOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setIsAuditPopoverOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsAuditPopoverOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAuditPopoverOpen]);

  const verifiedConfirmedCount = useMemo(
    () =>
      analysis.items.filter(
        (item) => item.status === "confirmed" && item.verifiedExactMatch,
      ).length,
    [analysis.items],
  );

  const totalConfirmedCount = useMemo(
    () => analysis.items.filter((item) => item.status === "confirmed").length,
    [analysis.items],
  );

  const needsAttentionCount = useMemo(
    () =>
      analysis.items.filter(
        (item) =>
          item.status === "missing" ||
          item.status === "unclear" ||
          item.status === "conflict" ||
          item.status === "unverified",
      ).length,
    [analysis.items],
  );

  const readinessGate = useMemo<{
    icon: typeof ShieldAlert;
    variant: LiquidGlassButtonVariant;
    count: number | null;
    prefixText: string;
    suffixText: string;
    targetTab: WorkspaceTab;
    tooltip: string;
  }>(() => {
    const { readinessStatus, estimationBlockers, implementationBlockers } =
      analysis.decisionDebt;

    if (readinessStatus === "BLOCKED_FOR_ESTIMATION") {
      return {
        icon: ShieldAlert,
        variant: "crimson",
        count: estimationBlockers,
        prefixText: "",
        suffixText: ` ${estimationBlockers === 1 ? "detail" : "details"} needed before quoting`,
        targetTab: "questions",
        tooltip: "Jump to client follow-up questions to clear estimation blockers",
      };
    }

    if (readinessStatus === "READY_FOR_INDICATIVE_ESTIMATE") {
      return {
        icon: AlertTriangle,
        variant: "amber",
        count: implementationBlockers,
        prefixText: "Ready for ballpark · ",
        suffixText: ` ${implementationBlockers === 1 ? "detail" : "details"} left`,
        targetTab: "questions",
        tooltip: "Jump to remaining pre-kickoff clarifications",
      };
    }

    return {
      icon: CheckCircle2,
      variant: "emerald",
      count: null,
      prefixText: "Ready to quote & start",
      suffixText: "",
      targetTab: "brief",
      tooltip: "All blockers cleared — open the verified Draft Brief",
    };
  }, [analysis.decisionDebt]);

  const workspaceTabs = useMemo<ReadonlyArray<SlidingGlassTabItem<WorkspaceTab>>>(
    () => [
      {
        id: "ledger",
        prefix: "01",
        label: "Review",
        icon: <FileCheck2 className="h-3.5 w-3.5" />,
        badge:
          needsAttentionCount > 0 ? (
            <NumberTicker value={needsAttentionCount} />
          ) : (
            <span aria-label="All clear" title="All clear">
              ✓
            </span>
          ),
        badgeTone:
          needsAttentionCount === 0
            ? "emerald"
            : analysis.decisionDebt.estimationBlockers > 0
              ? "crimson"
              : "amber",
      },
      {
        id: "questions",
        prefix: "02",
        label: "Ask Client",
        icon: <MessageSquareQuote className="h-3.5 w-3.5" />,
        badge: <NumberTicker value={Math.min(5, analysis.questions.length)} />,
        badgeTone: analysis.questions.length === 0 ? "emerald" : "neutral",
      },
      {
        id: "brief",
        prefix: "03",
        label: "Draft Brief",
        icon: <ClipboardList className="h-3.5 w-3.5" />,
      },
    ],
    [
      needsAttentionCount,
      analysis.decisionDebt.estimationBlockers,
      analysis.questions.length,
    ],
  );

  const handleSelectItemFromLedger = (itemId: string) => {
    setActiveItemId(itemId);
    setSyncOrigin("ledger");
    setScrollSignal((prev) => prev + 1);
  };

  const handleSelectItemFromSource = (itemId: string) => {
    const targetItem = analysis.items.find((item) => item.id === itemId);
    setActiveTab("ledger");
    if (
      targetItem &&
      ledgerFilter !== "all" &&
      ledgerFilter !== targetItem.status
    ) {
      setLedgerFilter("all");
    }
    setActiveItemId(itemId);
    setSyncOrigin("source");
    setScrollSignal((prev) => prev + 1);
  };

  const handleJumpToClarificationLoop = () => {
    setActiveTab("questions");
    setFocusClarificationSignal((prev) => prev + 1);
  };

  const handleSelectItemFromDiff = (itemId: string) => {
    setActiveTab("ledger");
    setLedgerFilter("all");
    setActiveItemId(itemId);
    setSyncOrigin("ledger");
    setScrollSignal((prev) => prev + 1);
  };

  const showStateDiffBanner =
    analysis.turns.length >= 2 && dismissedDiffTurn !== analysis.turns.length;

  const telemetry = analysis.pipelineTelemetry;
  const telemetryBars = useMemo(() => {
    if (!telemetry) return [];
    const denominator = Math.max(
      1,
      telemetry.totalMs,
      telemetry.gate1Ms + telemetry.passAMs + telemetry.gate3Ms + telemetry.passBMs,
    );
    const toWidthPct = (ms: number) =>
      ms <= 0 ? 4 : Math.max(6, Math.min(100, Math.round((ms / denominator) * 100)));

    return [
      {
        label: "Gate 1",
        caption: "PII & Lint",
        ms: telemetry.gate1Ms,
        widthPct: toWidthPct(telemetry.gate1Ms),
        barClass: "from-emerald-500 to-emerald-400",
      },
      {
        label: "Pass A",
        caption: "Extract",
        ms: telemetry.passAMs,
        widthPct: toWidthPct(telemetry.passAMs),
        barClass: "from-[#272A30] to-[#4B505B]",
      },
      {
        label: "Gate 3",
        caption: "VerityGate",
        ms: telemetry.gate3Ms,
        widthPct: toWidthPct(telemetry.gate3Ms),
        barClass: "from-amber-500 to-amber-400",
      },
      {
        label: "Pass B",
        caption: "Entailment",
        ms: telemetry.passBMs,
        widthPct: toWidthPct(telemetry.passBMs),
        barClass: "from-indigo-500 to-indigo-400",
      },
    ];
  }, [telemetry]);

  const ReadinessIcon = readinessGate.icon;
  const activeTabLabel =
    activeTab === "ledger"
      ? "Review evidence ledger"
      : activeTab === "questions"
        ? "Ask client follow-up questions"
        : "Draft project brief";

  return (
    <div className="workspace-backdrop relative flex min-h-screen flex-col">
      {/* Archival paper micro-grain overlay */}
      <div
        className="editorial-grain pointer-events-none fixed inset-0 z-0"
        aria-hidden="true"
      />

      {/* Refractive Liquid Glass Floating Top Bar */}
      <header className="liquid-glass-topbar no-print">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <BrandMark />

            <span
              className="hidden h-5 w-px bg-border-strong/60 sm:inline-block"
              aria-hidden="true"
            />

            <LiquidGlassButton
              variant="glass"
              size="sm"
              onClick={onReset}
              iconLeft={<RotateCcw className="h-3.5 w-3.5" />}
            >
              New Message
            </LiquidGlassButton>

            {onOpenHistory && (historyCount ?? 0) > 0 ? (
              <LiquidGlassButton
                variant="glass"
                size="sm"
                onClick={onOpenHistory}
                iconLeft={<History className="h-3.5 w-3.5" />}
                title="Open saved local briefs"
              >
                <span>Briefs</span>
                <span className="inline-flex min-w-4.5 items-center justify-center rounded-full border border-obsidian/12 bg-canvas/90 px-1.5 font-mono text-[10px] font-semibold text-ink-primary">
                  <NumberTicker value={historyCount ?? 0} />
                </span>
              </LiquidGlassButton>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Luminous Readiness Gate Pill */}
            <LiquidGlassButton
              variant={readinessGate.variant}
              size="sm"
              title={readinessGate.tooltip}
              onClick={() => setActiveTab(readinessGate.targetTab)}
              iconLeft={<ReadinessIcon className="h-3.5 w-3.5" />}
              className="rounded-full font-semibold"
            >
              <span className="inline-flex items-baseline">
                {readinessGate.prefixText}
                {readinessGate.count !== null ? (
                  <NumberTicker
                    value={readinessGate.count}
                    className="font-mono font-bold"
                  />
                ) : null}
                {readinessGate.suffixText}
              </span>
            </LiquidGlassButton>

            {/* Zero-Assumption Audit Pill + Spring Frosted-Glass Popover */}
            <div className="relative" ref={popoverRef}>
              <LiquidGlassButton
                variant="glass"
                size="sm"
                active={isAuditPopoverOpen}
                aria-expanded={isAuditPopoverOpen}
                aria-haspopup="dialog"
                onClick={() => setIsAuditPopoverOpen((prev) => !prev)}
                iconLeft={
                  <ShieldCheck className="h-3.5 w-3.5 text-confirmed-text" />
                }
                className="rounded-full"
              >
                {totalConfirmedCount > 0 ? (
                  <span className="inline-flex items-baseline gap-0.5">
                    <NumberTicker
                      value={verifiedConfirmedCount}
                      className="font-mono font-semibold text-confirmed-text"
                    />
                    <span className="font-mono text-ink-muted">/</span>
                    <NumberTicker
                      value={totalConfirmedCount}
                      className="font-mono font-semibold text-ink-primary"
                    />
                    <span className="ml-1">quotes verified</span>
                  </span>
                ) : (
                  <span>Audit</span>
                )}
              </LiquidGlassButton>

              <AnimatePresence>
                {isAuditPopoverOpen && (
                  <motion.div
                    role="dialog"
                    aria-label="Verification & Privacy Details"
                    initial={{
                      opacity: 0,
                      y: prefersReducedMotion ? 0 : -6,
                      scale: prefersReducedMotion ? 1 : 0.97,
                    }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{
                      opacity: 0,
                      y: prefersReducedMotion ? 0 : -4,
                      scale: prefersReducedMotion ? 1 : 0.98,
                    }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0.01 }
                        : EDITORIAL_SPRING
                    }
                    className="liquid-glass-surface fixed left-4 right-4 top-16 z-50 max-h-[calc(100vh-5.5rem)] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl bg-white/94 p-4 sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-[23rem]"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-border-subtle/80 pb-2.5">
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck
                          className="h-3.5 w-3.5 text-confirmed-text"
                          aria-hidden="true"
                        />
                        <p className="text-xs font-semibold text-ink-primary">
                          Zero-Assumption Audit
                        </p>
                      </div>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium",
                          analysis.mode === "live_ai"
                            ? "border-confirmed-border bg-confirmed-bg/85 text-confirmed-text"
                            : "border-unclear-border bg-unclear-bg/85 text-unclear-text",
                        )}
                      >
                        <span
                          className={cn(
                            "h-1.5 w-1.5 rounded-full",
                            analysis.mode === "live_ai"
                              ? "bg-emerald-500"
                              : "bg-amber-500",
                          )}
                          aria-hidden="true"
                        />
                        {analysis.mode === "live_ai"
                          ? "Live AI Verified"
                          : "Offline Local Mode"}
                      </span>
                    </div>

                    <div className="mt-3 space-y-2.5 text-xs">
                      {/* Pass A */}
                      <div className="rounded-xl border border-border-subtle/80 bg-canvas/70 px-3 py-2">
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-muted">
                          Pass A · Extraction &amp; Lint
                        </p>
                        <dl className="mt-1.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <dt className="text-ink-secondary">
                              Confirmed Requirements
                            </dt>
                            <dd className="font-mono font-semibold text-ink-primary">
                              <NumberTicker value={totalConfirmedCount} />
                            </dd>
                          </div>
                          <div className="flex items-center justify-between">
                            <dt className="text-ink-secondary">
                              Vague Phrases Flagged
                            </dt>
                            <dd className="font-mono font-semibold text-unclear-text">
                              <NumberTicker value={analysis.lintSmells.length} />
                            </dd>
                          </div>
                        </dl>
                      </div>

                      {/* Gate 3 */}
                      <div className="rounded-xl border border-border-subtle/80 bg-canvas/70 px-3 py-2">
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-muted">
                          Gate 3 · Verbatim Grounding
                        </p>
                        <dl className="mt-1.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <dt className="text-ink-secondary">
                              Exact Source Quotes Matched
                            </dt>
                            <dd className="font-mono font-semibold text-confirmed-text">
                              <NumberTicker
                                value={analysis.auditMetrics.verifiedQuotes}
                              />
                            </dd>
                          </div>
                          <div className="flex items-center justify-between">
                            <dt className="text-ink-secondary">
                              Prompt Injection Guard
                            </dt>
                            <dd
                              className={cn(
                                "font-mono font-semibold",
                                analysis.auditMetrics.injectionAttemptDetected
                                  ? "text-conflict-text"
                                  : "text-confirmed-text",
                              )}
                            >
                              {analysis.auditMetrics.injectionAttemptDetected
                                ? "Blocked"
                                : "Clean"}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      {/* Pass B */}
                      <div className="rounded-xl border border-border-subtle/80 bg-canvas/70 px-3 py-2">
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-muted">
                          Pass B · Entailment Firewall
                        </p>
                        <dl className="mt-1.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <dt className="text-ink-secondary">
                              Unbacked Claims Blocked
                            </dt>
                            <dd className="font-mono font-semibold text-unclear-text">
                              <NumberTicker
                                value={analysis.auditMetrics.downgradedCount}
                              />
                            </dd>
                          </div>
                          <div className="flex items-center justify-between">
                            <dt className="text-ink-secondary">
                              Decision Debt Remaining
                            </dt>
                            <dd className="font-mono font-semibold text-ink-primary">
                              <NumberTicker
                                value={analysis.decisionDebt.totalDebtPoints}
                                suffix=" pts"
                              />
                            </dd>
                          </div>
                        </dl>
                      </div>

                      {/* Four-Gate Timing Breakdown */}
                      {telemetry ? (
                        <div className="rounded-xl border border-border-subtle/80 bg-canvas/70 px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-muted">
                              Four-Gate Timing
                            </p>
                            <span
                              title={`Extract: ${telemetry.extractModel} · Verify: ${telemetry.verifyModel}`}
                              className="max-w-[11rem] truncate rounded-full border border-obsidian/10 bg-white/90 px-2 py-0.5 font-mono text-[9.5px] font-medium text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]"
                            >
                              {telemetry.extractModel}
                            </span>
                          </div>

                          <div className="mt-2 space-y-1.5">
                            {telemetryBars.map((gate) => (
                              <div
                                key={gate.label}
                                className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-2"
                              >
                                <span className="font-mono text-[10px] font-medium text-ink-secondary">
                                  {gate.label}
                                </span>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-obsidian/8 shadow-[inset_0_1px_2px_rgba(20,21,23,0.08)]">
                                  <div
                                    className={cn(
                                      "h-full rounded-full bg-gradient-to-r transition-[width] duration-300",
                                      gate.barClass,
                                    )}
                                    style={{ width: `${gate.widthPct}%` }}
                                    title={`${gate.label} (${gate.caption}): ${gate.ms} ms`}
                                  />
                                </div>
                                <span className="text-right font-mono text-[10px] font-semibold tabular-nums text-ink-primary">
                                  {gate.ms} ms
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="mt-2 flex items-center justify-between border-t border-border-subtle/75 pt-1.5">
                            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-secondary">
                              Total
                            </span>
                            <span className="font-mono text-[11px] font-bold tabular-nums text-confirmed-text">
                              {telemetry.totalMs} ms
                            </span>
                          </div>
                        </div>
                      ) : null}
                    </div>

                    {analysis.mode === "deterministic_fallback" && (
                      <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-canvas/85 px-3 py-2 text-[11px] text-ink-secondary">
                        <span className="inline-flex items-center gap-1.5">
                          <Cpu
                            className="h-3.5 w-3.5 text-ink-muted"
                            aria-hidden="true"
                          />
                          Running offline rules
                        </span>
                        <LiquidGlassButton
                          variant="glass"
                          size="xs"
                          loading={isRetryingLiveAi}
                          onClick={onRetryLiveAi}
                          iconLeft={<RefreshCw className="h-3 w-3" />}
                        >
                          Retry AI
                        </LiquidGlassButton>
                      </div>
                    )}

                    <div className="mt-3 space-y-2 border-t border-border-subtle/80 pt-3">
                      <LiquidGlassButton
                        variant="glass"
                        size="xs"
                        fullWidth
                        onClick={() => downloadAuditCertificate(analysis)}
                        iconLeft={
                          <FileJson className="h-3.5 w-3.5 text-confirmed-text" />
                        }
                      >
                        Download Audit Proof (.json)
                      </LiquidGlassButton>

                      <LiquidGlassButton
                        variant="glass"
                        size="sm"
                        fullWidth
                        onClick={() => {
                          setIsAuditPopoverOpen(false);
                          onClearLocalData();
                        }}
                        iconLeft={<Trash2 className="h-3.5 w-3.5" />}
                        className="text-ink-secondary hover:border-conflict-border hover:text-conflict-text"
                      >
                        Clear Local Browser Data
                      </LiquidGlassButton>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <LiquidGlassButton
              variant="glass"
              size="sm"
              onClick={onClearLocalData}
              iconLeft={<Trash2 className="h-3.5 w-3.5" />}
              className="hidden text-ink-secondary hover:border-conflict-border hover:text-conflict-text md:inline-flex"
            >
              Clear Local Data
            </LiquidGlassButton>
          </div>
        </div>

        {/* Subtle bottom specular refraction hairline */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-white/95 to-transparent"
        />
      </header>

      <main className="relative z-10 mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 sm:px-6 lg:py-7 print:max-w-none print:p-0">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-7 print:block">
          {/* Left Pane (5 cols): Sticky Client Transcript */}
          <div className="no-print lg:col-span-5 lg:sticky lg:top-20 lg:self-start">
            <SourceMessagePane
              turns={analysis.turns}
              items={analysis.items}
              lintSmells={analysis.lintSmells}
              injectionAttemptDetected={
                analysis.auditMetrics.injectionAttemptDetected
              }
              activeItemId={activeItemId}
              hoveredItemId={hoveredItemId}
              syncOrigin={syncOrigin}
              scrollSignal={scrollSignal}
              onSelectItemFromSource={handleSelectItemFromSource}
              onJumpToClarificationLoop={handleJumpToClarificationLoop}
            />
          </div>

          {/* Right Pane (7 cols): Natural 1-2-3 Freelancer Tabs */}
          <section className="space-y-5 lg:col-span-7 print:col-span-12 print:space-y-0">
            <div className="no-print space-y-5">
              <AnimatePresence initial={false}>
                {showStateDiffBanner && (
                  <StateDiffBanner
                    key={`state-diff-turn-${analysis.turns.length}`}
                    turnCount={analysis.turns.length}
                    stateTransitions={analysis.stateTransitions}
                    previousItems={previousItems}
                    currentItems={analysis.items}
                    previousDecisionDebt={previousDecisionDebt}
                    currentDecisionDebt={analysis.decisionDebt}
                    onDismiss={() => setDismissedDiffTurn(analysis.turns.length)}
                    onSelectItem={handleSelectItemFromDiff}
                  />
                )}
              </AnimatePresence>

              <SlidingGlassTabs
                items={workspaceTabs}
                value={activeTab}
                onChange={setActiveTab}
                layoutId="workspace-main-tabs"
                ariaLabel="Workspace sections"
                variant="dock"
                className="grid w-full grid-cols-1 gap-1 sm:grid-cols-3 [&>button]:w-full [&>button]:justify-center"
              />
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeTab}
                id={`panel-${activeTab}`}
                role="tabpanel"
                aria-label={activeTabLabel}
                initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -4 }}
                transition={{
                  duration: prefersReducedMotion ? 0.01 : 0.18,
                  ease: EDITORIAL_EASE,
                }}
              >
                {activeTab === "ledger" && (
                  <EvidenceLedgerTab
                    items={analysis.items}
                    lintSmells={analysis.lintSmells}
                    decisionDebt={analysis.decisionDebt}
                    humanEditedIds={humanEditedIds}
                    activeItemId={activeItemId}
                    syncOrigin={syncOrigin}
                    scrollSignal={scrollSignal}
                    activeFilter={ledgerFilter}
                    onFilterChange={setLedgerFilter}
                    onSelectItemFromLedger={handleSelectItemFromLedger}
                    onHoverItem={setHoveredItemId}
                    onUpdateItem={onUpdateItem}
                    onGoToQuestions={() => setActiveTab("questions")}
                    onGoToBrief={() => setActiveTab("brief")}
                  />
                )}

                {activeTab === "questions" && (
                  <QuestionsTab
                    turns={analysis.turns}
                    questions={analysis.questions}
                    items={analysis.items}
                    isSubmittingFollowUp={isSubmittingFollowUp}
                    followUpError={followUpError}
                    focusClarificationSignal={focusClarificationSignal}
                    onUpdateQuestionText={onUpdateQuestionText}
                    onSubmitFollowUp={onSubmitFollowUp}
                  />
                )}

                {activeTab === "brief" && (
                  <DraftBriefTab
                    draftBrief={analysis.draftBrief}
                    items={analysis.items}
                    checklist={analysis.checklist}
                    decisionDebt={analysis.decisionDebt}
                    manuallyConfirmedFields={manuallyConfirmedFields}
                    editedBriefFields={editedBriefFields}
                    pendingFieldConflicts={pendingFieldConflicts}
                    onUpdateBriefField={onUpdateBriefField}
                    onResolveFieldConflict={onResolveFieldConflict}
                    onUpdateConstraints={onUpdateConstraints}
                    onUpdateExclusions={onUpdateExclusions}
                    onToggleChecklistItem={onToggleChecklistItem}
                    onUpdateChecklistTask={onUpdateChecklistTask}
                    onDeleteChecklistItem={onDeleteChecklistItem}
                    onAddChecklistItem={onAddChecklistItem}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </section>
        </div>
      </main>

      {/* Quiet Archival Privacy Footer */}
      <footer className="no-print relative z-10 border-t border-border-subtle/80 bg-canvas/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-ink-muted sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            <Lock
              className="h-3.5 w-3.5 text-confirmed-text"
              aria-hidden="true"
            />
            Auto-saved locally in your browser · No account or database
          </span>
          <LiquidGlassButton
            variant="ghost"
            size="xs"
            onClick={onClearLocalData}
            iconLeft={<Trash2 className="h-3.5 w-3.5" />}
            className="text-ink-muted hover:border-conflict-border hover:text-conflict-text"
          >
            Clear Local Data
          </LiquidGlassButton>
        </div>
      </footer>
    </div>
  );
}

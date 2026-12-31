"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Cpu,
  FileCheck2,
  Loader2,
  Lock,
  MessageSquareQuote,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { PendingFieldConflicts } from "@/lib/briefEditSync";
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
}: WorkspaceViewProps) {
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

  const readinessPill = useMemo(() => {
    const { readinessStatus, estimationBlockers, implementationBlockers } =
      analysis.decisionDebt;

    if (readinessStatus === "BLOCKED_FOR_ESTIMATION") {
      return {
        icon: ShieldAlert,
        label: `${estimationBlockers} ${estimationBlockers === 1 ? "detail" : "details"} needed before quoting`,
        className:
          "border-conflict-border bg-conflict-bg text-conflict-text",
      };
    }

    if (readinessStatus === "READY_FOR_INDICATIVE_ESTIMATE") {
      return {
        icon: AlertTriangle,
        label: `Ready for ballpark · ${implementationBlockers} ${implementationBlockers === 1 ? "detail" : "details"} left`,
        className:
          "border-unclear-border bg-unclear-bg text-unclear-text",
      };
    }

    return {
      icon: CheckCircle2,
      label: "Ready to quote & start",
      className:
        "border-confirmed-border bg-confirmed-bg text-confirmed-text",
    };
  }, [analysis.decisionDebt]);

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

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentTab: WorkspaceTab,
  ) => {
    const order: WorkspaceTab[] = ["ledger", "questions", "brief"];
    const idx = order.indexOf(currentTab);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveTab(order[(idx + 1) % order.length]!);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveTab(order[(idx - 1 + order.length) % order.length]!);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveTab("ledger");
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveTab("brief");
    }
  };

  const showStateDiffBanner =
    analysis.turns.length >= 2 && dismissedDiffTurn !== analysis.turns.length;

  const ReadinessIcon = readinessPill.icon;

  return (
    <div className="workspace-backdrop flex min-h-screen flex-col">
      {/* Editorial Glassmorphic Top Audit Bar */}
      <header className="editorial-topbar sticky top-0 z-40 border-b border-border-subtle bg-[#faf9f5]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandMark />

            <span
              className="hidden h-5 w-px bg-border-subtle sm:inline-block"
              aria-hidden="true"
            />

            <button
              type="button"
              onClick={onReset}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              New Message
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Single Clear Readiness Pill */}
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${readinessPill.className}`}
            >
              <ReadinessIcon
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{readinessPill.label}</span>
            </span>

            {/* Quiet Verification & Safety Popover */}
            <div className="relative" ref={popoverRef}>
              <button
                type="button"
                aria-expanded={isAuditPopoverOpen}
                aria-haspopup="dialog"
                onClick={() => setIsAuditPopoverOpen((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 py-1 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary"
              >
                <ShieldCheck
                  className="h-3.5 w-3.5 shrink-0 text-confirmed-text"
                  aria-hidden="true"
                />
                <span>
                  {totalConfirmedCount > 0
                    ? `${verifiedConfirmedCount}/${totalConfirmedCount} quotes verified`
                    : "Audit"}
                </span>
              </button>

              {isAuditPopoverOpen && (
                <div
                  role="dialog"
                  aria-label="Verification & Privacy Details"
                  className="editorial-sheet animate-editorial-in fixed left-4 right-4 top-16 z-50 max-w-[calc(100vw-2rem)] p-4 sm:absolute sm:left-auto sm:right-0 sm:top-10 sm:w-80"
                >
                  <div className="flex items-center justify-between border-b border-border-subtle pb-2.5">
                    <p className="text-xs font-semibold text-ink-primary">
                      Verification &amp; Safety Audit
                    </p>
                    <span className="font-mono text-[10px] text-ink-muted">
                      {analysis.mode === "live_ai"
                        ? "Live AI Verified"
                        : "Offline Local Mode"}
                    </span>
                  </div>

                  <dl className="mt-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <dt className="text-ink-muted">Confirmed Requirements</dt>
                      <dd className="font-mono font-semibold text-ink-primary">
                        {totalConfirmedCount}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-ink-muted">
                        Exact Source Quotes Matched
                      </dt>
                      <dd className="font-mono font-semibold text-confirmed-text">
                        {analysis.auditMetrics.verifiedQuotes}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-ink-muted">
                        Unbacked Claims Blocked
                      </dt>
                      <dd className="font-mono font-semibold text-unclear-text">
                        {analysis.auditMetrics.downgradedCount}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-ink-muted">Vague Phrases Flagged</dt>
                      <dd className="font-mono font-semibold text-unclear-text">
                        {analysis.lintSmells.length}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-ink-muted">Prompt Injection Guard</dt>
                      <dd
                        className={`font-mono font-semibold ${
                          analysis.auditMetrics.injectionAttemptDetected
                            ? "text-conflict-text"
                            : "text-confirmed-text"
                        }`}
                      >
                        {analysis.auditMetrics.injectionAttemptDetected
                          ? "Blocked"
                          : "Clean"}
                      </dd>
                    </div>
                  </dl>

                  {analysis.mode === "deterministic_fallback" && (
                    <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-2.5 py-2 text-[11px] text-ink-secondary">
                      <span className="inline-flex items-center gap-1.5">
                        <Cpu className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                        Running offline rules
                      </span>
                      <button
                        type="button"
                        disabled={isRetryingLiveAi}
                        onClick={onRetryLiveAi}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border-subtle bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-primary hover:bg-surface-subtle disabled:opacity-50"
                      >
                        {isRetryingLiveAi ? (
                          <Loader2
                            className="h-3 w-3 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        )}
                        Retry AI
                      </button>
                    </div>
                  )}

                  <div className="mt-3 border-t border-border-subtle pt-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAuditPopoverOpen(false);
                        onClearLocalData();
                      }}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:border-conflict-border hover:bg-conflict-bg hover:text-conflict-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Clear Local Browser Data
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 sm:px-6 lg:py-7">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-7">
          {/* Left Pane (5 cols): Sticky Client Transcript */}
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

          {/* Right Pane (7 cols): Natural 1-2-3 Freelancer Tabs */}
          <section className="space-y-5 lg:col-span-7">
            {showStateDiffBanner && (
              <StateDiffBanner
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

            <div
              role="tablist"
              aria-label="Workspace sections"
              className="grid grid-cols-1 gap-1.5 rounded-2xl border border-border-subtle bg-surface p-1.5 shadow-2xs sm:grid-cols-3"
            >
              <button
                id="tab-ledger"
                type="button"
                role="tab"
                aria-selected={activeTab === "ledger"}
                aria-controls="panel-ledger"
                onClick={() => setActiveTab("ledger")}
                onKeyDown={(event) => handleTabKeyDown(event, "ledger")}
                className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-all duration-150 focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
                  activeTab === "ledger"
                    ? "bg-obsidian text-white shadow-xs"
                    : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                }`}
              >
                <span
                  className={`font-mono text-[10px] ${
                    activeTab === "ledger" ? "text-emerald-400" : "text-ink-muted"
                  }`}
                >
                  01
                </span>
                <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Review</span>
                {needsAttentionCount > 0 ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                      activeTab === "ledger"
                        ? "bg-white/15 text-white"
                        : "bg-surface-subtle text-ink-muted"
                    }`}
                  >
                    {needsAttentionCount}
                  </span>
                ) : (
                  <span
                    aria-label="All clear"
                    title="All clear"
                    className={`inline-flex items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      activeTab === "ledger"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "border border-confirmed-border bg-confirmed-bg text-confirmed-text"
                    }`}
                  >
                    ✓
                  </span>
                )}
              </button>

              <button
                id="tab-questions"
                type="button"
                role="tab"
                aria-selected={activeTab === "questions"}
                aria-controls="panel-questions"
                onClick={() => setActiveTab("questions")}
                onKeyDown={(event) => handleTabKeyDown(event, "questions")}
                className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-all duration-150 focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
                  activeTab === "questions"
                    ? "bg-obsidian text-white shadow-xs"
                    : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                }`}
              >
                <span
                  className={`font-mono text-[10px] ${
                    activeTab === "questions"
                      ? "text-emerald-400"
                      : "text-ink-muted"
                  }`}
                >
                  02
                </span>
                <MessageSquareQuote className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ask Client</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                    activeTab === "questions"
                      ? "bg-white/15 text-white"
                      : "bg-surface-subtle text-ink-muted"
                  }`}
                >
                  {Math.min(5, analysis.questions.length)}
                </span>
              </button>

              <button
                id="tab-brief"
                type="button"
                role="tab"
                aria-selected={activeTab === "brief"}
                aria-controls="panel-brief"
                onClick={() => setActiveTab("brief")}
                onKeyDown={(event) => handleTabKeyDown(event, "brief")}
                className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-all duration-150 focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
                  activeTab === "brief"
                    ? "bg-obsidian text-white shadow-xs"
                    : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                }`}
              >
                <span
                  className={`font-mono text-[10px] ${
                    activeTab === "brief" ? "text-emerald-400" : "text-ink-muted"
                  }`}
                >
                  03
                </span>
                <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Draft Brief</span>
              </button>
            </div>

            {activeTab === "ledger" && (
              <div id="panel-ledger" role="tabpanel" aria-labelledby="tab-ledger">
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
              </div>
            )}

            {activeTab === "questions" && (
              <div
                id="panel-questions"
                role="tabpanel"
                aria-labelledby="tab-questions"
              >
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
              </div>
            )}

            {activeTab === "brief" && (
              <div id="panel-brief" role="tabpanel" aria-labelledby="tab-brief">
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
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Quiet Archival Privacy Footer */}
      <footer className="border-t border-border-subtle bg-canvas/90">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-ink-muted sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-confirmed-text" aria-hidden="true" />
            Auto-saved locally in your browser · No account or database
          </span>
          <button
            type="button"
            onClick={onClearLocalData}
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-muted hover:text-conflict-text"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear Local Data
          </button>
        </div>
      </footer>
    </div>
  );
}

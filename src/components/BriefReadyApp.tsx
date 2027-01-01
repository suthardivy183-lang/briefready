"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { SamplePreset } from "@/data/samples";
import {
  useBriefHistory,
  type SavedBriefEntry,
} from "@/hooks/useBriefHistory";
import {
  useBriefPersistence,
  type BriefSessionState,
} from "@/hooks/useBriefPersistence";
import {
  applyBriefFieldEdit,
  applyLedgerItemUpdate,
  reconcileHumanEditsAfterFollowUp,
} from "@/lib/briefEditSync";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import { maskSensitiveData } from "@/lib/piiMasker";
import {
  BriefAnalysisResponseSchema,
  type EvidenceItem,
} from "@/types/brief";
import { BriefHistoryDrawer } from "@/components/BriefHistoryDrawer";
import { DisclosuresModal } from "@/components/DisclosuresModal";
import type { EditableScalarBriefKey } from "@/components/DraftBriefTab";
import { IntakeView } from "@/components/IntakeView";
import { WorkspaceView } from "@/components/WorkspaceView";
import { EDITORIAL_EASE } from "@/components/ui";

function createBriefId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `brief-${crypto.randomUUID()}`;
  }
  return `brief-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function subscribeOnlineStatus(callback: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function getOnlineSnapshot(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

function getServerOnlineSnapshot(): boolean {
  return true;
}

export function BriefReadyApp() {
  const prefersReducedMotion = useReducedMotion();
  const { session, hasSavedData, updateSession, clearLocalData } =
    useBriefPersistence();
  const { entries, saveBrief, deleteBrief, clearHistory } = useBriefHistory();
  const isOnline = useSyncExternalStore(
    subscribeOnlineStatus,
    getOnlineSnapshot,
    getServerOnlineSnapshot,
  );
  const isOffline = !isOnline;

  const [activeBriefId, setActiveBriefId] = useState<string | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isDisclosuresOpen, setIsDisclosuresOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [canFallbackOffline, setCanFallbackOffline] = useState(false);
  const [isSubmittingFollowUp, setIsSubmittingFollowUp] = useState(false);
  const [isRetryingLiveAi, setIsRetryingLiveAi] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [privacyNotice, setPrivacyNotice] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  // Match restored active session to its history entry after reload so Turn 2+ updates in-place
  const resolvedActiveBriefId = useMemo(() => {
    if (activeBriefId !== null) {
      return activeBriefId;
    }
    if (!session.analysis) {
      return null;
    }
    const activeTurnOne = session.analysis.turns[0];
    if (!activeTurnOne) {
      return null;
    }
    const matched = entries.find((entry) => {
      const entryTurnOne = entry.session.analysis?.turns[0];
      return (
        entryTurnOne?.timestamp === activeTurnOne.timestamp &&
        entryTurnOne?.rawText === activeTurnOne.rawText
      );
    });
    return matched?.id ?? null;
  }, [activeBriefId, entries, session.analysis]);

  const allocateFreshBriefId = (): string => {
    if (
      activeBriefId !== null &&
      !entries.some((entry) => entry.id === activeBriefId)
    ) {
      return activeBriefId;
    }
    return createBriefId();
  };

  const updateSessionAndSaveHistory = (
    updater: (prev: BriefSessionState) => BriefSessionState,
    explicitBriefId?: string,
  ) => {
    let nextSnapshot: BriefSessionState | null = null;
    updateSession((prev) => {
      const next = updater(prev);
      nextSnapshot = next;
      return next;
    });

    const resolvedSnapshot = nextSnapshot as BriefSessionState | null;
    if (resolvedSnapshot?.analysis) {
      const targetId =
        explicitBriefId ?? resolvedActiveBriefId ?? createBriefId();
      if (targetId !== activeBriefId) {
        setActiveBriefId(targetId);
      }
      saveBrief(targetId, resolvedSnapshot);
    }
  };

  const humanEditedSet = new Set(session.humanEditedIds);
  const editedBriefSet = new Set(session.editedBriefFields);
  const manuallyConfirmedSet = new Set(session.manuallyConfirmedFields);

  const handleSelectPreset = (preset: SamplePreset) => {
    updateSession((prev) => ({ ...prev, message: preset.message }));
    setIntakeError(null);
    setCanFallbackOffline(false);
    setPrivacyNotice(null);
  };

  const runLocalOfflineAnalysis = () => {
    const outgoingMessage = session.maskPii
      ? maskSensitiveData(session.message).maskedText
      : session.message;
    const offlineResult = runDeterministicFallback({
      turns: [{ turnNumber: 1, rawText: outgoingMessage }],
      maskPii: session.maskPii,
      fallbackNotice:
        "Network offline — analyzed locally in your browser with full Gate 1 & Gate 3 verification.",
    });

    const nextBriefId = allocateFreshBriefId();
    updateSessionAndSaveHistory(
      (prev) => ({
        ...prev,
        message: outgoingMessage,
        analysis: offlineResult,
        previousDecisionDebt: null,
        previousItems: [],
        previousQuestions: [],
        questionHistory: [],
        humanEditedIds: [],
        editedBriefFields: [],
        manuallyConfirmedFields: [],
        pendingFieldConflicts: {},
      }),
      nextBriefId,
    );
    setIntakeError(null);
    setCanFallbackOffline(false);
    setFollowUpError(null);
    setLiveAnnouncement(
      `Offline analysis complete: ${offlineResult.auditMetrics.totalConfirmed} confirmed requirements and ${offlineResult.decisionDebt.estimationBlockers} estimation blockers detected.`,
    );
  };

  const handleReviewRequest = async () => {
    setIntakeError(null);
    setCanFallbackOffline(false);
    setPrivacyNotice(null);

    if (isOffline) {
      runLocalOfflineAnalysis();
      return;
    }

    // Gate 1B (True Client-Side PII Masking): strip emails, phones & secrets locally BEFORE network transmission
    const outgoingMessage = session.maskPii
      ? maskSensitiveData(session.message).maskedText
      : session.message;

    setIsLoading(true);

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: [{ turnNumber: 1, rawText: outgoingMessage }],
          maskPii: session.maskPii,
        }),
      });

      const payload = (await response.json()) as {
        error?: string;
      };

      if (!response.ok) {
        setIntakeError(
          payload.error ?? "Unable to analyze this message. Please try again.",
        );
        setCanFallbackOffline(response.status >= 500 || response.status === 429);
        return;
      }

      const validated = BriefAnalysisResponseSchema.parse(payload);
      const nextBriefId = allocateFreshBriefId();
      updateSessionAndSaveHistory(
        (prev) => ({
          ...prev,
          message: outgoingMessage,
          analysis: validated,
          previousDecisionDebt: null,
          previousItems: [],
          previousQuestions: [],
          questionHistory: [],
          humanEditedIds: [],
          editedBriefFields: [],
          manuallyConfirmedFields: [],
          pendingFieldConflicts: {},
        }),
        nextBriefId,
      );
      setFollowUpError(null);
      setLiveAnnouncement(
        `Analysis complete: ${validated.auditMetrics.totalConfirmed} confirmed requirements and ${validated.decisionDebt.estimationBlockers} estimation blockers detected.`,
      );
    } catch {
      setIntakeError(
        "Unable to reach the verification API (network offline or timed out). You can retry or run offline deterministic analysis locally.",
      );
      setCanFallbackOffline(true);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitFollowUp = async (replyText: string) => {
    if (!session.analysis) return;

    const priorAnalysis = session.analysis;
    const nextTurnNumber =
      (priorAnalysis.turns[priorAnalysis.turns.length - 1]?.turnNumber ?? 0) +
      1;
    const askedQuestions = priorAnalysis.questions.slice(0, 5);
    const nextQuestionHistory = [
      ...session.questionHistory.filter((h) => h.turnNumber !== nextTurnNumber),
      ...(askedQuestions.length > 0
        ? [{ turnNumber: nextTurnNumber, questions: askedQuestions }]
        : []),
    ];
    const sanitizeForNetwork = (text: string) =>
      session.maskPii ? maskSensitiveData(text).maskedText : text;
    const turnsPayload = [
      ...priorAnalysis.turns.map((turn) => ({
        turnNumber: turn.turnNumber,
        rawText: sanitizeForNetwork(turn.rawText),
      })),
      { turnNumber: nextTurnNumber, rawText: sanitizeForNetwork(replyText) },
    ];

    setFollowUpError(null);

    if (isOffline) {
      const offlineUpdated = runDeterministicFallback({
        turns: turnsPayload,
        previousItems: priorAnalysis.items,
        previousQuestions: askedQuestions,
        questionHistory: nextQuestionHistory,
        maskPii: session.maskPii,
        fallbackNotice:
          "Network offline — Turn re-verified locally in your browser with full Gate 1 & Gate 3 verification.",
      });
      updateSessionAndSaveHistory((prev) => {
        if (!prev.analysis) return prev;
        const reconciled = reconcileHumanEditsAfterFollowUp({
          priorAnalysis: prev.analysis,
          freshAnalysis: offlineUpdated,
          humanEditedIds: prev.humanEditedIds,
          editedBriefFields: prev.editedBriefFields,
          manuallyConfirmedFields: prev.manuallyConfirmedFields,
        });
        return {
          ...prev,
          previousDecisionDebt: priorAnalysis.decisionDebt,
          previousItems: priorAnalysis.items,
          previousQuestions: askedQuestions,
          questionHistory: nextQuestionHistory,
          analysis: reconciled.analysis,
          humanEditedIds: reconciled.humanEditedIds,
          editedBriefFields: reconciled.editedBriefFields,
          manuallyConfirmedFields: reconciled.manuallyConfirmedFields,
          pendingFieldConflicts: reconciled.pendingFieldConflicts,
        };
      });
      setLiveAnnouncement(
        `Turn ${nextTurnNumber} re-verification complete locally with ${offlineUpdated.stateTransitions.length} state transitions.`,
      );
      return;
    }

    setIsSubmittingFollowUp(true);

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: turnsPayload,
          maskPii: session.maskPii,
          previousItems: priorAnalysis.items,
          previousQuestions: askedQuestions,
          questionHistory: nextQuestionHistory,
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setFollowUpError(
          payload.error ?? "Could not process the follow-up reply.",
        );
        return;
      }

      const validated = BriefAnalysisResponseSchema.parse(payload);
      updateSessionAndSaveHistory((prev) => {
        if (!prev.analysis) return prev;
        const reconciled = reconcileHumanEditsAfterFollowUp({
          priorAnalysis: prev.analysis,
          freshAnalysis: validated,
          humanEditedIds: prev.humanEditedIds,
          editedBriefFields: prev.editedBriefFields,
          manuallyConfirmedFields: prev.manuallyConfirmedFields,
        });
        return {
          ...prev,
          previousDecisionDebt: priorAnalysis.decisionDebt,
          previousItems: priorAnalysis.items,
          previousQuestions: askedQuestions,
          questionHistory: nextQuestionHistory,
          analysis: reconciled.analysis,
          humanEditedIds: reconciled.humanEditedIds,
          editedBriefFields: reconciled.editedBriefFields,
          manuallyConfirmedFields: reconciled.manuallyConfirmedFields,
          pendingFieldConflicts: reconciled.pendingFieldConflicts,
        };
      });
      setLiveAnnouncement(
        `Turn ${nextTurnNumber} re-verification complete: ${validated.stateTransitions.length} state transitions updated.`,
      );
    } catch {
      const offlineUpdated = runDeterministicFallback({
        turns: turnsPayload,
        previousItems: priorAnalysis.items,
        previousQuestions: askedQuestions,
        questionHistory: nextQuestionHistory,
        maskPii: session.maskPii,
        fallbackNotice:
          "Connection interrupted — Turn re-verified locally using Offline Deterministic Mode.",
      });
      updateSessionAndSaveHistory((prev) => {
        if (!prev.analysis) return prev;
        const reconciled = reconcileHumanEditsAfterFollowUp({
          priorAnalysis: prev.analysis,
          freshAnalysis: offlineUpdated,
          humanEditedIds: prev.humanEditedIds,
          editedBriefFields: prev.editedBriefFields,
          manuallyConfirmedFields: prev.manuallyConfirmedFields,
        });
        return {
          ...prev,
          previousDecisionDebt: priorAnalysis.decisionDebt,
          previousItems: priorAnalysis.items,
          previousQuestions: askedQuestions,
          questionHistory: nextQuestionHistory,
          analysis: reconciled.analysis,
          humanEditedIds: reconciled.humanEditedIds,
          editedBriefFields: reconciled.editedBriefFields,
          manuallyConfirmedFields: reconciled.manuallyConfirmedFields,
          pendingFieldConflicts: reconciled.pendingFieldConflicts,
        };
      });
      setLiveAnnouncement(
        `Connection interrupted. Turn ${nextTurnNumber} re-verified locally.`,
      );
    } finally {
      setIsSubmittingFollowUp(false);
    }
  };

  const handleRetryLiveAi = async () => {
    if (!session.analysis || isOffline || isRetryingLiveAi) return;
    setIsRetryingLiveAi(true);

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: session.analysis.turns.map((turn) => ({
            turnNumber: turn.turnNumber,
            rawText: session.maskPii
              ? maskSensitiveData(turn.rawText).maskedText
              : turn.rawText,
          })),
          maskPii: session.maskPii,
          previousItems: session.previousItems,
          previousQuestions: session.previousQuestions,
          questionHistory: session.questionHistory,
        }),
      });
      if (!response.ok) return;
      const validated = BriefAnalysisResponseSchema.parse(await response.json());
      updateSessionAndSaveHistory((prev) => ({
        ...prev,
        analysis: validated,
      }));
      setLiveAnnouncement(
        validated.mode === "live_ai"
          ? "Reconnected to Live AI verification."
          : "Offline Deterministic Mode remains active.",
      );
    } catch {
      setLiveAnnouncement("Live AI still unreachable; staying in Offline Mode.");
    } finally {
      setIsRetryingLiveAi(false);
    }
  };

  const handleUpdateItem = (itemId: string, updates: Partial<EvidenceItem>) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      const synced = applyLedgerItemUpdate({
        analysis: prev.analysis,
        humanEditedIds: prev.humanEditedIds,
        itemId,
        updates,
      });

      return {
        ...prev,
        humanEditedIds: synced.humanEditedIds,
        analysis: synced.analysis,
      };
    });
  };

  const handleUpdateBriefField = (
    key: EditableScalarBriefKey,
    value: string,
    wasPreviouslyTbc: boolean,
  ) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      const synced = applyBriefFieldEdit({
        analysis: prev.analysis,
        humanEditedIds: prev.humanEditedIds,
        editedBriefFields: prev.editedBriefFields,
        manuallyConfirmedFields: prev.manuallyConfirmedFields,
        key,
        value,
        wasPreviouslyTbc,
      });

      const nextConflicts = { ...prev.pendingFieldConflicts };
      delete nextConflicts[key];

      return {
        ...prev,
        humanEditedIds: synced.humanEditedIds,
        editedBriefFields: synced.editedBriefFields,
        manuallyConfirmedFields: synced.manuallyConfirmedFields,
        pendingFieldConflicts: nextConflicts,
        analysis: synced.analysis,
      };
    });
  };

  const handleResolveFieldConflict = (
    key: EditableScalarBriefKey,
    action: "apply_client" | "keep_mine",
  ) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      const clientValue = prev.pendingFieldConflicts[key];
      const nextConflicts = { ...prev.pendingFieldConflicts };
      delete nextConflicts[key];

      if (action === "apply_client" && clientValue) {
        return {
          ...prev,
          pendingFieldConflicts: nextConflicts,
          editedBriefFields: prev.editedBriefFields.filter((f) => f !== key),
          manuallyConfirmedFields: prev.manuallyConfirmedFields.filter(
            (f) => f !== key,
          ),
          analysis: {
            ...prev.analysis,
            draftBrief: {
              ...prev.analysis.draftBrief,
              [key]: clientValue,
            },
          },
        };
      }

      return {
        ...prev,
        pendingFieldConflicts: nextConflicts,
      };
    });
  };

  const handleUpdateConstraints = (constraints: string[]) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      return {
        ...prev,
        analysis: {
          ...prev.analysis,
          draftBrief: {
            ...prev.analysis.draftBrief,
            confirmedConstraints: constraints,
          },
        },
      };
    });
  };

  const handleUpdateExclusions = (exclusions: string[]) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      return {
        ...prev,
        analysis: {
          ...prev.analysis,
          draftBrief: {
            ...prev.analysis.draftBrief,
            outOfScopeExclusions: exclusions,
          },
        },
      };
    });
  };

  const handleToggleChecklistItem = (id: string) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      return {
        ...prev,
        analysis: {
          ...prev.analysis,
          checklist: prev.analysis.checklist.map((item) =>
            item.id === id ? { ...item, done: !item.done } : item,
          ),
        },
      };
    });
  };

  const handleUpdateChecklistTask = (id: string, task: string) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      return {
        ...prev,
        analysis: {
          ...prev.analysis,
          checklist: prev.analysis.checklist.map((item) =>
            item.id === id ? { ...item, task } : item,
          ),
        },
      };
    });
  };

  const handleDeleteChecklistItem = (id: string) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      return {
        ...prev,
        analysis: {
          ...prev.analysis,
          checklist: prev.analysis.checklist.filter((item) => item.id !== id),
        },
      };
    });
  };

  const handleAddChecklistItem = (task: string) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      const nextItem = {
        id: `chk-custom-${Date.now()}`,
        task,
        status: "tbc" as const,
        sourceQuote: null,
        done: false,
        source: "human" as const,
      };
      return {
        ...prev,
        analysis: {
          ...prev.analysis,
          checklist: [...prev.analysis.checklist, nextItem],
        },
      };
    });
  };

  const handleUpdateQuestionText = (questionId: string, nextText: string) => {
    updateSessionAndSaveHistory((prev) => {
      if (!prev.analysis) return prev;
      return {
        ...prev,
        analysis: {
          ...prev.analysis,
          questions: prev.analysis.questions.map((question) =>
            question.id === questionId
              ? { ...question, question: nextText }
              : question,
          ),
        },
      };
    });
  };

  const ensureCurrentAnalysisSaved = () => {
    if (session.analysis && !resolvedActiveBriefId) {
      saveBrief(createBriefId(), session);
    }
  };

  const handleReset = () => {
    ensureCurrentAnalysisSaved();
    setActiveBriefId(createBriefId());
    updateSession((prev) => ({
      ...prev,
      analysis: null,
      previousDecisionDebt: null,
      previousItems: [],
      previousQuestions: [],
      questionHistory: [],
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
      pendingFieldConflicts: {},
    }));
    setIntakeError(null);
    setCanFallbackOffline(false);
    setFollowUpError(null);
  };

  const handleNewBriefFromDrawer = () => {
    ensureCurrentAnalysisSaved();
    setActiveBriefId(createBriefId());
    setIsHistoryOpen(false);
    updateSession((prev) => ({
      ...prev,
      message: "",
      analysis: null,
      previousDecisionDebt: null,
      previousItems: [],
      previousQuestions: [],
      questionHistory: [],
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
      pendingFieldConflicts: {},
    }));
    setIntakeError(null);
    setCanFallbackOffline(false);
    setFollowUpError(null);
    setPrivacyNotice(null);
    setLiveAnnouncement("Started a new brief in Intake.");
  };

  const handleSelectHistoryEntry = (entry: SavedBriefEntry) => {
    updateSession(() => entry.session);
    setActiveBriefId(entry.id);
    setIsHistoryOpen(false);
    setIntakeError(null);
    setCanFallbackOffline(false);
    setFollowUpError(null);
    setPrivacyNotice(null);
    setLiveAnnouncement(`Loaded saved brief: ${entry.title}.`);
  };

  const handleDeleteHistoryEntry = (id: string) => {
    const target = entries.find((entry) => entry.id === id);
    deleteBrief(id);
    if (id === resolvedActiveBriefId) {
      setActiveBriefId(createBriefId());
    }
    setLiveAnnouncement(
      target
        ? `Removed "${target.title}" from local brief history.`
        : "Removed brief from local history.",
    );
  };

  const handleClearLocalData = () => {
    clearLocalData();
    clearHistory();
    setActiveBriefId(null);
    setIsHistoryOpen(false);
    setIntakeError(null);
    setCanFallbackOffline(false);
    setFollowUpError(null);
    const clearedMsg =
      "All local BriefReady session data and saved brief history have been wiped from this browser.";
    setPrivacyNotice(clearedMsg);
    setLiveAnnouncement(clearedMsg);
  };

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {session.analysis ? (
          <motion.div
            key="workspace"
            initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -8 }}
            transition={{
              duration: prefersReducedMotion ? 0.01 : 0.28,
              ease: EDITORIAL_EASE,
            }}
          >
            <WorkspaceView
              analysis={session.analysis}
              previousDecisionDebt={session.previousDecisionDebt}
              previousItems={session.previousItems}
              humanEditedIds={humanEditedSet}
              editedBriefFields={editedBriefSet}
              manuallyConfirmedFields={manuallyConfirmedSet}
              pendingFieldConflicts={session.pendingFieldConflicts}
              isSubmittingFollowUp={isSubmittingFollowUp}
              isRetryingLiveAi={isRetryingLiveAi}
              followUpError={followUpError}
              maskPii={session.maskPii}
              historyCount={entries.length}
              onOpenHistory={() => setIsHistoryOpen(true)}
              onOpenDisclosures={() => setIsDisclosuresOpen(true)}
              onReset={handleReset}
              onClearLocalData={handleClearLocalData}
              onRetryLiveAi={handleRetryLiveAi}
              onUpdateItem={handleUpdateItem}
              onUpdateBriefField={handleUpdateBriefField}
              onResolveFieldConflict={handleResolveFieldConflict}
              onUpdateConstraints={handleUpdateConstraints}
              onUpdateExclusions={handleUpdateExclusions}
              onToggleChecklistItem={handleToggleChecklistItem}
              onUpdateChecklistTask={handleUpdateChecklistTask}
              onDeleteChecklistItem={handleDeleteChecklistItem}
              onAddChecklistItem={handleAddChecklistItem}
              onUpdateQuestionText={handleUpdateQuestionText}
              onSubmitFollowUp={handleSubmitFollowUp}
            />
          </motion.div>
        ) : (
          <motion.div
            key="intake"
            initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -8 }}
            transition={{
              duration: prefersReducedMotion ? 0.01 : 0.28,
              ease: EDITORIAL_EASE,
            }}
          >
            <IntakeView
              message={session.message}
              maskPii={session.maskPii}
              isLoading={isLoading}
              isOffline={isOffline}
              error={intakeError}
              canFallbackOffline={canFallbackOffline}
              hasSavedData={hasSavedData || entries.length > 0}
              privacyNotice={privacyNotice}
              historyCount={entries.length}
              onOpenHistory={() => setIsHistoryOpen(true)}
              onOpenDisclosures={() => setIsDisclosuresOpen(true)}
              onMessageChange={(val) => {
                updateSession((prev) => ({ ...prev, message: val }));
                if (intakeError) {
                  setIntakeError(null);
                  setCanFallbackOffline(false);
                }
                if (privacyNotice) setPrivacyNotice(null);
              }}
              onMaskPiiChange={(checked) => {
                updateSession((prev) => ({ ...prev, maskPii: checked }));
              }}
              onSelectPreset={handleSelectPreset}
              onSubmit={handleReviewRequest}
              onRunOfflineFallback={runLocalOfflineAnalysis}
              onClearLocalData={handleClearLocalData}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <BriefHistoryDrawer
        isOpen={isHistoryOpen}
        entries={entries}
        activeBriefId={session.analysis ? resolvedActiveBriefId : null}
        onClose={() => setIsHistoryOpen(false)}
        onSelectEntry={handleSelectHistoryEntry}
        onDeleteEntry={handleDeleteHistoryEntry}
        onNewBrief={handleNewBriefFromDrawer}
        onClearAll={handleClearLocalData}
      />

      <DisclosuresModal
        isOpen={isDisclosuresOpen}
        onClose={() => setIsDisclosuresOpen(false)}
      />
    </>
  );
}

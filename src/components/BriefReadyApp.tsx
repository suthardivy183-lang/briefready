"use client";

import { useState, useSyncExternalStore } from "react";
import type { SamplePreset } from "@/data/samples";
import { useBriefPersistence } from "@/hooks/useBriefPersistence";
import { calculateDecisionDebt } from "@/lib/decisionDebt";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import {
  BriefAnalysisResponseSchema,
  TO_BE_CONFIRMED,
  type EvidenceItem,
} from "@/types/brief";
import type { EditableScalarBriefKey } from "@/components/DraftBriefTab";
import { IntakeView } from "@/components/IntakeView";
import { WorkspaceView } from "@/components/WorkspaceView";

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
  const { session, hasSavedData, updateSession, clearLocalData } =
    useBriefPersistence();
  const isOnline = useSyncExternalStore(
    subscribeOnlineStatus,
    getOnlineSnapshot,
    getServerOnlineSnapshot,
  );
  const isOffline = !isOnline;

  const [isLoading, setIsLoading] = useState(false);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [canFallbackOffline, setCanFallbackOffline] = useState(false);
  const [isSubmittingFollowUp, setIsSubmittingFollowUp] = useState(false);
  const [isRetryingLiveAi, setIsRetryingLiveAi] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [privacyNotice, setPrivacyNotice] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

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
    const offlineResult = runDeterministicFallback({
      turns: [{ turnNumber: 1, rawText: session.message }],
      maskPii: session.maskPii,
      fallbackNotice:
        "Network offline — analyzed locally in your browser with full Gate 1 & Gate 3 verification.",
    });

    updateSession((prev) => ({
      ...prev,
      analysis: offlineResult,
      previousDecisionDebt: null,
      previousItems: [],
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
    }));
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

    setIsLoading(true);

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: [{ turnNumber: 1, rawText: session.message }],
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
      updateSession((prev) => ({
        ...prev,
        analysis: validated,
        previousDecisionDebt: null,
        previousItems: [],
        humanEditedIds: [],
        editedBriefFields: [],
        manuallyConfirmedFields: [],
      }));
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
    const turnsPayload = [
      ...priorAnalysis.turns.map((turn) => ({
        turnNumber: turn.turnNumber,
        rawText: turn.rawText,
      })),
      { turnNumber: nextTurnNumber, rawText: replyText },
    ];

    setFollowUpError(null);

    if (isOffline) {
      const offlineUpdated = runDeterministicFallback({
        turns: turnsPayload,
        previousItems: priorAnalysis.items,
        maskPii: session.maskPii,
        fallbackNotice:
          "Network offline — Turn re-verified locally in your browser with full Gate 1 & Gate 3 verification.",
      });
      updateSession((prev) => ({
        ...prev,
        previousDecisionDebt: priorAnalysis.decisionDebt,
        previousItems: priorAnalysis.items,
        analysis: offlineUpdated,
      }));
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
      updateSession((prev) => ({
        ...prev,
        previousDecisionDebt: priorAnalysis.decisionDebt,
        previousItems: priorAnalysis.items,
        analysis: validated,
      }));
      setLiveAnnouncement(
        `Turn ${nextTurnNumber} re-verification complete: ${validated.stateTransitions.length} state transitions updated.`,
      );
    } catch {
      const offlineUpdated = runDeterministicFallback({
        turns: turnsPayload,
        previousItems: priorAnalysis.items,
        maskPii: session.maskPii,
        fallbackNotice:
          "Connection interrupted — Turn re-verified locally using Offline Deterministic Mode.",
      });
      updateSession((prev) => ({
        ...prev,
        previousDecisionDebt: priorAnalysis.decisionDebt,
        previousItems: priorAnalysis.items,
        analysis: offlineUpdated,
      }));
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
            rawText: turn.rawText,
          })),
          maskPii: session.maskPii,
          previousItems: session.previousItems,
        }),
      });
      if (!response.ok) return;
      const validated = BriefAnalysisResponseSchema.parse(await response.json());
      updateSession((prev) => ({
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
    updateSession((prev) => {
      if (!prev.analysis) return prev;
      const nextItems = prev.analysis.items.map((item) =>
        item.id === itemId ? { ...item, ...updates } : item,
      );
      const nextDebt = calculateDecisionDebt(nextItems);
      const nextEditedIds = prev.humanEditedIds.includes(itemId)
        ? prev.humanEditedIds
        : [...prev.humanEditedIds, itemId];

      return {
        ...prev,
        humanEditedIds: nextEditedIds,
        analysis: {
          ...prev.analysis,
          items: nextItems,
          decisionDebt: nextDebt,
          auditMetrics: {
            ...prev.analysis.auditMetrics,
            totalConfirmed: nextItems.filter(
              (item) => item.status === "confirmed",
            ).length,
          },
        },
      };
    });
  };

  const handleUpdateBriefField = (
    key: EditableScalarBriefKey,
    value: string,
    wasPreviouslyTbc: boolean,
  ) => {
    updateSession((prev) => {
      if (!prev.analysis) return prev;
      const isNowTbc = value.trim() === TO_BE_CONFIRMED;

      const nextManuallyConfirmed = isNowTbc
        ? prev.manuallyConfirmedFields.filter((field) => field !== key)
        : wasPreviouslyTbc
          ? Array.from(new Set([...prev.manuallyConfirmedFields, key]))
          : prev.manuallyConfirmedFields;

      const nextEditedFields = isNowTbc
        ? prev.editedBriefFields.filter((field) => field !== key)
        : Array.from(new Set([...prev.editedBriefFields, key]));

      return {
        ...prev,
        editedBriefFields: nextEditedFields,
        manuallyConfirmedFields: nextManuallyConfirmed,
        analysis: {
          ...prev.analysis,
          draftBrief: {
            ...prev.analysis.draftBrief,
            [key]: value,
          },
        },
      };
    });
  };

  const handleUpdateConstraints = (constraints: string[]) => {
    updateSession((prev) => {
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
    updateSession((prev) => {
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
    updateSession((prev) => {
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
    updateSession((prev) => {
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
    updateSession((prev) => {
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
    updateSession((prev) => {
      if (!prev.analysis) return prev;
      const nextItem = {
        id: `chk-custom-${Date.now()}`,
        task,
        status: "tbc" as const,
        sourceQuote: null,
        done: false,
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
    updateSession((prev) => {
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

  const handleReset = () => {
    updateSession((prev) => ({
      ...prev,
      analysis: null,
      previousDecisionDebt: null,
      previousItems: [],
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
    }));
    setIntakeError(null);
    setCanFallbackOffline(false);
    setFollowUpError(null);
  };

  const handleClearLocalData = () => {
    clearLocalData();
    setIntakeError(null);
    setCanFallbackOffline(false);
    setFollowUpError(null);
    const clearedMsg =
      "All local BriefReady session data has been wiped from this browser.";
    setPrivacyNotice(clearedMsg);
    setLiveAnnouncement(clearedMsg);
  };

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      {session.analysis ? (
        <WorkspaceView
          analysis={session.analysis}
          previousDecisionDebt={session.previousDecisionDebt}
          previousItems={session.previousItems}
          humanEditedIds={humanEditedSet}
          editedBriefFields={editedBriefSet}
          manuallyConfirmedFields={manuallyConfirmedSet}
          isSubmittingFollowUp={isSubmittingFollowUp}
          isRetryingLiveAi={isRetryingLiveAi}
          followUpError={followUpError}
          onReset={handleReset}
          onClearLocalData={handleClearLocalData}
          onRetryLiveAi={handleRetryLiveAi}
          onUpdateItem={handleUpdateItem}
          onUpdateBriefField={handleUpdateBriefField}
          onUpdateConstraints={handleUpdateConstraints}
          onUpdateExclusions={handleUpdateExclusions}
          onToggleChecklistItem={handleToggleChecklistItem}
          onUpdateChecklistTask={handleUpdateChecklistTask}
          onDeleteChecklistItem={handleDeleteChecklistItem}
          onAddChecklistItem={handleAddChecklistItem}
          onUpdateQuestionText={handleUpdateQuestionText}
          onSubmitFollowUp={handleSubmitFollowUp}
        />
      ) : (
        <IntakeView
          message={session.message}
          maskPii={session.maskPii}
          isLoading={isLoading}
          isOffline={isOffline}
          error={intakeError}
          canFallbackOffline={canFallbackOffline}
          hasSavedData={hasSavedData}
          privacyNotice={privacyNotice}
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
      )}
    </>
  );
}

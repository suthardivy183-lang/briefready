"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  BriefAnalysisResponseSchema,
  ClientQuestionSchema,
  DecisionDebtSchema,
  EvidenceItemSchema,
  type BriefAnalysisResponse,
  type ClientQuestion,
  type DecisionDebt,
  type EvidenceItem,
} from "@/types/brief";

import type { PendingFieldConflicts } from "@/lib/briefEditSync";

export const BRIEFREADY_STORAGE_KEY = "briefready_session_v1" as const;

export interface PersistedQuestionHistoryEntry {
  turnNumber: number;
  questions: ClientQuestion[];
}

export interface BriefSessionState {
  message: string;
  maskPii: boolean;
  analysis: BriefAnalysisResponse | null;
  previousDecisionDebt: DecisionDebt | null;
  previousItems: EvidenceItem[];
  previousQuestions: ClientQuestion[];
  questionHistory: PersistedQuestionHistoryEntry[];
  humanEditedIds: string[];
  editedBriefFields: string[];
  manuallyConfirmedFields: string[];
  pendingFieldConflicts: PendingFieldConflicts;
}

export const EMPTY_BRIEF_SESSION: BriefSessionState = {
  message: "",
  maskPii: false,
  analysis: null,
  previousDecisionDebt: null,
  previousItems: [],
  previousQuestions: [],
  questionHistory: [],
  humanEditedIds: [],
  editedBriefFields: [],
  manuallyConfirmedFields: [],
  pendingFieldConflicts: {},
};

const listeners = new Set<() => void>();
let clientSessionCache: BriefSessionState | null = null;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function parsePersistedSession(raw: string): BriefSessionState {
  const parsed = JSON.parse(raw) as Partial<BriefSessionState>;
  const validAnalysis = parsed.analysis
    ? BriefAnalysisResponseSchema.safeParse(parsed.analysis)
    : null;
  const validPreviousDebt = parsed.previousDecisionDebt
    ? DecisionDebtSchema.safeParse(parsed.previousDecisionDebt)
    : null;
  const validPreviousItems = Array.isArray(parsed.previousItems)
    ? parsed.previousItems
        .map((item) => EvidenceItemSchema.safeParse(item))
        .filter((res) => res.success)
        .map((res) => res.data)
    : [];
  const validPreviousQuestions = Array.isArray(parsed.previousQuestions)
    ? parsed.previousQuestions
        .map((q) => ClientQuestionSchema.safeParse(q))
        .filter((res) => res.success)
        .map((res) => res.data)
        .slice(0, 5)
    : [];
  const validQuestionHistory: PersistedQuestionHistoryEntry[] = Array.isArray(
    parsed.questionHistory,
  )
    ? parsed.questionHistory
        .filter(
          (entry): entry is PersistedQuestionHistoryEntry =>
            typeof entry === "object" &&
            entry !== null &&
            typeof entry.turnNumber === "number" &&
            Array.isArray(entry.questions),
        )
        .map((entry) => ({
          turnNumber: entry.turnNumber,
          questions: entry.questions
            .map((q) => ClientQuestionSchema.safeParse(q))
            .filter((res) => res.success)
            .map((res) => res.data)
            .slice(0, 5),
        }))
        .filter((entry) => entry.questions.length > 0)
    : [];

  return {
    message: typeof parsed.message === "string" ? parsed.message : "",
    maskPii: typeof parsed.maskPii === "boolean" ? parsed.maskPii : false,
    analysis: validAnalysis?.success ? validAnalysis.data : null,
    previousDecisionDebt: validPreviousDebt?.success
      ? validPreviousDebt.data
      : null,
    previousItems: validPreviousItems,
    previousQuestions: validPreviousQuestions,
    questionHistory: validQuestionHistory,
    humanEditedIds: Array.isArray(parsed.humanEditedIds)
      ? parsed.humanEditedIds.filter(
          (id): id is string => typeof id === "string",
        )
      : [],
    editedBriefFields: Array.isArray(parsed.editedBriefFields)
      ? parsed.editedBriefFields.filter(
          (field): field is string => typeof field === "string",
        )
      : [],
    manuallyConfirmedFields: Array.isArray(parsed.manuallyConfirmedFields)
      ? parsed.manuallyConfirmedFields.filter(
          (field): field is string => typeof field === "string",
        )
      : [],
    pendingFieldConflicts:
      parsed.pendingFieldConflicts &&
      typeof parsed.pendingFieldConflicts === "object" &&
      !Array.isArray(parsed.pendingFieldConflicts)
        ? (parsed.pendingFieldConflicts as PendingFieldConflicts)
        : {},
  };
}

function readClientSession(): BriefSessionState {
  if (clientSessionCache !== null) {
    return clientSessionCache;
  }

  try {
    const raw = window.localStorage.getItem(BRIEFREADY_STORAGE_KEY);
    if (raw) {
      clientSessionCache = parsePersistedSession(raw);
      return clientSessionCache;
    }
  } catch {
    // Ignore blocked or corrupted localStorage
  }

  clientSessionCache = EMPTY_BRIEF_SESSION;
  return clientSessionCache;
}

function writeClientSession(
  updater: (prev: BriefSessionState) => BriefSessionState,
): void {
  const current = readClientSession();
  const next = updater(current);
  clientSessionCache = next;

  try {
    window.localStorage.setItem(BRIEFREADY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors in restricted browser environments
  }

  notifyListeners();
}

function clearClientSession(): void {
  clientSessionCache = EMPTY_BRIEF_SESSION;
  try {
    window.localStorage.removeItem(BRIEFREADY_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors in restricted browser modes
  }
  notifyListeners();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  if (typeof window !== "undefined") {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === BRIEFREADY_STORAGE_KEY) {
        clientSessionCache = null;
        notifyListeners();
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", handleStorage);
    };
  }

  return () => {
    listeners.delete(listener);
  };
}

function getServerSnapshot(): BriefSessionState {
  return EMPTY_BRIEF_SESSION;
}

/**
 * Browser-only autosave hook backed by versioned localStorage (`briefready_session_v1`)
 * via useSyncExternalStore for zero SSR/hydration mismatch.
 */
export function useBriefPersistence() {
  const session = useSyncExternalStore(
    subscribe,
    readClientSession,
    getServerSnapshot,
  );

  const updateSession = useCallback(
    (updater: (prev: BriefSessionState) => BriefSessionState) => {
      writeClientSession(updater);
    },
    [],
  );

  const clearLocalData = useCallback(() => {
    clearClientSession();
  }, []);

  const hasSavedData =
    session.analysis !== null || session.message.trim().length > 0;

  return {
    session,
    hasSavedData,
    updateSession,
    clearLocalData,
  };
}

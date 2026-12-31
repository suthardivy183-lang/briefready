"use client";

import { useCallback, useSyncExternalStore } from "react";
import type {
  BriefSessionState,
  PersistedQuestionHistoryEntry,
} from "@/hooks/useBriefPersistence";
import type { PendingFieldConflicts } from "@/lib/briefEditSync";
import {
  BriefAnalysisResponseSchema,
  ClientQuestionSchema,
  DecisionDebtSchema,
  EvidenceItemSchema,
  ReadinessStatusSchema,
  TO_BE_CONFIRMED,
  type ReadinessStatus,
} from "@/types/brief";

export const BRIEFREADY_HISTORY_KEY = "briefready_history_v1" as const;
export const MAX_BRIEF_HISTORY_ENTRIES = 8 as const;

export interface SavedBriefEntry {
  id: string;
  title: string;
  snippet: string;
  savedAt: string;
  readinessStatus: ReadinessStatus;
  debtPoints: number;
  turnCount: number;
  confirmedCount: number;
  session: BriefSessionState;
}

const EMPTY_HISTORY: SavedBriefEntry[] = [];
const listeners = new Set<() => void>();
let clientHistoryCache: SavedBriefEntry[] | null = null;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Derives a concise human-readable title for a saved brief.
 * Prefers a confirmed `draftBrief.projectType` (when !== "To be confirmed"),
 * otherwise falls back to the first 52 characters of Turn 1.
 */
export function deriveBriefTitle(session: BriefSessionState): string {
  const projectType = session.analysis?.draftBrief.projectType
    ? collapseWhitespace(session.analysis.draftBrief.projectType)
    : "";

  if (
    projectType.length > 0 &&
    projectType.toLowerCase() !== TO_BE_CONFIRMED.toLowerCase()
  ) {
    return projectType;
  }

  const rawTurnOne = collapseWhitespace(
    session.analysis?.turns[0]?.rawText ?? session.message ?? "",
  );

  if (rawTurnOne.length === 0) {
    return "Untitled Brief";
  }

  if (rawTurnOne.length <= 52) {
    return rawTurnOne;
  }

  return `${rawTurnOne.slice(0, 51).trimEnd()}…`;
}

/**
 * Builds a compact snippet preview from Turn 1 text for drawer cards.
 */
export function deriveBriefSnippet(
  session: BriefSessionState,
  maxChars = 132,
): string {
  const rawTurnOne = collapseWhitespace(
    session.analysis?.turns[0]?.rawText ?? session.message ?? "",
  );

  if (rawTurnOne.length <= maxChars) {
    return rawTurnOne;
  }

  return `${rawTurnOne.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Pure helper that inserts or updates a saved brief entry at the head of the list
 * (newest first), deduplicating by `id` and capping total length to `maxEntries`.
 */
export function upsertHistoryEntry(
  entries: readonly SavedBriefEntry[],
  entry: SavedBriefEntry,
  maxEntries: number = MAX_BRIEF_HISTORY_ENTRIES,
): SavedBriefEntry[] {
  const limit = Math.max(0, Math.floor(maxEntries));
  if (limit === 0) {
    return [];
  }
  const deduplicated = entries.filter((existing) => existing.id !== entry.id);
  return [entry, ...deduplicated].slice(0, limit);
}

function cloneSessionSnapshot(session: BriefSessionState): BriefSessionState {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(session);
    } catch {
      // Fall back to JSON clone below
    }
  }
  return JSON.parse(JSON.stringify(session)) as BriefSessionState;
}

/**
 * Converts an analyzed BriefSessionState into a SavedBriefEntry snapshot.
 * Returns null if the session has no completed analysis yet.
 */
export function buildSavedBriefEntry(
  id: string,
  session: BriefSessionState,
  savedAt: string = new Date().toISOString(),
): SavedBriefEntry | null {
  if (!session.analysis) {
    return null;
  }

  const confirmedCount = session.analysis.items.filter(
    (item) => item.status === "confirmed",
  ).length;

  return {
    id,
    title: deriveBriefTitle(session),
    snippet: deriveBriefSnippet(session),
    savedAt,
    readinessStatus: session.analysis.decisionDebt.readinessStatus,
    debtPoints: session.analysis.decisionDebt.totalDebtPoints,
    turnCount: session.analysis.turns.length,
    confirmedCount,
    session: cloneSessionSnapshot(session),
  };
}

function parsePersistedSessionSnapshot(
  raw: unknown,
): BriefSessionState | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const parsed = raw as Partial<BriefSessionState>;
  const validAnalysis = parsed.analysis
    ? BriefAnalysisResponseSchema.safeParse(parsed.analysis)
    : null;

  if (!validAnalysis || !validAnalysis.success) {
    return null;
  }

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
    analysis: validAnalysis.data,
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

function parsePersistedHistory(raw: string): SavedBriefEntry[] {
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    return EMPTY_HISTORY;
  }

  const seenIds = new Set<string>();
  const validEntries: SavedBriefEntry[] = [];

  for (const candidate of parsed) {
    if (typeof candidate !== "object" || candidate === null) {
      continue;
    }

    const record = candidate as Partial<SavedBriefEntry>;
    if (
      typeof record.id !== "string" ||
      record.id.trim().length === 0 ||
      seenIds.has(record.id)
    ) {
      continue;
    }

    const session = parsePersistedSessionSnapshot(record.session);
    if (!session || !session.analysis) {
      continue;
    }

    const parsedReadiness = ReadinessStatusSchema.safeParse(
      record.readinessStatus,
    );
    const readinessStatus: ReadinessStatus = parsedReadiness.success
      ? parsedReadiness.data
      : session.analysis.decisionDebt.readinessStatus;

    const confirmedCount =
      typeof record.confirmedCount === "number" &&
      Number.isFinite(record.confirmedCount) &&
      record.confirmedCount >= 0
        ? Math.floor(record.confirmedCount)
        : session.analysis.items.filter((item) => item.status === "confirmed")
            .length;

    const debtPoints =
      typeof record.debtPoints === "number" &&
      Number.isFinite(record.debtPoints) &&
      record.debtPoints >= 0
        ? Math.floor(record.debtPoints)
        : session.analysis.decisionDebt.totalDebtPoints;

    const turnCount =
      typeof record.turnCount === "number" &&
      Number.isFinite(record.turnCount) &&
      record.turnCount > 0
        ? Math.floor(record.turnCount)
        : session.analysis.turns.length;

    seenIds.add(record.id);
    validEntries.push({
      id: record.id,
      title:
        typeof record.title === "string" && record.title.trim().length > 0
          ? record.title.trim()
          : deriveBriefTitle(session),
      snippet:
        typeof record.snippet === "string"
          ? record.snippet
          : deriveBriefSnippet(session),
      savedAt:
        typeof record.savedAt === "string" && record.savedAt.length > 0
          ? record.savedAt
          : new Date().toISOString(),
      readinessStatus,
      debtPoints,
      turnCount,
      confirmedCount,
      session,
    });

    if (validEntries.length >= MAX_BRIEF_HISTORY_ENTRIES) {
      break;
    }
  }

  return validEntries.length > 0 ? validEntries : EMPTY_HISTORY;
}

function readClientHistory(): SavedBriefEntry[] {
  if (clientHistoryCache !== null) {
    return clientHistoryCache;
  }

  if (typeof window === "undefined") {
    return EMPTY_HISTORY;
  }

  try {
    const raw = window.localStorage.getItem(BRIEFREADY_HISTORY_KEY);
    if (raw) {
      clientHistoryCache = parsePersistedHistory(raw);
      return clientHistoryCache;
    }
  } catch {
    // Ignore blocked or corrupted localStorage
  }

  clientHistoryCache = EMPTY_HISTORY;
  return clientHistoryCache;
}

function persistClientHistory(next: SavedBriefEntry[]): void {
  let candidate = next.slice(0, MAX_BRIEF_HISTORY_ENTRIES);
  clientHistoryCache = candidate.length > 0 ? candidate : EMPTY_HISTORY;

  if (typeof window !== "undefined") {
    // Gracefully shed oldest entries if browser localStorage quota is tight
    while (true) {
      try {
        if (candidate.length === 0) {
          window.localStorage.removeItem(BRIEFREADY_HISTORY_KEY);
        } else {
          window.localStorage.setItem(
            BRIEFREADY_HISTORY_KEY,
            JSON.stringify(candidate),
          );
        }
        clientHistoryCache = candidate.length > 0 ? candidate : EMPTY_HISTORY;
        break;
      } catch {
        if (candidate.length <= 1) {
          break;
        }
        candidate = candidate.slice(0, candidate.length - 1);
      }
    }
  }

  notifyListeners();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  if (typeof window !== "undefined") {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === BRIEFREADY_HISTORY_KEY || event.key === null) {
        clientHistoryCache = null;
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

function getServerSnapshot(): SavedBriefEntry[] {
  return EMPTY_HISTORY;
}

/**
 * Browser-only multi-brief history store backed by versioned localStorage
 * (`briefready_history_v1`) via useSyncExternalStore for zero SSR/hydration mismatch.
 * Retains up to 8 newest briefs, deduplicated in-place by brief id.
 */
export function useBriefHistory() {
  const entries = useSyncExternalStore(
    subscribe,
    readClientHistory,
    getServerSnapshot,
  );

  const saveBrief = useCallback(
    (id: string, session: BriefSessionState): SavedBriefEntry | null => {
      const entry = buildSavedBriefEntry(id, session);
      if (!entry) {
        return null;
      }
      const current = readClientHistory();
      const updated = upsertHistoryEntry(
        current,
        entry,
        MAX_BRIEF_HISTORY_ENTRIES,
      );
      persistClientHistory(updated);
      return entry;
    },
    [],
  );

  const deleteBrief = useCallback((id: string) => {
    const current = readClientHistory();
    const updated = current.filter((entry) => entry.id !== id);
    if (updated.length === current.length) {
      return;
    }
    persistClientHistory(updated);
  }, []);

  const clearHistory = useCallback(() => {
    clientHistoryCache = EMPTY_HISTORY;
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(BRIEFREADY_HISTORY_KEY);
      } catch {
        // Ignore storage removal errors in restricted browser modes
      }
    }
    notifyListeners();
  }, []);

  return {
    entries,
    saveBrief,
    deleteBrief,
    clearHistory,
  };
}

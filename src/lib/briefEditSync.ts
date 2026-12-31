import {
  calculateDecisionDebt,
  inferDefaultDebtTier,
  OPEN_DEBT_STATUSES,
} from "@/lib/decisionDebt";
import {
  TO_BE_CONFIRMED,
  type BriefAnalysisResponse,
  type EvidenceItem,
  type ItemCategory,
} from "@/types/brief";

export type EditableScalarBriefKey =
  | "projectType"
  | "projectGoal"
  | "targetDeadline"
  | "pageOrScopeSize"
  | "contentOwner"
  | "budgetConstraint"
  | "definitionOfDone";

const BRIEF_FIELD_TO_CATEGORY: Readonly<
  Record<EditableScalarBriefKey, ItemCategory>
> = {
  projectType: "deliverable",
  projectGoal: "deliverable",
  targetDeadline: "timeline",
  pageOrScopeSize: "scope",
  contentOwner: "responsibility",
  budgetConstraint: "budget",
  definitionOfDone: "acceptance",
};

function pruneResolvedQuestions(
  analysis: BriefAnalysisResponse,
  nextItems: readonly EvidenceItem[],
): BriefAnalysisResponse["questions"] {
  const statusById = new Map(nextItems.map((item) => [item.id, item.status]));

  return analysis.questions.filter((question) => {
    if (question.resolvesItemIds.length === 0) {
      return true;
    }
    // Keep question only if at least one item it resolves is still unresolved
    return question.resolvesItemIds.some((id) => {
      const status = statusById.get(id);
      return status !== undefined && OPEN_DEBT_STATUSES.has(status);
    });
  });
}

export interface BriefFieldSyncResult {
  analysis: BriefAnalysisResponse;
  humanEditedIds: string[];
  editedBriefFields: string[];
  manuallyConfirmedFields: string[];
}

/**
 * Synchronizes a manual edit to a DraftBrief field with the Evidence Ledger,
 * Decision Debt readiness gate, and outgoing follow-up questions—strictly
 * preserving provenance (`verifiedExactMatch: false` for human-entered facts).
 */
export function applyBriefFieldEdit(params: {
  analysis: BriefAnalysisResponse;
  humanEditedIds: readonly string[];
  editedBriefFields: readonly string[];
  manuallyConfirmedFields: readonly string[];
  key: EditableScalarBriefKey;
  value: string;
  wasPreviouslyTbc: boolean;
}): BriefFieldSyncResult {
  const {
    analysis,
    humanEditedIds,
    editedBriefFields,
    manuallyConfirmedFields,
    key,
    value,
    wasPreviouslyTbc,
  } = params;

  const trimmed = value.trim();
  const normalizedValue = trimmed.length > 0 ? trimmed : TO_BE_CONFIRMED;
  const isNowTbc = normalizedValue === TO_BE_CONFIRMED;
  const targetCategory = BRIEF_FIELD_TO_CATEGORY[key];

  const nextManuallyConfirmed = isNowTbc
    ? manuallyConfirmedFields.filter((field) => field !== key)
    : wasPreviouslyTbc
      ? Array.from(new Set([...manuallyConfirmedFields, key]))
      : [...manuallyConfirmedFields];

  const nextEditedFields = isNowTbc
    ? editedBriefFields.filter((field) => field !== key)
    : Array.from(new Set([...editedBriefFields, key]));

  const nextHumanEditedIds = new Set(humanEditedIds);
  let nextItems: EvidenceItem[] = analysis.items.map((item) => ({ ...item }));

  if (!isNowTbc) {
    // Resolve matching open item(s) in this category as human-confirmed (never faking verbatim quote verification)
    let resolvedAny = false;
    nextItems = nextItems.map((item) => {
      if (
        item.category === targetCategory &&
        OPEN_DEBT_STATUSES.has(item.status)
      ) {
        resolvedAny = true;
        nextHumanEditedIds.add(item.id);
        return {
          ...item,
          status: "confirmed",
          summary: normalizedValue,
          verifiedExactMatch: false,
          entailmentVerdict: "not_applicable",
          debtTier: null,
          riskReason: null,
        };
      }
      return item;
    });

    // If a human-edited item already existed for this category, keep its summary synced
    if (!resolvedAny) {
      nextItems = nextItems.map((item) => {
        if (
          item.category === targetCategory &&
          nextHumanEditedIds.has(item.id)
        ) {
          return {
            ...item,
            summary: normalizedValue,
          };
        }
        return item;
      });
    }
  } else {
    // Reverted back to "To be confirmed": reopen any human-confirmed item in this category back to missing
    nextItems = nextItems.map((item) => {
      if (
        item.category === targetCategory &&
        item.status === "confirmed" &&
        !item.verifiedExactMatch &&
        nextHumanEditedIds.has(item.id)
      ) {
        return {
          ...item,
          status: "missing",
          sourceQuote: null,
          startOffset: null,
          endOffset: null,
          verifiedExactMatch: false,
          entailmentVerdict: "not_applicable",
          debtTier: inferDefaultDebtTier(item.category),
          riskReason: "Reopened to To be confirmed during human review.",
        };
      }
      return item;
    });
  }

  const nextDebt = calculateDecisionDebt(nextItems);
  const nextQuestions = pruneResolvedQuestions(analysis, nextItems);

  return {
    analysis: {
      ...analysis,
      items: nextItems,
      draftBrief: {
        ...analysis.draftBrief,
        [key]: normalizedValue,
      },
      questions: nextQuestions,
      decisionDebt: nextDebt,
      auditMetrics: {
        ...analysis.auditMetrics,
        totalConfirmed: nextItems.filter((item) => item.status === "confirmed")
          .length,
        verifiedQuotes: nextItems.filter((item) => item.verifiedExactMatch)
          .length,
      },
    },
    humanEditedIds: Array.from(nextHumanEditedIds),
    editedBriefFields: nextEditedFields,
    manuallyConfirmedFields: nextManuallyConfirmed,
  };
}

/**
 * Applies a manual Evidence Ledger item override and recalculates Decision
 * Debt, audit counts, and remaining follow-up questions consistently.
 */
export function applyLedgerItemUpdate(params: {
  analysis: BriefAnalysisResponse;
  humanEditedIds: readonly string[];
  itemId: string;
  updates: Partial<EvidenceItem>;
}): {
  analysis: BriefAnalysisResponse;
  humanEditedIds: string[];
} {
  const { analysis, humanEditedIds, itemId, updates } = params;

  const nextItems = analysis.items.map((item) => {
    if (item.id !== itemId) return item;
    const nextStatus = updates.status ?? item.status;
    // Never mark a human-promoted item as verbatim-verified unless it already had a verified quote
    const nextVerified =
      nextStatus === "missing" ? false : item.verifiedExactMatch;
    return {
      ...item,
      ...updates,
      verifiedExactMatch: nextVerified,
    };
  });

  const nextDebt = calculateDecisionDebt(nextItems);
  const nextQuestions = pruneResolvedQuestions(analysis, nextItems);
  const nextEditedIds = humanEditedIds.includes(itemId)
    ? [...humanEditedIds]
    : [...humanEditedIds, itemId];

  return {
    humanEditedIds: nextEditedIds,
    analysis: {
      ...analysis,
      items: nextItems,
      questions: nextQuestions,
      decisionDebt: nextDebt,
      auditMetrics: {
        ...analysis.auditMetrics,
        totalConfirmed: nextItems.filter((item) => item.status === "confirmed")
          .length,
        verifiedQuotes: nextItems.filter((item) => item.verifiedExactMatch)
          .length,
      },
    },
  };
}

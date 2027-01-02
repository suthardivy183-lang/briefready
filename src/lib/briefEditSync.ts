import {
  calculateDecisionDebt,
  inferDefaultDebtTier,
  OPEN_DEBT_STATUSES,
} from "@/lib/decisionDebt";
import { enforceBriefInvariants } from "@/lib/enforceInvariants";
import {
  TO_BE_CONFIRMED,
  type BriefAnalysisResponse,
  type ChecklistItem,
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

export type PendingFieldConflicts = Partial<
  Record<EditableScalarBriefKey, string>
>;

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

const EDITABLE_SCALAR_KEYS: readonly EditableScalarBriefKey[] = [
  "projectType",
  "projectGoal",
  "targetDeadline",
  "pageOrScopeSize",
  "contentOwner",
  "budgetConstraint",
  "definitionOfDone",
];

function isEditableScalarKey(key: string): key is EditableScalarBriefKey {
  return (EDITABLE_SCALAR_KEYS as readonly string[]).includes(key);
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function pruneResolvedQuestions(
  analysis: BriefAnalysisResponse,
  nextItems: readonly EvidenceItem[],
): BriefAnalysisResponse["questions"] {
  const statusById = new Map(nextItems.map((item) => [item.id, item.status]));

  return analysis.questions.filter((question) => {
    if (question.resolvesItemIds.length === 0) {
      return true;
    }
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

export interface ReconcileTurnUpdateResult {
  analysis: BriefAnalysisResponse;
  humanEditedIds: string[];
  editedBriefFields: string[];
  manuallyConfirmedFields: string[];
  pendingFieldConflicts: PendingFieldConflicts;
}

/**
 * Non-destructively reconciles fresh Turn 2+ server verification against
 * existing human edits so manual Draft Brief edits, checked checklist boxes,
 * and "Added by you" deliverables are NEVER silently wiped out.
 *
 * When Turn 2 client evidence supplies a new confirmed value for a field the
 * freelancer previously edited, the freelancer's edit is kept non-destructively
 * and the new client value is surfaced in `pendingFieldConflicts` so the user
 * can choose "Apply client's" or "Keep mine".
 */
export function reconcileHumanEditsAfterFollowUp(params: {
  priorAnalysis: BriefAnalysisResponse;
  freshAnalysis: BriefAnalysisResponse;
  humanEditedIds: readonly string[];
  editedBriefFields: readonly string[];
  manuallyConfirmedFields: readonly string[];
  existingPendingConflicts?: PendingFieldConflicts;
}): ReconcileTurnUpdateResult {
  const {
    priorAnalysis,
    freshAnalysis,
    editedBriefFields,
    manuallyConfirmedFields,
  } = params;

  let workingAnalysis: BriefAnalysisResponse = {
    ...freshAnalysis,
    draftBrief: {
      ...freshAnalysis.draftBrief,
      confirmedConstraints: [...freshAnalysis.draftBrief.confirmedConstraints],
      outOfScopeExclusions: [...freshAnalysis.draftBrief.outOfScopeExclusions],
    },
    checklist: freshAnalysis.checklist.map((entry) => ({
      ...entry,
      source: entry.source ?? "extracted",
    })),
  };

  let workingHumanEditedIds: string[] = [];
  let workingEditedFields = [...editedBriefFields];
  let workingManuallyConfirmed = [...manuallyConfirmedFields];
  const pendingFieldConflicts: PendingFieldConflicts = {};

  // 1. Reconcile manually edited Draft Brief scalar fields
  for (const rawKey of editedBriefFields) {
    if (!isEditableScalarKey(rawKey)) continue;
    const userValue = priorAnalysis.draftBrief[rawKey].trim();
    if (!userValue || userValue === TO_BE_CONFIRMED) continue;

    const freshValue = workingAnalysis.draftBrief[rawKey].trim();
    const freshHasConcreteClientEvidence =
      freshValue.length > 0 && freshValue !== TO_BE_CONFIRMED;

    if (!freshHasConcreteClientEvidence) {
      // Turn 2 didn't touch this field: preserve human edit & re-apply Decision Debt sync
      const synced = applyBriefFieldEdit({
        analysis: workingAnalysis,
        humanEditedIds: workingHumanEditedIds,
        editedBriefFields: workingEditedFields,
        manuallyConfirmedFields: workingManuallyConfirmed,
        key: rawKey,
        value: userValue,
        wasPreviouslyTbc: manuallyConfirmedFields.includes(rawKey),
      });
      workingAnalysis = synced.analysis;
      workingHumanEditedIds = synced.humanEditedIds;
      workingEditedFields = synced.editedBriefFields;
      workingManuallyConfirmed = synced.manuallyConfirmedFields;
    } else if (normalizeText(freshValue) === normalizeText(userValue)) {
      // Client Turn 2 corroborated the exact same value — drop manual-only override badge
      workingEditedFields = workingEditedFields.filter((f) => f !== rawKey);
      workingManuallyConfirmed = workingManuallyConfirmed.filter(
        (f) => f !== rawKey,
      );
    } else {
      // Client Turn 2 introduced a DIFFERENT confirmed value: preserve user's edit non-destructively
      // and surface an explicit Apply / Keep mine conflict pill
      workingAnalysis = {
        ...workingAnalysis,
        draftBrief: {
          ...workingAnalysis.draftBrief,
          [rawKey]: userValue,
        },
      };
      pendingFieldConflicts[rawKey] = freshValue;
    }
  }

  // 2. Preserve checked-off `done` states (across exact text, shared quote, semantic topic bucket,
  //    or meaningful token overlap when AI rephrases a task between turns) and custom human-added deliverables
  const CHECKLIST_TOPIC_BUCKETS: ReadonlyArray<{ id: string; pattern: RegExp }> = [
    {
      id: "content_owner",
      pattern:
        /\b(?:copy|copywriting|images?|photos?|photography|assets?|logos?|content|ownership|owner|branding|footage|materials?)\b/i,
    },
    {
      id: "contact_form",
      pattern: /\b(?:contact\s+form|inquiry\s+form|lead\s+form|form)\b/i,
    },
    {
      id: "booking_flow",
      pattern: /\b(?:booking|appointment|calendar|calendly|scheduling)\b/i,
    },
    {
      id: "core_website_scope",
      pattern: /\b(?:pages?|screens?|website|site|landing\s+page|storefront|portal)\b/i,
    },
    {
      id: "visual_design",
      pattern: /\b(?:visual|design|theme|palette|style|figma|wireframes?|mockups?|typography)\b/i,
    },
    {
      id: "analytics_seo",
      pattern: /\b(?:analytics|ga4|seo|tracking|handoff\s+training)\b/i,
    },
  ];

  const CHECKLIST_STOPWORDS = new Set([
    "the",
    "and",
    "for",
    "with",
    "all",
    "confirm",
    "finalize",
    "define",
    "build",
    "create",
    "provide",
    "assign",
    "clarify",
    "setup",
    "set",
    "website",
    "project",
    "phase",
  ]);

  const extractChecklistTokens = (task: string): Set<string> => {
    const words = task.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
    return new Set(words.filter((w) => !CHECKLIST_STOPWORDS.has(w)));
  };

  const getChecklistBuckets = (task: string): string[] =>
    CHECKLIST_TOPIC_BUCKETS.filter((b) => b.pattern.test(task)).map((b) => b.id);

  const doneByTask = new Set<string>();
  const doneByQuote = new Set<string>();
  const doneExtractedItems: ChecklistItem[] = [];
  const humanChecklistItems: ChecklistItem[] = [];
  for (const prevItem of priorAnalysis.checklist) {
    if (prevItem.source === "human" || prevItem.id.startsWith("chk-custom-")) {
      humanChecklistItems.push({
        ...prevItem,
        source: "human",
        sourceQuote: null,
      });
      continue;
    }
    if (prevItem.done) {
      doneByTask.add(normalizeText(prevItem.task));
      if (prevItem.sourceQuote) {
        doneByQuote.add(normalizeText(prevItem.sourceQuote));
      }
      doneExtractedItems.push(prevItem);
    }
  }

  const matchesPriorDoneExtracted = (freshItem: ChecklistItem): boolean => {
    if (doneByTask.has(normalizeText(freshItem.task))) {
      return true;
    }
    if (
      freshItem.sourceQuote &&
      doneByQuote.has(normalizeText(freshItem.sourceQuote))
    ) {
      return true;
    }
    if (doneExtractedItems.length === 0) {
      return false;
    }

    const freshTokens = extractChecklistTokens(freshItem.task);
    const freshBuckets = getChecklistBuckets(freshItem.task);

    for (const prevDone of doneExtractedItems) {
      // Token Jaccard / overlap check (>= 0.4 or >= 2 shared domain words)
      const prevTokens = extractChecklistTokens(prevDone.task);
      if (freshTokens.size > 0 && prevTokens.size > 0) {
        let overlap = 0;
        for (const t of freshTokens) {
          if (prevTokens.has(t)) overlap += 1;
        }
        const union = freshTokens.size + prevTokens.size - overlap;
        if (overlap >= 2 || (union > 0 && overlap / union >= 0.4)) {
          return true;
        }
      }

      // Semantic topic-bucket match when AI rephrased a task (e.g. "Provide website copy and images" -> "Finalize content ownership")
      const prevBuckets = getChecklistBuckets(prevDone.task);
      const sharedBucket = freshBuckets.find((b) => prevBuckets.includes(b));
      if (sharedBucket) {
        const freshCountInBucket = workingAnalysis.checklist.filter((c) =>
          getChecklistBuckets(c.task).includes(sharedBucket),
        ).length;
        if (freshCountInBucket === 1) {
          return true;
        }
      }
    }

    return false;
  };

  const mergedChecklist: ChecklistItem[] = workingAnalysis.checklist.map(
    (item) => ({
      ...item,
      source: item.source ?? "extracted",
      done: item.done || matchesPriorDoneExtracted(item),
    }),
  );

  const existingTaskKeys = new Set(
    mergedChecklist.map((item) => normalizeText(item.task)),
  );
  for (const customItem of humanChecklistItems) {
    const key = normalizeText(customItem.task);
    if (!existingTaskKeys.has(key)) {
      mergedChecklist.push(customItem);
      existingTaskKeys.add(key);
    }
  }

  // 3. Preserve manually added constraints & exclusions, then run final brief invariants
  //    so stale deadlines, case/near-duplicate exclusions, and leaked NO-exclusions are never resurrected
  const mergedConstraints = [
    ...workingAnalysis.draftBrief.confirmedConstraints,
    ...priorAnalysis.draftBrief.confirmedConstraints,
  ];
  const mergedExclusions = [
    ...workingAnalysis.draftBrief.outOfScopeExclusions,
    ...priorAnalysis.draftBrief.outOfScopeExclusions,
  ];

  const enforced = enforceBriefInvariants({
    items: workingAnalysis.items,
    draftBrief: {
      ...workingAnalysis.draftBrief,
      confirmedConstraints: mergedConstraints,
      outOfScopeExclusions: mergedExclusions,
    },
    checklist: mergedChecklist,
    questions: workingAnalysis.questions,
    turns: workingAnalysis.turns,
  });

  workingAnalysis = {
    ...workingAnalysis,
    items: enforced.items,
    checklist: enforced.checklist,
    questions: enforced.questions,
    decisionDebt: enforced.decisionDebt,
    draftBrief: enforced.draftBrief,
    auditMetrics: {
      ...workingAnalysis.auditMetrics,
      totalConfirmed: enforced.items.filter((i) => i.status === "confirmed")
        .length,
      verifiedQuotes: enforced.items.filter((i) => i.verifiedExactMatch).length,
    },
  };

  return {
    analysis: workingAnalysis,
    humanEditedIds: workingHumanEditedIds,
    editedBriefFields: workingEditedFields,
    manuallyConfirmedFields: workingManuallyConfirmed,
    pendingFieldConflicts,
  };
}

import { describe, expect, it } from "vitest";
import {
  BriefAnalysisResponseSchema,
  ClientQuestionSchema,
  DEBT_TIER_WEIGHTS,
  DebtTierSchema,
  EvidenceItemSchema,
  ItemCategorySchema,
  ItemStatusSchema,
  LintSmellSchema,
  TO_BE_CONFIRMED,
  type BriefAnalysisResponse,
} from "@/types/brief";

function createValidAnalysisResponse(): BriefAnalysisResponse {
  return {
    turns: [
      {
        turnNumber: 1,
        speaker: "client",
        rawText:
          "Need a modern website for my clinic with appointment booking. Keep it simple and get it live ASAP.",
        maskedText:
          "Need a modern website for my clinic with appointment booking. Keep it simple and get it live ASAP.",
        timestamp: "2026-12-29T16:00:00.000Z",
      },
    ],
    lintSmells: [
      {
        id: "smell-1",
        ruleCode: "SUBJ_ADJ",
        category: "subjective_adjective",
        phrase: "modern",
        startOffset: 7,
        endOffset: 13,
        reason: "Subjective design adjective lacks measurable criteria.",
      },
      {
        id: "smell-2",
        ruleCode: "VAGUE_TIME",
        category: "vague_timeframe",
        phrase: "ASAP",
        startOffset: 92,
        endOffset: 96,
        reason: "ASAP does not specify a concrete target date.",
      },
    ],
    items: [
      {
        id: "item-1",
        title: "Clinic website with appointment booking",
        category: "deliverable",
        status: "confirmed",
        turnNumber: 1,
        summary: "Client requested a clinic website including appointment booking.",
        sourceQuote: "website for my clinic with appointment booking",
        startOffset: 14,
        endOffset: 60,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion:
          "WHEN a patient selects an available slot, THE SYSTEM SHALL record an appointment booking request.",
      },
      {
        id: "item-2",
        title: "Target launch date",
        category: "timeline",
        status: "missing",
        turnNumber: 1,
        summary: "No concrete launch date provided beyond ASAP.",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "not_applicable",
        isImplicit: true,
        riskReason: "Cannot schedule milestones without a calendar target.",
        debtTier: 1,
        earsCriterion: null,
      },
    ],
    draftBrief: {
      projectType: "Clinic website",
      projectGoal: "Website for clinic with appointment booking",
      targetDeadline: TO_BE_CONFIRMED,
      pageOrScopeSize: TO_BE_CONFIRMED,
      contentOwner: TO_BE_CONFIRMED,
      budgetConstraint: TO_BE_CONFIRMED,
      definitionOfDone: TO_BE_CONFIRMED,
      confirmedConstraints: ["Keep it simple"],
      outOfScopeExclusions: [],
    },
    checklist: [
      {
        id: "chk-1",
        task: "Implement appointment booking flow",
        status: "confirmed",
        sourceQuote: "appointment booking",
        done: false,
      },
      {
        id: "chk-2",
        task: "Confirm launch deadline with client",
        status: "tbc",
        sourceQuote: null,
        done: false,
      },
    ],
    questions: [
      {
        id: "q-1",
        tier: "blocker",
        question: "What is your target launch date?",
        quickOptions: [
          "Within 2 weeks",
          "Within 1 month",
          "Flexible / next quarter",
        ],
        resolvesItemIds: ["item-2"],
        whyItMatters: "Timeline determines scope phasing and staffing.",
      },
    ],
    decisionDebt: {
      estimationBlockers: 1,
      implementationBlockers: 0,
      designDeferrables: 0,
      totalDebtPoints: DEBT_TIER_WEIGHTS[1],
      readinessStatus: "BLOCKED_FOR_ESTIMATION",
    },
    auditMetrics: {
      totalConfirmed: 1,
      verifiedQuotes: 1,
      downgradedCount: 0,
      injectionAttemptDetected: false,
    },
    stateTransitions: [
      {
        itemId: "item-1",
        title: "Clinic website with appointment booking",
        fromStatus: "unverified",
        toStatus: "confirmed",
        evidenceQuote: "website for my clinic with appointment booking",
        turnNumber: 1,
      },
    ],
    mode: "live_ai",
  };
}

describe("brief data contracts", () => {
  it("parses a complete valid BriefAnalysisResponse payload", () => {
    const sample = createValidAnalysisResponse();
    const parsed = BriefAnalysisResponseSchema.parse(sample);

    expect(parsed.mode).toBe("live_ai");
    expect(parsed.items).toHaveLength(2);
    expect(parsed.decisionDebt.totalDebtPoints).toBe(3);
  });

  it("supports all declared ItemStatus and ItemCategory values", () => {
    const statuses = [
      "confirmed",
      "unclear",
      "missing",
      "conflict",
      "excluded",
      "unverified",
    ] as const;
    const categories = [
      "deliverable",
      "feature",
      "constraint",
      "timeline",
      "responsibility",
      "scope",
      "budget",
      "acceptance",
    ] as const;

    for (const status of statuses) {
      expect(ItemStatusSchema.parse(status)).toBe(status);
    }
    for (const category of categories) {
      expect(ItemCategorySchema.parse(category)).toBe(category);
    }
  });

  it("enforces DebtTier literal bounds (1, 2, 3) and maps exact weights", () => {
    expect(DebtTierSchema.parse(1)).toBe(1);
    expect(DebtTierSchema.parse(2)).toBe(2);
    expect(DebtTierSchema.parse(3)).toBe(3);
    expect(DebtTierSchema.safeParse(0).success).toBe(false);
    expect(DebtTierSchema.safeParse(4).success).toBe(false);

    expect(DEBT_TIER_WEIGHTS).toEqual({ 1: 3, 2: 2, 3: 1 });
  });

  it("rejects inverted character offsets in LintSmell and EvidenceItem", () => {
    const badSmell = LintSmellSchema.safeParse({
      id: "smell-bad",
      ruleCode: "OPEN_LIST",
      category: "open_list",
      phrase: "etc.",
      startOffset: 25,
      endOffset: 10,
      reason: "Open-ended list introduces unbounded scope.",
    });
    expect(badSmell.success).toBe(false);

    const badItem = EvidenceItemSchema.safeParse({
      id: "item-bad",
      title: "Bad offset item",
      category: "scope",
      status: "confirmed",
      turnNumber: 1,
      summary: "Summary",
      sourceQuote: "quote",
      startOffset: 30,
      endOffset: 12,
      verifiedExactMatch: true,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
    expect(badItem.success).toBe(false);
  });

  it("enforces 2 to 4 quickOptions on ClientQuestion", () => {
    const tooFew = ClientQuestionSchema.safeParse({
      id: "q-few",
      tier: "blocker",
      question: "What is the budget?",
      quickOptions: ["Under $5k"],
      resolvesItemIds: ["item-budget"],
      whyItMatters: "Budget constrains solution architecture.",
    });
    expect(tooFew.success).toBe(false);

    const tooMany = ClientQuestionSchema.safeParse({
      id: "q-many",
      tier: "design",
      question: "Preferred palette?",
      quickOptions: ["A", "B", "C", "D", "E"],
      resolvesItemIds: ["item-design"],
      whyItMatters: "Guides visual direction.",
    });
    expect(tooMany.success).toBe(false);
  });
});

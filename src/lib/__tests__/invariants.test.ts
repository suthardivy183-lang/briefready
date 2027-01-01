import { describe, expect, it } from "vitest";
import { reconcileHumanEditsAfterFollowUp } from "@/lib/briefEditSync";
import {
  cleanConfirmedConstraintsFinal,
  cleanDeliverablesChecklistFinal,
  deduplicateExclusionsFinal,
  enforceBriefInvariants,
  retireConfirmedAestheticSmells,
} from "@/lib/enforceInvariants";
import {
  TO_BE_CONFIRMED,
  type BriefAnalysisResponse,
  type ChecklistItem,
  type ClientQuestion,
  type DraftBrief,
  type EvidenceItem,
} from "@/types/brief";

function makeBaseBrief(overrides: Partial<DraftBrief> = {}): DraftBrief {
  return {
    projectType: "D2C protein bar website",
    projectGoal: "D2C protein bar website",
    targetDeadline: "Feb 28, 2027",
    pageOrScopeSize: "5 pages",
    contentOwner: "Rohan supplies product photos",
    budgetConstraint: "₹1,20,000",
    definitionOfDone: "Live on custom domain and mobile tested",
    confirmedConstraints: [],
    outOfScopeExclusions: [],
    ...overrides,
  };
}

describe("enforceBriefInvariants — Post-Processing Brief Assembly Guards", () => {
  it("1. deduplicates Out of Scope case-insensitively and collapses near-duplicates after all merges", () => {
    const deduped = deduplicateExclusionsFinal([
      "Subscription billing",
      "subscription billing",
      "Product shoots",
      "product shoots in your scope",
    ]);

    expect(deduped).toHaveLength(2);
    expect(deduped).toEqual(["Subscription billing", "Product shoots"]);

    // Also verifies the full 10 -> 6 PeakBites case
    const fullPeakBites = deduplicateExclusionsFinal([
      "Subscription billing",
      "subscription billing",
      "Mobile app",
      "mobile app",
      "Blog in Phase 1",
      "blog in Phase 1",
      "Product shoots",
      "product shoots in your scope",
      "Instagram Reels feed in Phase 2 strictly NOT in Phase 1",
      "strictly NOT in Phase 1",
      "Custom ERP sync",
    ]);

    expect(fullPeakBites).toHaveLength(6);
    expect(fullPeakBites).toEqual([
      "Subscription billing",
      "Mobile app",
      "Blog in Phase 1",
      "Product shoots",
      "Instagram Reels feed in Phase 2",
      "Custom ERP sync",
    ]);
  });

  it("2. purges stale deadlines, NO-exclusions, and subsumed UPI/COD rows from confirmedConstraints", () => {
    const exclusions = deduplicateExclusionsFinal([
      "NO subscription billing",
      "NO mobile app",
      "NO blog in Phase 1",
      "NO product shoots in scope",
    ]);

    const cleaned = cleanConfirmedConstraintsFinal(
      [
        "Launch before Feb 20, 2027",
        "NO blog in Phase 1",
        "NO subscription billing",
        "NO mobile app",
        "NO product shoots in scope",
        "Must support UPI and COD",
        "Support UPI",
        "Support COD",
        "Rohan will send photos by Feb 12, 2027",
        "Must run on Vercel",
      ],
      "Feb 28, 2027",
      exclusions,
    );

    expect(cleaned).not.toContain("Launch before Feb 20, 2027");
    expect(cleaned.some((c) => /blog|subscription|mobile app|product shoots/i.test(c))).toBe(
      false,
    );
    expect(cleaned).toContain("Must support UPI and COD");
    expect(cleaned).not.toContain("Support UPI");
    expect(cleaned).not.toContain("Support COD");
    // Legitimate asset handoff date and non-overlapping platform rule remain intact
    expect(cleaned).toContain("Rohan will send photos by Feb 12, 2027");
    expect(cleaned).toContain("Must run on Vercel");
  });

  it("3. auto-retires older aesthetic smells and visual-style questions once a visual reference is confirmed", () => {
    const items: EvidenceItem[] = [
      {
        id: "unclear-style-1",
        title: "Sleek and modern design style",
        category: "constraint",
        status: "unclear",
        turnNumber: 1,
        summary: 'Subjective design phrasing "sleek and modern" lacks visual references.',
        sourceQuote: "sleek and modern",
        startOffset: 10,
        endOffset: 26,
        verifiedExactMatch: true,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason: "Subjective adjectives require concrete references.",
        debtTier: 3,
        earsCriterion: null,
      },
      {
        id: "unclear-clean-1",
        title: 'Subjective requirement ("clean")',
        category: "constraint",
        status: "unclear",
        turnNumber: 1,
        summary: 'Gate 1 flagged "clean".',
        sourceQuote: "clean",
        startOffset: 30,
        endOffset: 35,
        verifiedExactMatch: true,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason: "Subjective adjective.",
        debtTier: 3,
        earsCriterion: null,
      },
      {
        id: "confirmed-visual-3",
        title: "Visual direction & brand reference",
        category: "constraint",
        status: "confirmed",
        turnNumber: 3,
        summary:
          "Vibrant energetic theme matching our protein branding (like wholetruthfoods.com).",
        sourceQuote:
          "vibrant energetic theme matching our protein branding (like wholetruthfoods.com)",
        startOffset: 0,
        endOffset: 80,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
    ];

    const questions: ClientQuestion[] = [
      {
        id: "q-design",
        tier: "design",
        question:
          "Do you have 1–2 reference websites or brand guidelines that define the visual feel you want?",
        quickOptions: [
          "Share reference URLs",
          "Editorial light theme",
          "Propose 2 directions",
        ],
        resolvesItemIds: ["unclear-style-1", "unclear-clean-1"],
        whyItMatters: "Replaces subjective adjectives.",
      },
    ];

    const retired = retireConfirmedAestheticSmells(items, questions);
    expect(retired.retiredIds).toEqual(["unclear-style-1", "unclear-clean-1"]);
    expect(
      retired.items.some((i) => /sleek|modern|clean/i.test(i.title)),
    ).toBe(false);
    expect(retired.questions).toHaveLength(0);

    // End-to-end via enforceBriefInvariants also recalculates Decision Debt to 0 / READY_TO_BUILD
    const enforced = enforceBriefInvariants({
      items,
      draftBrief: makeBaseBrief(),
      checklist: [],
      questions,
    });
    expect(enforced.items).toHaveLength(1);
    expect(enforced.questions).toHaveLength(0);
    expect(enforced.decisionDebt.totalDebtPoints).toBe(0);
    expect(enforced.decisionDebt.readinessStatus).toBe("READY_TO_BUILD");
  });

  it("4. keeps Deliverables Checklist actionable (excludes budget/timeline/DoD meta-items & strips 'Confirm ...' prefixes while preserving human items)", () => {
    const checklist: ChecklistItem[] = [
      {
        id: "chk-1",
        task: "Build 5-page D2C storefront",
        status: "confirmed",
        sourceQuote: "5-page D2C storefront",
        done: false,
        source: "extracted",
      },
      {
        id: "chk-meta-budget",
        task: "Confirm budget range with client",
        status: "tbc",
        sourceQuote: null,
        done: false,
        source: "extracted",
      },
      {
        id: "chk-meta-timeline",
        task: "Confirm target deadline with client",
        status: "tbc",
        sourceQuote: null,
        done: false,
        source: "extracted",
      },
      {
        id: "chk-meta-dod",
        task: "Agree on final sign-off criteria",
        status: "tbc",
        sourceQuote: null,
        done: false,
        source: "extracted",
      },
      {
        id: "chk-meta-dod2",
        task: "Definition of Done: Mobile responsive + deployed",
        status: "confirmed",
        sourceQuote: "Mobile responsive",
        done: false,
        source: "extracted",
      },
      {
        id: "chk-actionable-owner",
        task: "Confirm who supplies copy, logos & photos",
        status: "tbc",
        sourceQuote: null,
        done: false,
        source: "extracted",
      },
      {
        id: "chk-custom-1",
        task: "Confirm client domain DNS transfer",
        status: "tbc",
        sourceQuote: null,
        done: true,
        source: "human",
      },
    ];

    const cleaned = cleanDeliverablesChecklistFinal(checklist);
    expect(cleaned.map((c) => c.task)).toEqual([
      "Build 5-page D2C storefront",
      "Assign who supplies copy, logos & photos",
      "Confirm client domain DNS transfer",
    ]);
    expect(
      cleaned
        .filter((c) => c.source !== "human")
        .some((c) => /^confirm\s+/i.test(c.task)),
    ).toBe(false);
  });

  it("5. prevents Turn 2+ client reconciliation from resurrecting stale Turn 1 deadlines or case-mismatched duplicate exclusions", () => {
    const baseResponse = (brief: DraftBrief): BriefAnalysisResponse => ({
      turns: [
        {
          turnNumber: 1,
          speaker: "client",
          rawText: "Launch before Feb 20, 2027.",
          maskedText: "Launch before Feb 20, 2027.",
          timestamp: "2027-01-01T10:00:00.000Z",
        },
      ],
      lintSmells: [],
      items: [],
      draftBrief: brief,
      checklist: [],
      questions: [],
      decisionDebt: {
        estimationBlockers: 0,
        implementationBlockers: 0,
        designDeferrables: 0,
        totalDebtPoints: 0,
        readinessStatus: "READY_TO_BUILD",
      },
      auditMetrics: {
        totalConfirmed: 0,
        verifiedQuotes: 0,
        downgradedCount: 0,
        injectionAttemptDetected: false,
      },
      stateTransitions: [],
      mode: "live_ai",
      fallbackNotice: null,
    });

    const priorAnalysis = baseResponse(
      makeBaseBrief({
        targetDeadline: "Feb 20, 2027",
        confirmedConstraints: [
          "Launch before Feb 20, 2027",
          "Support UPI",
          "Support COD",
          "NO blog in Phase 1",
        ],
        outOfScopeExclusions: ["Subscription billing", "Product shoots"],
      }),
    );

    const freshAnalysis = baseResponse(
      makeBaseBrief({
        targetDeadline: "Feb 28, 2027",
        confirmedConstraints: ["Must support UPI and COD"],
        outOfScopeExclusions: [
          "subscription billing",
          "product shoots in your scope",
          "Blog in Phase 1",
        ],
      }),
    );

    const reconciled = reconcileHumanEditsAfterFollowUp({
      priorAnalysis,
      freshAnalysis,
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
    });

    expect(reconciled.analysis.draftBrief.targetDeadline).toBe("Feb 28, 2027");
    expect(reconciled.analysis.draftBrief.confirmedConstraints).toEqual([
      "Must support UPI and COD",
    ]);
    expect(reconciled.analysis.draftBrief.outOfScopeExclusions).toEqual([
      "Subscription billing",
      "Product shoots",
      "Blog in Phase 1",
    ]);
    expect(TO_BE_CONFIRMED).toBe("To be confirmed");
  });
});

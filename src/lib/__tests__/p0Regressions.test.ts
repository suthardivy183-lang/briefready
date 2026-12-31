import { describe, expect, it } from "vitest";
import { getSamplePresetById } from "@/data/samples";
import {
  deduplicateConfirmedSingletons,
  executeAnalyzePipeline,
} from "@/lib/ai/analyzePipeline";
import {
  applyBriefFieldEdit,
  reconcileHumanEditsAfterFollowUp,
} from "@/lib/briefEditSync";
import { applySameTurnContradictionGuard } from "@/lib/contradictionGuard";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import { lintRequirementsSmells } from "@/lib/smellLinter";
import { computeStateTransitions } from "@/lib/stateDiff";
import { TO_BE_CONFIRMED, type EvidenceItem } from "@/types/brief";

describe("Pass 2 P0 Architecture Regression Tests", () => {
  it("1. preserves manual brief edits, checked boxes, and 'Added by you' deliverables across Turn 2 and flags conflicting client evidence non-destructively", () => {
    const clinicMsg = getSamplePresetById("clinic-vague")!.message;
    const turn1 = runDeterministicFallback(clinicMsg);

    // User manually confirms Budget AND Target Deadline, checks a task, and adds a custom deliverable
    const editedBudget = applyBriefFieldEdit({
      analysis: turn1,
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
      key: "budgetConstraint",
      value: "$5,000 fixed cap",
      wasPreviouslyTbc: true,
    });
    const editedBoth = applyBriefFieldEdit({
      analysis: editedBudget.analysis,
      humanEditedIds: editedBudget.humanEditedIds,
      editedBriefFields: editedBudget.editedBriefFields,
      manuallyConfirmedFields: editedBudget.manuallyConfirmedFields,
      key: "targetDeadline",
      value: "March 1, 2027",
      wasPreviouslyTbc: true,
    });

    const priorAnalysis = {
      ...editedBoth.analysis,
      checklist: [
        ...editedBoth.analysis.checklist.map((c, idx) =>
          idx === 0 ? { ...c, done: true } : c,
        ),
        {
          id: "chk-custom-1",
          task: "Custom analytics & SEO audit",
          status: "tbc" as const,
          sourceQuote: null,
          done: true,
          source: "human" as const,
        },
      ],
    };

    // Turn 2 client reply confirms a DIFFERENT target deadline (Feb 15, 2027) and does NOT mention budget
    const freshTurn2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicMsg },
        {
          turnNumber: 2,
          rawText: "We need 5 pages and target launch is Feb 15, 2027.",
        },
      ],
      previousItems: priorAnalysis.items,
    });

    const reconciled = reconcileHumanEditsAfterFollowUp({
      priorAnalysis,
      freshAnalysis: freshTurn2,
      humanEditedIds: editedBoth.humanEditedIds,
      editedBriefFields: editedBoth.editedBriefFields,
      manuallyConfirmedFields: editedBoth.manuallyConfirmedFields,
    });

    // Unmentioned manual edit (Budget) is preserved cleanly
    expect(reconciled.analysis.draftBrief.budgetConstraint).toBe(
      "$5,000 fixed cap",
    );
    expect(reconciled.manuallyConfirmedFields).toContain("budgetConstraint");

    // Conflicting client evidence (Feb 15 vs user's March 1) preserves user's edit non-destructively AND surfaces conflict pill
    expect(reconciled.analysis.draftBrief.targetDeadline).toBe("March 1, 2027");
    expect(reconciled.pendingFieldConflicts.targetDeadline).toContain(
      "Feb 15, 2027",
    );

    // Custom human-added deliverable & checked state survive with explicit human provenance (never client-quoted)
    const customTask = reconciled.analysis.checklist.find(
      (c) => c.id === "chk-custom-1",
    );
    expect(customTask).toBeDefined();
    expect(customTask?.source).toBe("human");
    expect(customTask?.sourceQuote).toBeNull();
    expect(customTask?.done).toBe(true);

    // Checked box on the extracted task also survives
    const firstExtracted = reconciled.analysis.checklist.find(
      (c) => c.task === priorAnalysis.checklist[0]!.task,
    );
    expect(firstExtracted?.done).toBe(true);
  });

  it("2. emits a confirmed-to-confirmed value_updated diff for 'five-page' -> 'eight pages' with zero duplicate confirmed scope items", () => {
    const t1 = "We need a five-page website.";
    const r1 = runDeterministicFallback(t1);
    expect(r1.draftBrief.pageOrScopeSize.toLowerCase()).toContain("five-page");

    const r2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: t1 },
        { turnNumber: 2, rawText: "Actually, we now need eight pages." },
      ],
      previousItems: r1.items,
    });

    expect(r2.draftBrief.pageOrScopeSize.toLowerCase()).toContain("eight pages");

    const confirmedScopeItems = r2.items.filter(
      (i) => i.category === "scope" && i.status === "confirmed",
    );
    expect(confirmedScopeItems).toHaveLength(1);
    expect(confirmedScopeItems[0]?.sourceQuote?.toLowerCase()).toContain(
      "eight pages",
    );

    expect(r2.stateTransitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromStatus: "confirmed",
          toStatus: "confirmed",
          changeType: "value_updated",
          turnNumber: 2,
        }),
      ]),
    );

    // Also verify deduplicateConfirmedSingletons + computeStateTransitions directly for Live AI path
    const turn1Item: EvidenceItem = {
      id: "s1",
      title: "Deliverable scope / size",
      category: "scope",
      status: "confirmed",
      turnNumber: 1,
      summary: "Five-page website",
      sourceQuote: "five-page website",
      startOffset: 10,
      endOffset: 27,
      verifiedExactMatch: true,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    };
    const turn2Item: EvidenceItem = {
      ...turn1Item,
      id: "s2",
      turnNumber: 2,
      summary: "Eight pages",
      sourceQuote: "eight pages",
    };

    const deduped = deduplicateConfirmedSingletons([turn1Item, turn2Item]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.id).toBe("s2");

    const diffs = computeStateTransitions([turn1Item], deduped, 2);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({
      changeType: "value_updated",
      fromValue: "five-page website",
      toValue: "eight pages",
    });
  });

  it("3. catches same-turn conflicting dates (10 March 2027 vs 25 March 2027) in both Fallback and Live AI, locks deadline to To be confirmed, and asks clarifying question", async () => {
    const msg =
      "We need the website completed by 10 March 2027. The final delivery deadline is 25 March 2027.";

    // A) Offline Fallback path
    const fallbackRes = runDeterministicFallback(msg);
    const conflictItem = fallbackRes.items.find(
      (i) => i.category === "timeline" && i.status === "conflict",
    );
    expect(conflictItem).toBeDefined();
    expect(conflictItem?.debtTier).toBe(1);
    expect(conflictItem?.sourceQuote).toContain("10 March 2027");
    expect(conflictItem?.sourceQuote).toContain("25 March 2027");
    expect(fallbackRes.draftBrief.targetDeadline).toBe(TO_BE_CONFIRMED);
    expect(
      fallbackRes.questions.some(
        (q) =>
          q.id === "q-timeline" &&
          q.question.includes("10 March 2027") &&
          q.question.includes("25 March 2027"),
      ),
    ).toBe(true);

    // B) Live AI pipeline path (even if Pass A mistakenly confirmed only one date!)
    const liveRes = await executeAnalyzePipeline(
      { turns: [{ turnNumber: 1, rawText: msg }], maskPii: false },
      {
        apiKey: "fake-key",
        runPassA: async () => ({
          items: [
            {
              id: "ai-date",
              title: "Target deadline",
              category: "timeline",
              status: "confirmed",
              turnNumber: 1,
              summary: "25 March 2027",
              sourceQuote: "25 March 2027",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
              entailmentVerdict: "supported",
              isImplicit: false,
              riskReason: null,
              debtTier: null,
              earsCriterion: null,
            },
          ],
          draftBrief: {
            projectType: "website",
            projectGoal: "website",
            targetDeadline: "25 March 2027",
            pageOrScopeSize: TO_BE_CONFIRMED,
            contentOwner: TO_BE_CONFIRMED,
            budgetConstraint: TO_BE_CONFIRMED,
            definitionOfDone: TO_BE_CONFIRMED,
            confirmedConstraints: [],
            outOfScopeExclusions: [],
          },
          checklist: [],
          questions: [],
        }),
        runPassB: async () => [
          {
            itemId: "ai-date",
            entailment: "supported",
            reason: "Directly quoted.",
          },
        ],
      },
    );

    expect(liveRes.mode).toBe("live_ai");
    expect(liveRes.draftBrief.targetDeadline).toBe(TO_BE_CONFIRMED);
    expect(
      liveRes.items.some(
        (i) => i.category === "timeline" && i.status === "conflict",
      ),
    ).toBe(true);
    expect(liveRes.questions.some((q) => q.id === "q-timeline")).toBe(true);

    // C) Shared guard also catches same-turn conflicting fixed budgets
    const budgetGuard = applySameTurnContradictionGuard(
      [
        {
          turnNumber: 1,
          speaker: "client",
          rawText:
            "Our fixed budget is $2,000 for this site. Please keep the total budget cap at $6,000.",
          maskedText:
            "Our fixed budget is $2,000 for this site. Please keep the total budget cap at $6,000.",
          timestamp: "2026-12-31T00:00:00.000Z",
        },
      ],
      [],
      [],
    );
    expect(budgetGuard.addedConflictCategories).toContain("budget");
    expect(
      budgetGuard.items.some(
        (i) => i.category === "budget" && i.status === "conflict",
      ),
    ).toBe(true);
  });

  it("4. does NOT penalize a non-website video prompt with 'Page count' Tier-1 debt or website questions", () => {
    const videoPrompt =
      "I need a 60-second promotional video for my restaurant. I will provide raw footage. Add subtitles and background music. Deliver in vertical format by 20 February 2027.";

    const res = runDeterministicFallback(videoPrompt);

    expect(res.draftBrief.projectType.toLowerCase()).toContain(
      "promotional video",
    );
    expect(res.draftBrief.pageOrScopeSize.toLowerCase()).toMatch(
      /60-second|vertical format/,
    );
    expect(res.draftBrief.targetDeadline).toContain("20 February 2027");
    expect(res.draftBrief.contentOwner).toContain("I will provide raw footage");

    // Zero missing scope/page-count debt and zero website page-count questions
    expect(
      res.items.some(
        (i) =>
          i.category === "scope" &&
          (i.status === "missing" || i.status === "unclear"),
      ),
    ).toBe(false);
    expect(
      res.questions.some((q) => /pages|core screens/i.test(q.question)),
    ).toBe(false);
    expect(
      res.checklist.some((c) => /page count/i.test(c.task)),
    ).toBe(false);
  });

  it("5. flags Hinglish urgency and approximate-pricing signals ('jaldi', 'fatafat', 'around 15k', 'approx', 'roughly', 'tight budget') in smellLinter", () => {
    const hinglish =
      "Bhai ek simple website chahiye clinic ke liye, content hum denge, budget around 15k hai, tight budget hai, approx 4 weeks, roughly ready kar do, jaldi aur fatafat bana dena.";

    const smells = lintRequirementsSmells(hinglish);
    const phrases = smells.map((s) => s.phrase.toLowerCase());

    expect(phrases).toContain("simple");
    expect(phrases).toContain("around 15k");
    expect(phrases).toContain("tight budget");
    expect(phrases).toContain("approx");
    expect(phrases).toContain("roughly");
    expect(phrases).toContain("jaldi");
    expect(phrases).toContain("fatafat");

    // And in fallback analysis, 'around 15k' & 'jaldi' stay unclear (never fixed confirmed)
    const analysis = runDeterministicFallback(
      "Bhai ek simple website chahiye clinic ke liye, appointment ka option rakhna, content hum denge, budget around 15k hai, jaldi bana dena.",
    );
    expect(analysis.draftBrief.budgetConstraint).toBe(TO_BE_CONFIRMED);
    expect(analysis.draftBrief.targetDeadline).toBe(TO_BE_CONFIRMED);
    expect(
      analysis.items.find((i) => i.category === "budget")?.status,
    ).toBe("unclear");
    expect(
      analysis.items.find((i) => i.category === "timeline")?.status,
    ).toBe("unclear");
  });
});

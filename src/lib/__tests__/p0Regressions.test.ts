import { describe, expect, it, vi } from "vitest";
import type { GoogleGenAI } from "@google/genai";
import { compileMicroCardAnswers } from "@/components/ClientMicroCardModal";
import { getSamplePresetById } from "@/data/samples";
import {
  deduplicateConfirmedSingletons,
  executeAnalyzePipeline,
  mergeMissedGate1Smells,
  reconcileQuestionsWithUnresolvedItems,
  validateAnalyzeRequest,
} from "@/lib/ai/analyzePipeline";
import { runPassAExtract, sanitizeQuickOption } from "@/lib/ai/passAExtract";
import { runPassBAudit } from "@/lib/ai/passBVerify";
import {
  applyBriefFieldEdit,
  reconcileHumanEditsAfterFollowUp,
} from "@/lib/briefEditSync";
import {
  sanitizeDraftBrief,
  verifyExtractionAgainstSource,
} from "@/lib/citationVerifier";
import {
  applySameTurnContradictionGuard,
  isNegatedOrSupersededMention,
} from "@/lib/contradictionGuard";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import { maskSensitiveData } from "@/lib/piiMasker";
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

  it("6. eliminates superseded '1-page' contamination, deduplicates 'member login', and strips Quick-Reply label prefixes from draftBrief while preserving verbatim Evidence Ledger quotes", () => {
    const t1 = getSamplePresetById("fitness-contradictory")!.message;
    const t2 =
      "Scope: Full multi-module platform with revised timeline & budget. Target launch: Within 2–3 months. Budget: $7,500 – $20,000 (custom web app). Content owner: Client supplies rough notes; agency drafts final copy. Done means: Includes analytics, SEO basics, and team handoff training.";
    const t3 = "Visual style: Editorial light theme with neutral palette.";

    const r1 = runDeterministicFallback(t1);
    const r2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: t1 },
        { turnNumber: 2, rawText: t2 },
      ],
      previousItems: r1.items,
    });
    const r3 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: t1 },
        { turnNumber: 2, rawText: t2 },
        { turnNumber: 3, rawText: t3 },
      ],
      previousItems: r2.items,
    });

    for (const res of [r2, r3]) {
      // Zero "1-page" contamination in confirmed deliverables, projectType, projectGoal, or confirmed checklist
      expect(res.draftBrief.projectType).not.toMatch(/1-?page/i);
      expect(res.draftBrief.projectType).toBe(
        "Multi-module fitness studio web platform",
      );
      expect(res.draftBrief.projectGoal).not.toMatch(/1-?page/i);
      expect(res.draftBrief.projectGoal).toContain(
        "Multi-module fitness studio web platform",
      );

      const confirmedChecklist = res.checklist.filter(
        (c) => c.status === "confirmed",
      );
      expect(
        confirmedChecklist.some((c) => /1-?page/i.test(c.task)),
      ).toBe(false);
      expect(
        confirmedChecklist.some((c) =>
          c.task.includes("Multi-module fitness studio web platform"),
        ),
      ).toBe(true);

      // Superseded Turn 1 "1-page" item is NOT confirmed — marked excluded instead
      expect(
        res.items.some(
          (i) =>
            i.status === "confirmed" &&
            /1-?page/i.test(`${i.sourceQuote ?? ""} ${i.summary}`),
        ),
      ).toBe(false);
      expect(
        res.items.some(
          (i) =>
            i.status === "excluded" &&
            i.turnNumber === 1 &&
            /1-?page/i.test(i.sourceQuote ?? ""),
        ),
      ).toBe(true);

      // Zero duplicate "member login" in projectGoal, items, or checklist
      const goalLoginMatches =
        res.draftBrief.projectGoal.match(/member\s+login/gi) ?? [];
      expect(goalLoginMatches).toHaveLength(1);
      const loginItems = res.items.filter(
        (i) =>
          i.category === "feature" &&
          /login/i.test(`${i.title} ${i.sourceQuote ?? ""}`),
      );
      expect(loginItems).toHaveLength(1);
      expect(loginItems[0]?.sourceQuote?.toLowerCase()).toBe(
        "member login portal",
      );

      // Every confirmed/excluded item still verifies 100% verbatim in its turn
      for (const item of res.items) {
        if (item.status === "confirmed" || item.status === "excluded") {
          expect(item.verifiedExactMatch).toBe(true);
          expect(item.sourceQuote).not.toBeNull();
          const turnText =
            res.turns.find((t) => t.turnNumber === item.turnNumber)?.rawText ??
            "";
          expect(
            turnText.slice(item.startOffset!, item.endOffset!),
          ).toBe(item.sourceQuote);
        }
      }

      // Redundant Quick-Reply label prefixes stripped from draftBrief fields
      expect(res.draftBrief.pageOrScopeSize).toBe(
        "Full multi-module platform with revised timeline & budget",
      );
      expect(res.draftBrief.targetDeadline).toBe("Within 2–3 months");
      expect(res.draftBrief.budgetConstraint).not.toMatch(/^Budget:\s*/i);
      expect(res.draftBrief.contentOwner).toBe(
        "Client supplies rough notes; agency drafts final copy",
      );
      expect(res.draftBrief.definitionOfDone).toBe(
        "Includes analytics, SEO basics, and team handoff training",
      );
    }

    // Visual style prefix stripped in draftBrief.confirmedConstraints while kept verbatim in Evidence Ledger
    expect(r3.draftBrief.confirmedConstraints).toContain(
      "Editorial light theme with neutral palette",
    );
    expect(
      r3.draftBrief.confirmedConstraints.some((c) =>
        /^Visual style:\s*/i.test(c),
      ),
    ).toBe(false);
    const visualItem = r3.items.find(
      (i) => i.category === "constraint" && i.turnNumber === 3,
    );
    expect(visualItem?.sourceQuote).toBe(
      "Visual style: Editorial light theme with neutral palette",
    );
    expect(visualItem?.verifiedExactMatch).toBe(true);
  });

  it("7. enforces superseded scope cleanup, feature dedupe, and label-prefix stripping in Live AI pipeline too", async () => {
    const t1 = getSamplePresetById("fitness-contradictory")!.message;
    const t2 =
      "Scope: Full multi-module platform with revised timeline & budget. Target launch: Within 2–3 months.";

    const liveRes = await executeAnalyzePipeline(
      {
        turns: [
          { turnNumber: 1, rawText: t1 },
          { turnNumber: 2, rawText: t2 },
        ],
        maskPii: false,
      },
      {
        apiKey: "fake-key",
        runPassA: async () => ({
          items: [
            {
              id: "ai-deliv-old",
              title: "Primary deliverable",
              category: "deliverable",
              status: "confirmed",
              turnNumber: 1,
              summary: "1-page landing page for our fitness studio",
              sourceQuote: "1-page landing page for our fitness studio",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
              entailmentVerdict: "supported",
              isImplicit: false,
              riskReason: null,
              debtTier: null,
              earsCriterion: null,
            },
            {
              id: "ai-scope-new",
              title: "Resolved scope",
              category: "scope",
              status: "confirmed",
              turnNumber: 2,
              summary: "Full multi-module platform",
              sourceQuote:
                "Scope: Full multi-module platform with revised timeline & budget",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
              entailmentVerdict: "supported",
              isImplicit: false,
              riskReason: null,
              debtTier: null,
              earsCriterion: null,
            },
            {
              id: "ai-login-1",
              title: "Member login portal",
              category: "feature",
              status: "confirmed",
              turnNumber: 1,
              summary: "Member login portal",
              sourceQuote: "member login portal",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
              entailmentVerdict: "supported",
              isImplicit: false,
              riskReason: null,
              debtTier: null,
              earsCriterion: null,
            },
            {
              id: "ai-login-2",
              title: "User login",
              category: "feature",
              status: "confirmed",
              turnNumber: 1,
              summary: "member login",
              sourceQuote: "member login",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
              entailmentVerdict: "supported",
              isImplicit: false,
              riskReason: null,
              debtTier: null,
              earsCriterion: null,
            },
            {
              id: "ai-date",
              title: "Target launch date",
              category: "timeline",
              status: "confirmed",
              turnNumber: 2,
              summary: "Within 2–3 months",
              sourceQuote: "Target launch: Within 2–3 months",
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
            projectType: "1-page landing page for our fitness studio",
            projectGoal:
              "1-page landing page (member login portal, member login)",
            targetDeadline: "Target launch: Within 2–3 months",
            pageOrScopeSize:
              "Scope: Full multi-module platform with revised timeline & budget",
            contentOwner: TO_BE_CONFIRMED,
            budgetConstraint: TO_BE_CONFIRMED,
            definitionOfDone: TO_BE_CONFIRMED,
            confirmedConstraints: [],
            outOfScopeExclusions: [],
          },
          checklist: [
            {
              id: "c1",
              task: "Build 1-page landing page for our fitness studio",
              status: "confirmed",
              sourceQuote: "1-page landing page for our fitness studio",
              done: false,
              source: "extracted",
            },
            {
              id: "c2",
              task: "Build member login portal",
              status: "confirmed",
              sourceQuote: "member login portal",
              done: false,
              source: "extracted",
            },
          ],
          questions: [],
        }),
        runPassB: async (verifiedItems) =>
          verifiedItems
            .filter((i) => i.status === "confirmed")
            .map((i) => ({
              itemId: i.id,
              entailment: "supported" as const,
              reason: "Directly quoted.",
            })),
      },
    );

    expect(liveRes.mode).toBe("live_ai");
    expect(liveRes.draftBrief.projectType).not.toMatch(/1-?page/i);
    expect(liveRes.draftBrief.projectGoal).not.toMatch(/1-?page/i);
    expect(liveRes.draftBrief.pageOrScopeSize).toBe(
      "Full multi-module platform with revised timeline & budget",
    );
    expect(liveRes.draftBrief.targetDeadline).toBe("Within 2–3 months");
    expect(
      liveRes.checklist.some(
        (c) => c.status === "confirmed" && /1-?page/i.test(c.task),
      ),
    ).toBe(false);
    expect(
      liveRes.items.filter(
        (i) => i.category === "feature" && i.status === "confirmed",
      ),
    ).toHaveLength(1);
    expect(
      liveRes.items.find((i) => i.id === "ai-deliv-old")?.status,
    ).toBe("excluded");
  });

  it("8. negation-aware date conflict detection resolves 'lock Feb 10, 2027 as the final launch date (ignore Jan 25)' without re-triggering a conflict", () => {
    const clinicMsg = getSamplePresetById("clinic-vague")!.message;

    // Turn 2 introduces an actual conflict between Jan 25 and Feb 10
    const r2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicMsg },
        {
          turnNumber: 2,
          rawText:
            "We want to go live Jan 25, 2027, actually launch date is Feb 10, 2027. Budget is $4,000.",
        },
      ],
    });
    expect(
      r2.items.some(
        (i) => i.category === "timeline" && i.status === "conflict",
      ),
    ).toBe(true);
    expect(r2.draftBrief.targetDeadline).toBe(TO_BE_CONFIRMED);

    // Turn 3 resolves the conflict by explicitly negating Jan 25
    const r3 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicMsg },
        {
          turnNumber: 2,
          rawText:
            "We want to go live Jan 25, 2027, actually launch date is Feb 10, 2027. Budget is $4,000.",
        },
        {
          turnNumber: 3,
          rawText:
            "Let's lock Feb 10, 2027 as the final launch date (ignore Jan 25).",
        },
      ],
      previousItems: r2.items,
    });

    expect(
      r3.items.some(
        (i) => i.category === "timeline" && i.status === "conflict",
      ),
    ).toBe(false);
    expect(r3.draftBrief.targetDeadline).toContain("Feb 10, 2027");
    expect(r3.draftBrief.targetDeadline).not.toContain("Jan 25");
    expect(r3.questions.map((q) => q.id)).not.toContain("q-timeline");

    // Verify all explicit negation/superseding cues suppress false date conflicts
    const negatedPhrases = [
      "Final launch is Feb 10, 2027 (ignore Jan 25).",
      "Target launch Feb 10, 2027, not Jan 25.",
      "Deliver on Feb 10, 2027 instead of Jan 25.",
      "Scratch Jan 25 — target launch is Feb 10, 2027.",
      "Drop Jan 25, lock Feb 10, 2027.",
      "Launch Feb 10, 2027 rather than Jan 25.",
      "Cancel Jan 25; final launch is Feb 10, 2027.",
    ];
    for (const phrase of negatedPhrases) {
      const idx = phrase.indexOf("Jan 25");
      expect(isNegatedOrSupersededMention(phrase, idx)).toBe(true);
      const guard = applySameTurnContradictionGuard(
        [
          {
            turnNumber: 1,
            speaker: "client",
            rawText: phrase,
            maskedText: phrase,
            timestamp: "2026-12-31T00:00:00.000Z",
          },
        ],
        [],
        [],
      );
      expect(guard.addedConflictCategories).not.toContain("timeline");
    }
  });

  it("9. clause-scoped exclusion extraction confirms positive requirements before '—' and marks ONLY the negative clause as excluded", () => {
    const clinicMsg = getSamplePresetById("clinic-vague")!.message;
    const reply =
      "Simple request form, receptionist confirms on WhatsApp — NO online payments, NO login portal, NO blog.";

    const res = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicMsg },
        { turnNumber: 2, rawText: reply },
      ],
    });

    const bookingItem = res.items.find(
      (i) =>
        i.category === "feature" &&
        i.title.toLowerCase().includes("booking workflow"),
    );
    expect(bookingItem).toBeDefined();
    expect(bookingItem?.status).toBe("confirmed");
    expect(bookingItem?.verifiedExactMatch).toBe(true);
    expect(bookingItem?.sourceQuote).toBe(
      "Simple request form, receptionist confirms on WhatsApp",
    );

    const excludedItems = res.items.filter((i) => i.status === "excluded");
    expect(excludedItems).toHaveLength(1);
    expect(excludedItems[0]?.sourceQuote).toBe(
      "NO online payments, NO login portal, NO blog",
    );
    expect(excludedItems[0]?.verifiedExactMatch).toBe(true);
    expect(res.draftBrief.outOfScopeExclusions).toEqual([
      "NO online payments, NO login portal, NO blog",
    ]);
    expect(
      res.draftBrief.outOfScopeExclusions.some((e) =>
        /request form|whatsapp/i.test(e),
      ),
    ).toBe(false);

    // Also verify semicolon, ", but ", and "strictly no" / "without" clause boundaries
    const multiBoundary = runDeterministicFallback(
      "Build a 4-page clinic website; strictly no blog, but keep contact form. Simple inquiry form, without online payments.",
    );
    expect(multiBoundary.draftBrief.outOfScopeExclusions).toContain(
      "strictly no blog",
    );
    expect(multiBoundary.draftBrief.outOfScopeExclusions).toContain(
      "without online payments",
    );
    expect(
      multiBoundary.draftBrief.outOfScopeExclusions.some((e) =>
        /4-page|inquiry form/i.test(e),
      ),
    ).toBe(false);
  });

  it("10. resolves previousQuestions shorthand replies (1B, 4A, 4B, 5C) and handles the full combined Clinic Turn 3 stress-test reply end-to-end", async () => {
    const clinicTurn1 = getSamplePresetById("clinic-vague")!.message;
    const r1 = runDeterministicFallback(clinicTurn1);

    // Turn 1 Clinic questions: 1=q-scope, 2=q-timeline, 3=q-budget, 4=q-booking-workflow, 5=q-content-owner
    expect(r1.questions.map((q) => q.id)).toEqual([
      "q-scope",
      "q-timeline",
      "q-budget",
      "q-booking-workflow",
      "q-content-owner",
    ]);

    // Part A: Pure WhatsApp shorthand reply "1B, 4A, 5C" resolves against Turn 1 questions
    const shorthandTurn2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicTurn1 },
        { turnNumber: 2, rawText: "1B, 4A, 5C" },
      ],
      previousItems: r1.items,
      previousQuestions: r1.questions,
    });
    expect(shorthandTurn2.draftBrief.pageOrScopeSize).toBe(
      "3–5 core marketing pages",
    );
    expect(shorthandTurn2.draftBrief.contentOwner).toBe(
      "Need full copywriting and stock/custom visual sourcing",
    );
    const booking4A = shorthandTurn2.items.find(
      (i) => i.title === "Appointment booking workflow",
    );
    expect(booking4A?.status).toBe("confirmed");
    expect(booking4A?.sourceQuote).toBe("4A");
    expect(booking4A?.verifiedExactMatch).toBe(true);
    expect(booking4A?.summary).toContain("Embed Calendly / Cal.com");
    expect(shorthandTurn2.questions.map((q) => q.id)).not.toContain("q-scope");
    expect(shorthandTurn2.questions.map((q) => q.id)).not.toContain(
      "q-booking-workflow",
    );
    expect(shorthandTurn2.questions.map((q) => q.id)).not.toContain(
      "q-content-owner",
    );

    // Part B: Full 3-turn Clinic stress test combining ALL 3 bug fixes in Turn 3
    const clinicTurn2 =
      "We need it live Jan 25, 2027, actually launch date is Feb 10, 2027. Budget is $4,000.";
    const conflictTurn2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicTurn1 },
        { turnNumber: 2, rawText: clinicTurn2 },
      ],
      previousItems: r1.items,
      previousQuestions: r1.questions,
    });
    // Turn 2 remaining questions: 1=q-timeline (conflict), 2=q-scope, 3=q-booking-workflow, 4=q-content-owner, 5=q-dod
    expect(conflictTurn2.questions.map((q) => q.id)).toEqual([
      "q-timeline",
      "q-scope",
      "q-booking-workflow",
      "q-content-owner",
      "q-dod",
    ]);

    const clinicTurn3 =
      "2B, 4B, 5C — lock Feb 10, 2027 as the final launch date (ignore Jan 25). Simple request form, receptionist confirms on WhatsApp — NO online payments, NO login portal, NO blog.";

    const validation = validateAnalyzeRequest({
      turns: [
        { turnNumber: 1, rawText: clinicTurn1 },
        { turnNumber: 2, rawText: clinicTurn2 },
        { turnNumber: 3, rawText: clinicTurn3 },
      ],
      maskPii: false,
      previousItems: conflictTurn2.items,
      previousQuestions: conflictTurn2.questions,
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;

    const turn3Result = await executeAnalyzePipeline(validation.data, {
      apiKey: null, // tests deterministic fallback orchestration via analyzePipeline
    });

    // 1. Negated Jan 25 does NOT trigger a date conflict; Feb 10, 2027 is confirmed
    expect(
      turn3Result.items.some(
        (i) => i.category === "timeline" && i.status === "conflict",
      ),
    ).toBe(false);
    expect(turn3Result.draftBrief.targetDeadline).toContain("Feb 10, 2027");
    expect(turn3Result.draftBrief.targetDeadline).not.toContain("Jan 25");

    // 2. Clause-scoped exclusion keeps positive booking form confirmed and excludes ONLY the NO-list
    const turn3Booking = turn3Result.items.find(
      (i) => i.title === "Appointment booking workflow",
    );
    expect(turn3Booking?.status).toBe("confirmed");
    expect(turn3Booking?.sourceQuote).toBe(
      "Simple request form, receptionist confirms on WhatsApp",
    );
    expect(turn3Result.draftBrief.outOfScopeExclusions).toEqual([
      "NO online payments, NO login portal, NO blog",
    ]);

    // 3. Shorthand answers 2B, 4B, 5C mapped cleanly against Turn 2 previousQuestions
    expect(turn3Result.draftBrief.pageOrScopeSize).toBe(
      "3–5 core marketing pages",
    );
    expect(turn3Result.draftBrief.contentOwner).toBe(
      "Client supplies rough notes; agency drafts final copy",
    );
    expect(turn3Result.draftBrief.definitionOfDone).toBe(
      "Includes analytics, SEO basics, and team handoff training",
    );
    expect(turn3Result.decisionDebt.estimationBlockers).toBe(0);
    expect(turn3Result.decisionDebt.implementationBlockers).toBe(0);
    expect(turn3Result.questions.map((q) => q.id)).toEqual(["q-design"]);

    // Every confirmed & excluded item still slices 100% verbatim in its turn
    for (const item of turn3Result.items) {
      if (item.status === "confirmed" || item.status === "excluded") {
        expect(item.verifiedExactMatch).toBe(true);
        const turnText =
          turn3Result.turns.find((t) => t.turnNumber === item.turnNumber)
            ?.rawText ?? "";
        expect(turnText.slice(item.startOffset!, item.endOffset!)).toBe(
          item.sourceQuote,
        );
      }
    }

    // Part C: Verify Live AI executeAnalyzePipeline forwards previousQuestions to BOTH Pass A and Pass B
    let passAReceivedQuestions: number | undefined;
    let passBReceivedQuestions: number | undefined;
    const liveShorthand = await executeAnalyzePipeline(
      {
        turns: [
          { turnNumber: 1, rawText: clinicTurn1 },
          { turnNumber: 2, rawText: "1B, 4B, 5C" },
        ],
        maskPii: false,
        previousQuestions: r1.questions,
      },
      {
        apiKey: "fake-key",
        runPassA: async (_turns, _smells, _inj, options) => {
          passAReceivedQuestions = options.previousQuestions?.length;
          return {
            items: [
              {
                id: "ai-scope-1b",
                title: "Deliverable scope / size",
                category: "scope",
                status: "confirmed",
                turnNumber: 2,
                summary: 'Client selected [1B]: "3–5 core marketing pages".',
                sourceQuote: "1B",
                startOffset: null,
                endOffset: null,
                verifiedExactMatch: false,
                entailmentVerdict: "supported",
                isImplicit: false,
                riskReason: null,
                debtTier: null,
                earsCriterion: null,
              },
              {
                id: "ai-booking-4b",
                title: "Appointment booking workflow",
                category: "feature",
                status: "confirmed",
                turnNumber: 2,
                summary:
                  'Client selected [4B]: "Simple appointment request form".',
                sourceQuote: "4B",
                startOffset: null,
                endOffset: null,
                verifiedExactMatch: false,
                entailmentVerdict: "supported",
                isImplicit: false,
                riskReason: null,
                debtTier: null,
                earsCriterion:
                  "WHEN a visitor requests an appointment, THE SYSTEM SHALL submit a simple appointment request form.",
              },
              {
                id: "ai-owner-5c",
                title: "Content and asset owner",
                category: "responsibility",
                status: "confirmed",
                turnNumber: 2,
                summary:
                  'Client selected [5C]: "Need full copywriting and stock/custom visual sourcing".',
                sourceQuote: "5C",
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
              projectType: "clinic website",
              projectGoal: "clinic website with appointment booking",
              targetDeadline: TO_BE_CONFIRMED,
              pageOrScopeSize: "3–5 core marketing pages",
              contentOwner:
                "Need full copywriting and stock/custom visual sourcing",
              budgetConstraint: TO_BE_CONFIRMED,
              definitionOfDone: TO_BE_CONFIRMED,
              confirmedConstraints: [],
              outOfScopeExclusions: [],
            },
            checklist: [],
            questions: [],
          };
        },
        runPassB: async (verifiedItems, options) => {
          passBReceivedQuestions = options.previousQuestions?.length;
          return verifiedItems
            .filter((i) => i.status === "confirmed")
            .map((i) => ({
              itemId: i.id,
              entailment: "supported" as const,
              reason: "Matches exact numbered option.",
            }));
        },
      },
    );

    expect(passAReceivedQuestions).toBe(5);
    expect(passBReceivedQuestions).toBe(5);
    expect(liveShorthand.mode).toBe("live_ai");
    expect(liveShorthand.draftBrief.pageOrScopeSize).toBe(
      "3–5 core marketing pages",
    );
    expect(liveShorthand.draftBrief.contentOwner).toBe(
      "Need full copywriting and stock/custom visual sourcing",
    );
    expect(
      liveShorthand.items.find((i) => i.id === "ai-booking-4b")
        ?.verifiedExactMatch,
    ).toBe(true);
  });

  it("11. mergeMissedGate1Smells keeps 'modern'/'simple' unclear when unanswered, but clears them (plus 'cheap', 'fast', 'ASAP', 'etc.') once Turn 2 confirms concrete replacements", () => {
    const t1 =
      "Need a modern, simple website, cheap and fast, live ASAP with booking, etc.";
    const t2WithoutDesign =
      "We need 5 pages. Target launch is Feb 15, 2027. Budget is $4,000.";
    const t2WithDesign =
      "We need 5 pages. Target launch is Feb 15, 2027. Budget is $4,000. Visual style: Clean editorial light theme with minimal animations.";

    const t1Smells = lintRequirementsSmells(t1);
    const t2DesignSmells = lintRequirementsSmells(t2WithDesign);

    const confirmedTurn2Base: EvidenceItem[] = [
      {
        id: "scope-2",
        title: "Deliverable scope",
        category: "scope",
        status: "confirmed",
        turnNumber: 2,
        summary: "5 pages",
        sourceQuote: "5 pages",
        startOffset: 8,
        endOffset: 15,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
      {
        id: "timeline-2",
        title: "Target launch date",
        category: "timeline",
        status: "confirmed",
        turnNumber: 2,
        summary: "Feb 15, 2027",
        sourceQuote: "Target launch is Feb 15, 2027",
        startOffset: 17,
        endOffset: 46,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
      {
        id: "budget-2",
        title: "Budget constraint",
        category: "budget",
        status: "confirmed",
        turnNumber: 2,
        summary: "$4,000",
        sourceQuote: "Budget is $4,000",
        startOffset: 48,
        endOffset: 64,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
    ];

    // A) Without visual direction confirmed in Turn 2: ASAP, fast, cheap, etc. clear — but modern & simple MUST remain unclear!
    const mergedNoDesign = mergeMissedGate1Smells(confirmedTurn2Base, [
      { turnNumber: 1, smells: t1Smells },
      { turnNumber: 2, smells: lintRequirementsSmells(t2WithoutDesign) },
    ]);
    const unclearNoDesign = mergedNoDesign
      .filter((i) => i.status === "unclear")
      .map((i) => i.sourceQuote?.toLowerCase());
    expect(unclearNoDesign).toContain("modern");
    expect(unclearNoDesign).toContain("simple");
    expect(unclearNoDesign).not.toContain("asap");
    expect(unclearNoDesign).not.toContain("fast");
    expect(unclearNoDesign).not.toContain("cheap");
    expect(unclearNoDesign).not.toContain("etc.");

    // B) With visual direction confirmed in Turn 2: modern & simple ALSO clear, AND "Clean"/"minimal" inside the confirmed Turn 2 design choice are NOT re-flagged!
    const confirmedWithDesign: EvidenceItem[] = [
      ...confirmedTurn2Base,
      {
        id: "design-2",
        title: "Visual style & design direction",
        category: "constraint",
        status: "confirmed",
        turnNumber: 2,
        summary: "Clean editorial light theme with minimal animations",
        sourceQuote:
          "Visual style: Clean editorial light theme with minimal animations",
        startOffset: 66,
        endOffset: 131,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
    ];

    const mergedWithDesign = mergeMissedGate1Smells(confirmedWithDesign, [
      { turnNumber: 1, smells: t1Smells },
      { turnNumber: 2, smells: t2DesignSmells },
    ]);
    expect(mergedWithDesign.filter((i) => i.status === "unclear")).toHaveLength(
      0,
    );
  });

  it("12. keeps questions synced with unresolved items, clears Turn 1 'etc.' on Turn 2 deliverable confirmation, prefixes DoD-with-'launch' as 'Done means:', and blocks cross-category stateDiff collisions", () => {
    // A) Open-ended list ("etc.") clears when Turn 2 confirms a scope-defining deliverable
    const t1 =
      "Build a super simple 1-page landing page for our fitness studio, cheap and fast by Friday. Must include full e-commerce checkout, member login portal, weekly blog CMS, trainer booking calendar, and mobile app sync, etc.";
    const t1Smells = lintRequirementsSmells(t1);
    const turn2Deliverable: EvidenceItem[] = [
      {
        id: "deliv-2",
        title: "Phase 2 multi-page platform",
        category: "deliverable",
        status: "confirmed",
        turnNumber: 2,
        summary: "Phase 2: Multi-page site with booking & e-commerce (timeline adjusted)",
        sourceQuote:
          "Phase 2: Multi-page site with booking & e-commerce (timeline adjusted)",
        startOffset: 7,
        endOffset: 76,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
    ];
    const mergedAfterDeliverable = mergeMissedGate1Smells(turn2Deliverable, [
      { turnNumber: 1, smells: t1Smells },
    ]);
    expect(
      mergedAfterDeliverable.some(
        (i) => i.status === "unclear" && i.sourceQuote?.toLowerCase() === "etc.",
      ),
    ).toBe(false);

    // B) Never return 0 questions while unresolved items still exist (e.g., Gate 1 added "simple" after Pass A returned questions: [])
    const reconciledQuestions = reconcileQuestionsWithUnresolvedItems(
      mergedAfterDeliverable,
      [],
    );
    expect(reconciledQuestions.length).toBeGreaterThan(0);
    expect(reconciledQuestions.length).toBeLessThanOrEqual(5);
    expect(reconciledQuestions.some((q) => q.id === "q-design")).toBe(true);

    // And when 0 unresolved items remain, stale questions are pruned to []
    expect(
      reconcileQuestionsWithUnresolvedItems(turn2Deliverable, reconciledQuestions),
    ).toEqual([]);

    // C) Micro-card Definition-of-Done question containing "launch" must prefix "Done means:", NOT "Target launch:"
    const compiled = compileMicroCardAnswers(
      [
        {
          id: "q-timeline",
          tier: "blocker",
          question: "What concrete target launch date are you aiming for?",
          quickOptions: ["Within 3 months", "Within 6 weeks"],
          resolvesItemIds: [],
          whyItMatters: "Timeline",
        },
        {
          id: "ai-q-dod",
          tier: "important",
          question:
            "What criteria must be met before launch to consider Phase 1 complete?",
          quickOptions: ["All of the above", "Tested on staging"],
          resolvesItemIds: [],
          whyItMatters: "Acceptance",
        },
      ],
      {
        "q-timeline": { selectedOption: "Within 3 months", customNote: "" },
        "ai-q-dod": { selectedOption: "All of the above", customNote: "" },
      },
    );
    expect(compiled).toBe(
      "Target launch: Within 3 months. Done means: All of the above.",
    );

    // D) Cross-category confirmed items (deliverable mentioning "timeline adjusted" vs timeline "Within 3 months") must NOT collide in stateDiff
    const prevItems: EvidenceItem[] = [
      ...turn2Deliverable,
      {
        id: "tl-1",
        title: "Target launch date",
        category: "timeline",
        status: "unclear",
        turnNumber: 1,
        summary: "Vague deadline by Friday",
        sourceQuote: "by Friday",
        startOffset: 75,
        endOffset: 84,
        verifiedExactMatch: true,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason: "Unclear deadline",
        debtTier: 1,
        earsCriterion: null,
      },
    ];
    const currItems: EvidenceItem[] = [
      ...turn2Deliverable,
      {
        id: "tl-3",
        title: "Target launch Within 3 months",
        category: "timeline",
        status: "confirmed",
        turnNumber: 3,
        summary: "Target launch within 3 months",
        sourceQuote: "Within 3 months",
        startOffset: 15,
        endOffset: 30,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
    ];
    const transitions = computeStateTransitions(prevItems, currItems, 3);
    expect(transitions).toEqual([
      expect.objectContaining({
        itemId: "tl-3",
        fromStatus: "unclear",
        toStatus: "confirmed",
        changeType: "status_change",
        fromValue: "by Friday",
        toValue: "Within 3 months",
      }),
    ]);
  });

  it("13. scrubs 'etc.' out of Pass A quickOptions and breaks Turn 2 -> Turn 3 open-list loops even if Pass A anchors scope to Turn 2", () => {
    // A) Pass A quickOption sanitizer removes self-trapping ", etc." suffixes
    expect(
      sanitizeQuickOption("3 to 5 pages (Home, Services, Contact, etc.)"),
    ).toBe("3 to 5 pages (Home, Services, Contact)");
    expect(sanitizeQuickOption("Core pages, etc.")).toBe("Core pages");

    // B) Reproduces exact 3-turn screenshot loop:
    //    Turn 2 had "Scope: 3 to 5 pages (Home, Services, Contact, etc.)"
    //    Turn 3 answered "Scope: 3–5 core marketing pages."
    //    Even if Pass A kept the confirmed scope item anchored to Turn 2, Turn 3 MUST clear Turn 2's "etc."!
    const t2Text =
      "Target launch: Within 2 months. Scope: 3 to 5 pages (Home, Services, Contact, etc.). Budget: $2,500 - $5,000.";
    const t3Text =
      "Scope: 3–5 core marketing pages. Visual style: Clean minimalist healthcare style.";

    const turns = [
      {
        turnNumber: 1,
        speaker: "client" as const,
        rawText:
          "Need a modern website for my clinic with appointment booking. Keep it simple and get it live ASAP.",
        maskedText:
          "Need a modern website for my clinic with appointment booking. Keep it simple and get it live ASAP.",
        timestamp: "2026-12-31T00:00:00.000Z",
      },
      {
        turnNumber: 2,
        speaker: "client" as const,
        rawText: t2Text,
        maskedText: t2Text,
        timestamp: "2026-12-31T00:00:00.000Z",
      },
      {
        turnNumber: 3,
        speaker: "client" as const,
        rawText: t3Text,
        maskedText: t3Text,
        timestamp: "2026-12-31T00:00:00.000Z",
      },
    ];

    const passAAnchoredToTurn2: EvidenceItem[] = [
      {
        id: "scope-t2",
        title: "Scope",
        category: "scope",
        status: "confirmed",
        turnNumber: 2,
        summary: "3 to 5 pages",
        sourceQuote: "3 to 5 pages",
        startOffset: 39,
        endOffset: 51,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
      {
        id: "design-t3",
        title: "Visual style",
        category: "constraint",
        status: "confirmed",
        turnNumber: 3,
        summary: "Clean minimalist healthcare style",
        sourceQuote: "Clean minimalist healthcare style",
        startOffset: 47,
        endOffset: 80,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
      {
        id: "timeline-t2",
        title: "Target launch",
        category: "timeline",
        status: "confirmed",
        turnNumber: 2,
        summary: "Within 2 months",
        sourceQuote: "Within 2 months",
        startOffset: 15,
        endOffset: 30,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
    ];

    const merged = mergeMissedGate1Smells(
      passAAnchoredToTurn2,
      turns.map((t) => ({
        turnNumber: t.turnNumber,
        smells: lintRequirementsSmells(t.rawText),
      })),
      turns,
    );

    expect(merged.filter((i) => i.status === "unclear")).toHaveLength(0);
    expect(reconcileQuestionsWithUnresolvedItems(merged, [])).toEqual([]);
  });

  it("14. anchors compound conflict quotes verbatim in Gate 3 and parses em-dash international briefs without false launch-vs-handoff date conflicts", () => {
    // A) Compound conflict quote ("A" vs "B" or "A ... B") recovers exact verbatim anchor & offsets
    const fitnessMsg = getSamplePresetById("fitness-contradictory")!.message;
    const verification = verifyExtractionAgainstSource(
      [
        {
          id: "c-compound",
          title: "Scope contradiction",
          category: "scope",
          status: "conflict",
          turnNumber: 1,
          summary: "1-page vs full e-commerce",
          sourceQuote:
            '"1-page landing page" vs "full e-commerce checkout, member login portal"',
          startOffset: null,
          endOffset: null,
          verifiedExactMatch: false,
          entailmentVerdict: "partially_supported",
          isImplicit: false,
          riskReason: "Contradiction",
          debtTier: 1,
          earsCriterion: null,
        },
      ],
      [
        {
          turnNumber: 1,
          speaker: "client",
          rawText: fitnessMsg,
          maskedText: fitnessMsg,
          timestamp: "2026-12-31T00:00:00.000Z",
        },
      ],
      false,
    );
    const conflictItem = verification.verifiedItems[0]!;
    expect(conflictItem.verifiedExactMatch).toBe(true);
    expect(conflictItem.startOffset).not.toBeNull();
    expect(conflictItem.endOffset).not.toBeNull();
    expect(
      fitnessMsg.slice(conflictItem.startOffset!, conflictItem.endOffset!),
    ).toBe(conflictItem.sourceQuote);

    // B) Em-dash international brief: launch date + present-tense Hans handoff date + parenthesized page list
    const berlin =
      "🚀 Need a 6-page web app for Berlin SaaS (Home, Pricing, Docs, Blog, About, Contact) — €12,500 fixed — launch 15/05/2027 — Hans supplies all copy and logos by 01/05/2027 — No mobile app, no SSO — Done means deployed on Vercel with Playwright tests passing.";
    const res = runDeterministicFallback(berlin);
    expect(res.draftBrief.projectType).toBe(
      "6-page web app for Berlin SaaS (Home, Pricing, Docs, Blog, About, Contact)",
    );
    expect(res.draftBrief.targetDeadline).toContain("15/05/2027");
    expect(res.draftBrief.contentOwner).toContain("Hans supplies");
    expect(res.draftBrief.budgetConstraint).toContain("€12,500");
    expect(res.decisionDebt.estimationBlockers).toBe(0);
    expect(
      res.items.some(
        (i) => i.category === "timeline" && i.status === "conflict",
      ),
    ).toBe(false);
  });

  it("15. redacts Stripe underscore secret keys (sk_live_, sk_test_, rk_live_, whsec_) alongside phone, email, and Bearer JWTs", () => {
    const raw =
      "Fix our webhook crash ASAP. Call +91-98250-11223 or email dev@payfast.in. Stripe secret is sk_live_998877665544332211, webhook whsec_abcdef1234567890xyz, auth header Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig123.";
    const { maskedText, redactions } = maskSensitiveData(raw);

    expect(maskedText).not.toContain("sk_live_998877665544332211");
    expect(maskedText).not.toContain("whsec_abcdef1234567890xyz");
    expect(maskedText).not.toContain("eyJhbGciOiJIUzI1NiJ9.payload.sig123");
    expect(maskedText).not.toContain("dev@payfast.in");
    expect(maskedText).not.toContain("98250-11223");
    expect(redactions.length).toBeGreaterThanOrEqual(5);
  });

  it("16. flags unanchored holiday deadlines ('before Holi'), subjective style ('minimalist luxury'), and 'later' timing, and locks unanchored deadlines to To be confirmed", () => {
    const text =
      "Launching a D2C Ayurvedic skincare line before Holi! Need a minimalist luxury logo plus print-ready packaging designs for 3 serum bottles. We'll share ingredient text later.";
    const smells = lintRequirementsSmells(text);
    const phrases = smells.map((s) => s.phrase.toLowerCase());

    expect(phrases).toContain("before holi");
    expect(phrases).toContain("minimalist luxury");
    expect(phrases).toContain("later");

    // Gate 3 must downgrade a confirmed "before Holi" timeline item to unclear and lock targetDeadline to To be confirmed
    const turn = {
      turnNumber: 1,
      speaker: "client" as const,
      rawText: text,
      maskedText: text,
      timestamp: "2026-12-31T00:00:00.000Z",
    };
    const gate3 = verifyExtractionAgainstSource(
      [
        {
          id: "holi-date",
          title: "Launch before Holi",
          category: "timeline",
          status: "confirmed",
          turnNumber: 1,
          summary: "Launch before Holi",
          sourceQuote: "before Holi",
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
      [turn],
      false,
    );

    expect(gate3.verifiedItems[0]?.status).toBe("unclear");
    expect(gate3.verifiedItems[0]?.debtTier).toBe(1);
    const lockedBrief = sanitizeDraftBrief(
      {
        projectType: "Branding and Packaging Design",
        projectGoal: "Logo and 3 serum bottle packaging",
        targetDeadline: "Before Holi",
        pageOrScopeSize: "3 serum bottles",
        contentOwner: "To be confirmed",
        budgetConstraint: "To be confirmed",
        definitionOfDone: "To be confirmed",
        confirmedConstraints: [],
        outOfScopeExclusions: [],
      },
      gate3.verifiedItems,
    );
    expect(lockedBrief.targetDeadline).toBe(TO_BE_CONFIRMED);
  });

  it("17. retries malformed LLM JSON and defensively coerces minor Pass A / Pass B schema edge-cases without dropping live_ai mode", async () => {
    const turn = {
      turnNumber: 1,
      speaker: "client" as const,
      rawText: "Need a 4-page site for our clinic.",
      maskedText: "Need a 4-page site for our clinic.",
      timestamp: "2026-12-31T00:00:00.000Z",
    };

    const fencedPayload = [
      "```json",
      JSON.stringify({
        items: [
          {
            id: "",
            title: "Clinic website",
            category: "deliverable",
            status: "confirmed",
            turnNumber: 1,
            summary: "4-page site for our clinic",
            sourceQuote: "4-page site for our clinic",
            isImplicit: false,
            riskReason: null,
            debtTier: 0,
            earsCriterion: null,
          },
        ],
        draftBrief: {
          projectType: "Clinic website",
          projectGoal: "Build a 4-page clinic site",
          targetDeadline: null,
          pageOrScopeSize: "4 pages",
          contentOwner: "",
          budgetConstraint: "",
          definitionOfDone: "",
          confirmedConstraints: [],
          outOfScopeExclusions: [],
        },
        checklist: [],
        questions: [
          {
            id: "q-1",
            tier: "blocker",
            question: "What is your target launch date?",
            quickOptions: ["Within 2 weeks", "Within 1 month"],
            resolvesItemIds: ["missing-date"],
            whyItMatters: "   ",
          },
        ],
      }),
      "```",
    ].join("\n");

    const passAGenerate = vi
      .fn()
      .mockResolvedValueOnce({ text: "{ truncated invalid json" })
      .mockResolvedValueOnce({ text: fencedPayload });

    const passA = await runPassAExtract([turn], [], false, {
      apiKey: "test-key",
      client: { models: { generateContent: passAGenerate } } as unknown as Pick<
        GoogleGenAI,
        "models"
      >,
      retryDelayMs: 0,
    });

    expect(passAGenerate).toHaveBeenCalledTimes(2);
    expect(passA.items).toHaveLength(1);
    expect(passA.items[0]?.id).toBe("item-1");
    expect(passA.items[0]?.debtTier).toBeNull();
    expect(passA.questions[0]?.whyItMatters.length).toBeGreaterThan(0);

    // Pass B filters malformed 1-item contradiction and coerces blank reason instead of crashing
    const passBGenerate = vi.fn().mockResolvedValueOnce({
      text: JSON.stringify({
        verdicts: [
          { itemId: "item-1", entailment: "supported", reason: "  " },
        ],
        contradictions: [
          { itemIds: ["item-1"], reason: "malformed single id" },
        ],
      }),
    });

    const verifiedItem: EvidenceItem = {
      ...passA.items[0]!,
      startOffset: 7,
      endOffset: 33,
      verifiedExactMatch: true,
    };

    const passB = await runPassBAudit([verifiedItem], {
      apiKey: "test-key",
      client: { models: { generateContent: passBGenerate } } as unknown as Pick<
        GoogleGenAI,
        "models"
      >,
      retryDelayMs: 0,
    });

    expect(passB.verdicts).toHaveLength(1);
    expect(passB.verdicts[0]?.reason.length).toBeGreaterThan(0);
    expect(passB.contradictions).toEqual([]);
  });
});

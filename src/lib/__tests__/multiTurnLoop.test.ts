import { describe, expect, it } from "vitest";
import { SIMULATED_CLINIC_CLIENT_REPLY } from "@/components/ClarificationLoop";
import { compileMicroCardAnswers } from "@/components/ClientMicroCardModal";
import { getSamplePresetById } from "@/data/samples";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import { TO_BE_CONFIRMED, type ClientQuestion } from "@/types/brief";

describe("Multi-Turn Clinic Clarification Loop", () => {
  it("resolves timeline, page count, content owner, and exclusions while keeping unanswered items uninvented", () => {
    const clinicTurn1Text = getSamplePresetById("clinic-vague")!.message;
    const turn1 = runDeterministicFallback(clinicTurn1Text);

    expect(turn1.decisionDebt.readinessStatus).toBe("BLOCKED_FOR_ESTIMATION");
    expect(turn1.draftBrief.targetDeadline).toBe(TO_BE_CONFIRMED);
    expect(turn1.draftBrief.pageOrScopeSize).toBe(TO_BE_CONFIRMED);
    expect(turn1.draftBrief.contentOwner).toBe(TO_BE_CONFIRMED);

    const turn2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicTurn1Text },
        { turnNumber: 2, rawText: SIMULATED_CLINIC_CLIENT_REPLY },
      ],
      previousItems: turn1.items,
    });

    expect(turn2.turns).toHaveLength(2);
    expect(turn2.draftBrief.targetDeadline).toContain("Feb 15, 2027");
    expect(turn2.draftBrief.pageOrScopeSize).toContain("5 pages");
    expect(turn2.draftBrief.contentOwner).toContain("doctor photos");
    expect(turn2.draftBrief.outOfScopeExclusions).toContain(
      "No online payments needed in Phase 1",
    );

    // Calendly booking embed confirmed with verbatim quote
    expect(
      turn2.items.some(
        (item) =>
          item.status === "confirmed" &&
          item.verifiedExactMatch &&
          (item.sourceQuote?.includes("Calendly embed") ?? false),
      ),
    ).toBe(true);

    // State transitions capture real Turn 1 -> Turn 2 changes
    expect(turn2.stateTransitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromStatus: "unclear",
          toStatus: "confirmed",
          turnNumber: 2,
        }),
        expect.objectContaining({
          fromStatus: "missing",
          toStatus: "confirmed",
          turnNumber: 2,
        }),
      ]),
    );

    // Unanswered facts MUST stay uninvented: visual style ("modern") stays unclear & budget stays TBC
    expect(
      turn2.items.some(
        (item) =>
          item.status === "unclear" &&
          item.title.toLowerCase().includes("modern"),
      ),
    ).toBe(true);
    expect(turn2.draftBrief.budgetConstraint).toBe(TO_BE_CONFIRMED);

    // Decision Debt visibly drops after client clarifies Turn 2
    expect(turn2.decisionDebt.totalDebtPoints).toBeLessThan(
      turn1.decisionDebt.totalDebtPoints,
    );
  });

  it("compiles Client Micro-Card answers verbatim into a structured Turn 2 message", () => {
    const questions: ClientQuestion[] = [
      {
        id: "q-scope",
        tier: "blocker",
        question: "How many pages are needed in Phase 1?",
        quickOptions: ["1 page", "3–5 pages", "6–10 pages"],
        resolvesItemIds: ["item-scope"],
        whyItMatters: "Bounds scope.",
      },
      {
        id: "q-deadline",
        tier: "blocker",
        question: "What is your target launch date?",
        quickOptions: ["Within 2 weeks", "Within 1 month"],
        resolvesItemIds: ["item-timeline"],
        whyItMatters: "Sets milestones.",
      },
    ];

    const compiled = compileMicroCardAnswers(questions, {
      "q-scope": {
        selectedOption: "3–5 pages",
        customNote: "Home, About, Doctors, Services, Contact",
      },
      "q-deadline": {
        selectedOption: null,
        customNote: "Target launch is Feb 15, 2027",
      },
    });

    expect(compiled).toContain("3–5 pages");
    expect(compiled).toContain("Home, About, Doctors, Services, Contact");
    expect(compiled).toContain("Target launch is Feb 15, 2027");
  });

  it("resolves all answered quick-options across Turn 2 and generates fresh questions ONLY for remaining missing details until Turn 3 reaches READY_TO_BUILD", () => {
    const clinicTurn1Text = getSamplePresetById("clinic-vague")!.message;
    const turn1 = runDeterministicFallback(clinicTurn1Text);

    // Exact reply pattern from user's real session (answering scope range, 2-week timeline, budget range, content owner, and staging DoD, while leaving booking workflow & visual style open)
    const turn2Reply =
      "How many pages or core screens should be included in Phase 1: 3–5 core marketing pages. What concrete target launch date are you aiming for: Within 2 weeks (MVP scope). What budget range is approved for Phase 1: $2,500 – $7,500 (custom site). Who will supply final copy, brand assets, and photography–and by when: Client supplies rough notes; agency drafts final copy. What criteria must be met for you to consider Phase 1 complete ('Done'): Tested on staging + client sign-off before production launch.";

    const turn2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicTurn1Text },
        { turnNumber: 2, rawText: turn2Reply },
      ],
      previousItems: turn1.items,
    });

    // All 5 answered dimensions MUST now be confirmed (NOT stuck as missing!)
    expect(turn2.draftBrief.pageOrScopeSize).toContain("3–5 core marketing pages");
    expect(turn2.draftBrief.targetDeadline).toContain("Within 2 weeks");
    expect(turn2.draftBrief.budgetConstraint).toContain("$2,500 – $7,500");
    expect(turn2.draftBrief.contentOwner).toContain("Client supplies rough notes");
    expect(turn2.draftBrief.definitionOfDone).toContain("Tested on staging");

    // Primary deliverable must NOT falsely match "app" inside "approved"
    expect(turn2.draftBrief.projectType).toContain("clinic");
    expect(
      turn2.items.some((item) => item.sourceQuote === "app"),
    ).toBe(false);

    // Answered questions MUST disappear; ONLY remaining missing/unclear details (booking workflow & visual style) generate fresh questions!
    const turn2QuestionIds = turn2.questions.map((q) => q.id);
    expect(turn2QuestionIds).not.toContain("q-scope");
    expect(turn2QuestionIds).not.toContain("q-timeline");
    expect(turn2QuestionIds).not.toContain("q-budget");
    expect(turn2QuestionIds).not.toContain("q-content-owner");
    expect(turn2QuestionIds).not.toContain("q-dod");
    expect(turn2QuestionIds).toContain("q-booking-workflow");
    expect(turn2QuestionIds).toContain("q-design");

    // Turn 3 answers the remaining 2 questions -> 0 questions left & READY_TO_BUILD!
    const turn3Reply =
      "Booking workflow: Embed Calendly / Cal.com. Visual style: Clean editorial light theme with minimal animations.";

    const turn3 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicTurn1Text },
        { turnNumber: 2, rawText: turn2Reply },
        { turnNumber: 3, rawText: turn3Reply },
      ],
      previousItems: turn2.items,
    });

    expect(turn3.questions).toHaveLength(0);
    expect(turn3.decisionDebt.totalDebtPoints).toBe(0);
    expect(turn3.decisionDebt.readinessStatus).toBe("READY_TO_BUILD");
    expect(turn3.stateTransitions.length).toBeGreaterThanOrEqual(2);
  });
});

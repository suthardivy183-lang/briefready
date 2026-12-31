import { describe, expect, it } from "vitest";
import { getSamplePresetById } from "@/data/samples";
import {
  applyBriefFieldEdit,
  applyLedgerItemUpdate,
} from "@/lib/briefEditSync";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import { TO_BE_CONFIRMED } from "@/types/brief";

describe("Manual Brief & Ledger Edit Synchronization (briefEditSync)", () => {
  it("resolves matching missing item, lowers Decision Debt, prunes follow-up question, and preserves human provenance when confirming a TBC brief field", () => {
    const clinicMsg = getSamplePresetById("clinic-vague")!.message;
    const initial = runDeterministicFallback(clinicMsg);

    const initialBudgetItem = initial.items.find((i) => i.category === "budget");
    expect(initialBudgetItem?.status).toBe("missing");
    expect(initial.questions.map((q) => q.id)).toContain("q-budget");

    const updated = applyBriefFieldEdit({
      analysis: initial,
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
      key: "budgetConstraint",
      value: "$5,000 fixed Phase 1 cap",
      wasPreviouslyTbc: true,
    });

    expect(updated.analysis.draftBrief.budgetConstraint).toBe(
      "$5,000 fixed Phase 1 cap",
    );
    expect(updated.manuallyConfirmedFields).toContain("budgetConstraint");

    // Matching budget item transitions to confirmed with honest provenance (verifiedExactMatch: false)
    const syncedBudget = updated.analysis.items.find(
      (i) => i.id === initialBudgetItem?.id,
    );
    expect(syncedBudget?.status).toBe("confirmed");
    expect(syncedBudget?.verifiedExactMatch).toBe(false);
    expect(updated.humanEditedIds).toContain(initialBudgetItem!.id);

    // Decision Debt decreases by 3 pts (Tier 1 blocker cleared) and q-budget is pruned
    expect(updated.analysis.decisionDebt.estimationBlockers).toBe(
      initial.decisionDebt.estimationBlockers - 1,
    );
    expect(updated.analysis.decisionDebt.totalDebtPoints).toBe(
      initial.decisionDebt.totalDebtPoints - 3,
    );
    expect(updated.analysis.questions.map((q) => q.id)).not.toContain(
      "q-budget",
    );
  });

  it("reopens a manually-confirmed item back to missing when cleared to To be confirmed", () => {
    const clinicMsg = getSamplePresetById("clinic-vague")!.message;
    const initial = runDeterministicFallback(clinicMsg);

    const confirmed = applyBriefFieldEdit({
      analysis: initial,
      humanEditedIds: [],
      editedBriefFields: [],
      manuallyConfirmedFields: [],
      key: "budgetConstraint",
      value: "$5,000",
      wasPreviouslyTbc: true,
    });

    const reverted = applyBriefFieldEdit({
      analysis: confirmed.analysis,
      humanEditedIds: confirmed.humanEditedIds,
      editedBriefFields: confirmed.editedBriefFields,
      manuallyConfirmedFields: confirmed.manuallyConfirmedFields,
      key: "budgetConstraint",
      value: "   ",
      wasPreviouslyTbc: false,
    });

    expect(reverted.analysis.draftBrief.budgetConstraint).toBe(TO_BE_CONFIRMED);
    expect(reverted.manuallyConfirmedFields).not.toContain("budgetConstraint");
    expect(
      reverted.analysis.items.find((i) => i.category === "budget")?.status,
    ).toBe("missing");
    expect(reverted.analysis.decisionDebt.totalDebtPoints).toBe(
      initial.decisionDebt.totalDebtPoints,
    );
  });

  it("recalculates Decision Debt and prunes questions on ledger override without faking verifiedExactMatch", () => {
    const clinicMsg = getSamplePresetById("clinic-vague")!.message;
    const initial = runDeterministicFallback(clinicMsg);
    const scopeItem = initial.items.find((i) => i.category === "scope")!;
    expect(scopeItem.status).toBe("missing");

    const updated = applyLedgerItemUpdate({
      analysis: initial,
      humanEditedIds: [],
      itemId: scopeItem.id,
      updates: { status: "confirmed", debtTier: null, summary: "5 core pages" },
    });

    const nextScope = updated.analysis.items.find((i) => i.id === scopeItem.id);
    expect(nextScope?.status).toBe("confirmed");
    expect(nextScope?.verifiedExactMatch).toBe(false);
    expect(updated.humanEditedIds).toContain(scopeItem.id);
    expect(updated.analysis.decisionDebt.estimationBlockers).toBe(
      initial.decisionDebt.estimationBlockers - 1,
    );
    expect(updated.analysis.questions.map((q) => q.id)).not.toContain("q-scope");
  });
});

import { describe, expect, it } from "vitest";
import { getSamplePresetById } from "@/data/samples";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import {
  generateBriefMarkdown,
  generateBriefPlainText,
  generateClientQuestionsMessage,
} from "@/lib/exportBrief";
import { TO_BE_CONFIRMED } from "@/types/brief";

describe("exportBrief zero-fabrication generators", () => {
  it("exports Markdown and Plain Text with To be confirmed locks and Human Reviewed footer", () => {
    const clinic = runDeterministicFallback(
      getSamplePresetById("clinic-vague")!.message,
    );
    const fixedDate = new Date("2026-12-29T16:30:00.000Z");

    const markdown = generateBriefMarkdown({
      draftBrief: clinic.draftBrief,
      items: clinic.items,
      checklist: clinic.checklist,
      decisionDebt: clinic.decisionDebt,
      mode: "client_brief",
      generatedAt: fixedDate,
    });

    expect(markdown).toContain(`\`${TO_BE_CONFIRMED}\``);
    expect(markdown).toContain("2026-12-29 16:30 UTC");
    expect(markdown).toContain("Generated with BriefReady — Human Reviewed");
    expect(markdown).not.toContain("Functional Acceptance Criteria (EARS");

    const plainText = generateBriefPlainText({
      draftBrief: clinic.draftBrief,
      items: clinic.items,
      checklist: clinic.checklist,
      decisionDebt: clinic.decisionDebt,
      mode: "client_brief",
      generatedAt: fixedDate,
    });

    expect(plainText).toContain(`[ ${TO_BE_CONFIRMED} ]`);
    expect(plainText).toContain("2026-12-29 16:30 UTC");
    expect(plainText).toContain("Generated with BriefReady — Human Reviewed");
  });

  it("includes EARS criteria strictly for confirmed items in Developer EARS Spec mode", () => {
    const clinic = runDeterministicFallback(
      getSamplePresetById("clinic-vague")!.message,
    );

    // Inject an unconfirmed item that erroneously carries an earsCriterion to prove export ignores it
    const itemsWithUnconfirmedEars = [
      ...clinic.items,
      {
        id: "unconfirmed-ears",
        title: "Unconfirmed payment gateway",
        category: "feature" as const,
        status: "unclear" as const,
        turnNumber: 1,
        summary: "Unconfirmed payment behavior",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "unsupported" as const,
        isImplicit: true,
        riskReason: "Not stated by client",
        debtTier: 1 as const,
        earsCriterion:
          "WHEN user pays, THE SYSTEM SHALL charge unconfirmed Stripe checkout.",
      },
    ];

    const spec = generateBriefMarkdown({
      draftBrief: clinic.draftBrief,
      items: itemsWithUnconfirmedEars,
      checklist: clinic.checklist,
      decisionDebt: clinic.decisionDebt,
      mode: "developer_ears",
      generatedAt: new Date("2026-12-29T16:30:00.000Z"),
    });

    expect(spec).toContain("Functional Acceptance Criteria (EARS — Confirmed Requirements Only)");
    expect(spec).toContain("THE SYSTEM SHALL record an appointment booking request.");
    expect(spec).not.toContain("charge unconfirmed Stripe checkout");
    expect(spec).toContain("Open Decision Debt (Do Not Assume During Implementation)");
  });

  it("formats prioritized questions cleanly for both WhatsApp and Professional Email tones", () => {
    const clinic = runDeterministicFallback(
      getSamplePresetById("clinic-vague")!.message,
    );

    const whatsapp = generateClientQuestionsMessage(
      clinic.questions,
      "whatsapp",
    );
    expect(whatsapp).toContain("1.");
    expect(whatsapp).toContain("[A]");
    expect(whatsapp).toContain("[B]");

    const email = generateClientQuestionsMessage(clinic.questions, "email");
    expect(email).toContain("Subject:");
    expect(email).toContain("Hi,");
    expect(email).toContain("A)");
    expect(email).toContain("Best regards,");
  });
});

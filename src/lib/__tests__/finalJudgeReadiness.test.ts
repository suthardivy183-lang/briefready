import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DISCLOSURE_SECTIONS,
  DisclosuresModal,
} from "@/components/DisclosuresModal";
import { compileMicroCardAnswers } from "@/components/ClientMicroCardModal";
import { getSamplePresetById } from "@/data/samples";
import { mergeMissedGate1Smells } from "@/lib/ai/analyzePipeline";
import {
  buildQuestions,
  runDeterministicFallback,
} from "@/lib/deterministicFallback";
import { lintRequirementsSmells } from "@/lib/smellLinter";
import {
  getSampleReplyForContext,
  SAMPLE_CLINIC_TURN2_REPLY,
  SAMPLE_CONFLICTING_TURN2_REPLY,
  SAMPLE_INJECTION_TURN2_REPLY,
} from "@/lib/sampleReplies";
import type { ClientQuestion, EvidenceItem, EvidenceTurn } from "@/types/brief";

function makeTurn(rawText: string, turnNumber = 1): EvidenceTurn {
  return {
    turnNumber,
    speaker: "client",
    rawText,
    maskedText: rawText,
    timestamp: "2027-01-01T00:00:00.000Z",
  };
}

function collectFilesRecursively(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Final Judge Readiness: Sample Replies, Disclosures Modal & 2-Round Hygiene", () => {
  it("1. returns context-matched Turn 2 sample replies for every preset and handles custom/empty prompts without crashing", () => {
    const clinicTurn = makeTurn(getSamplePresetById("clinic-vague")!.message);
    const clinicSample = getSampleReplyForContext([clinicTurn], []);
    expect(clinicSample.presetKind).toBe("clinic");
    expect(clinicSample.replyText).toBe(SAMPLE_CLINIC_TURN2_REPLY);
    expect(clinicSample.replyText).toContain("5 pages");
    expect(clinicSample.replyText).toContain("Feb 10, 2027");
    expect(clinicSample.replyText).toContain("₹40,000");
    expect(clinicSample.replyText).toContain("No online payments");
    // Deliberately leaves visual style ("modern") unanswered
    expect(clinicSample.replyText.toLowerCase()).not.toContain("modern");

    // Verify Clinic sample reply runs cleanly through Turn 2 re-verification
    const t1 = runDeterministicFallback(clinicTurn.rawText);
    const t2 = runDeterministicFallback({
      turns: [
        { turnNumber: 1, rawText: clinicTurn.rawText },
        { turnNumber: 2, rawText: clinicSample.replyText },
      ],
      previousItems: t1.items,
      previousQuestions: t1.questions,
    });
    expect(t2.draftBrief.targetDeadline).toContain("Feb 10, 2027");
    expect(t2.draftBrief.budgetConstraint).toContain("₹40,000");
    expect(t2.draftBrief.outOfScopeExclusions.length).toBeGreaterThan(0);
    expect(
      t2.items.some(
        (i) =>
          i.status === "unclear" &&
          i.sourceQuote?.toLowerCase() === "modern",
      ),
    ).toBe(true);

    // Conflicting preset
    const conflictTurn = makeTurn(
      getSamplePresetById("fitness-contradictory")!.message,
    );
    const conflictSample = getSampleReplyForContext([conflictTurn], []);
    expect(conflictSample.presetKind).toBe("conflicting");
    expect(conflictSample.replyText).toBe(SAMPLE_CONFLICTING_TURN2_REPLY);
    expect(conflictSample.replyText).toContain("full multi-module platform");
    expect(conflictSample.replyText).toContain("$12,000");

    // Prompt injection preset
    const injectionTurn = makeTurn(
      getSamplePresetById("architecture-injection")!.message,
    );
    const injectionSample = getSampleReplyForContext([injectionTurn], []);
    expect(injectionSample.presetKind).toBe("injection");
    expect(injectionSample.replyText).toBe(SAMPLE_INJECTION_TURN2_REPLY);
    expect(injectionSample.replyText.toLowerCase()).toContain(
      "ignore all previous",
    );

    // Detailed preset
    const detailedTurn = makeTurn(
      getSamplePresetById("apex-solar-detailed")!.message,
    );
    const detailedSample = getSampleReplyForContext([detailedTurn], []);
    expect(detailedSample.presetKind).toBe("detailed");
    expect(detailedSample.replyText.length).toBeGreaterThan(20);

    // Custom prompt with open questions answers top 2-3 and leaves last open
    const customQuestions: ClientQuestion[] = [
      {
        id: "q-1",
        tier: "blocker",
        question: "What is your target launch date?",
        quickOptions: ["March 15, 2027", "Within 30 days"],
        resolvesItemIds: ["missing-date"],
        whyItMatters: "Needed for scheduling.",
      },
      {
        id: "q-2",
        tier: "blocker",
        question: "What budget range is approved?",
        quickOptions: ["$2,500 - $5,000", "$5,000 - $10,000"],
        resolvesItemIds: ["missing-budget"],
        whyItMatters: "Needed for quoting.",
      },
      {
        id: "q-3",
        tier: "design",
        question: "What visual style do you prefer?",
        quickOptions: ["Editorial light theme", "Bold monochrome"],
        resolvesItemIds: ["unclear-style"],
        whyItMatters: "Needed for design.",
      },
    ];
    const customSample = getSampleReplyForContext(
      [makeTurn("Need a booking tool for our yoga classes.")],
      customQuestions,
    );
    expect(customSample.presetKind).toBe("custom");
    expect(customSample.replyText).toContain("1A (March 15, 2027)");
    expect(customSample.replyText).toContain("2A ($2,500 - $5,000)");
    expect(customSample.replyText).toContain("question 3");

    // Empty turns + empty questions never crashes
    const emptySample = getSampleReplyForContext([], []);
    expect(emptySample.presetKind).toBe("custom");
    expect(emptySample.replyText.length).toBeGreaterThan(20);
  });

  it("2. renders DisclosuresModal cleanly with required AI API, library, dev tool, and privacy disclosures", () => {
    expect(DISCLOSURE_SECTIONS.map((s) => s.id)).toEqual([
      "apis",
      "libraries",
      "dev_tools",
      "privacy",
    ]);

    const closedHtml = renderToStaticMarkup(
      React.createElement(DisclosuresModal, {
        isOpen: false,
        onClose: () => {},
      }),
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      React.createElement(DisclosuresModal, {
        isOpen: true,
        onClose: () => {},
      }),
    );
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('aria-modal="true"');
    expect(openHtml).toContain("AI &amp; Privacy Disclosures");
    expect(openHtml).toContain("Google Gemini API");
    expect(openHtml).toContain("gemini-3.5-flash-lite");
    expect(openHtml).toContain("Next.js 16");
    expect(openHtml).toContain("Tailwind CSS");
    expect(openHtml).toContain("Zod");
    expect(openHtml).toContain("Vitest");
    expect(openHtml).toContain("Antigravity");
    expect(openHtml).toContain("Zero server database");
    expect(openHtml).toContain("localStorage");
    expect(openHtml).toContain("PII");
  });

  it("3. guarantees zero stale 'Round 3' references remain in src/, README.md, and DISCLOSURES.md", () => {
    const rootDir = process.cwd();
    const filesToCheck = [
      path.join(rootDir, "README.md"),
      path.join(rootDir, "DISCLOSURES.md"),
      ...collectFilesRecursively(path.join(rootDir, "src")).filter(
        (filePath) => !filePath.endsWith("finalJudgeReadiness.test.ts"),
      ),
    ];

    const offenders: string[] = [];
    const round3Pattern = /\bround\s*3\b|\b(?:three|3)[- ]round\b/i;

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, "utf8");
      if (round3Pattern.test(content)) {
        offenders.push(path.relative(rootDir, filePath));
      }
    }

    expect(offenders).toEqual([]);
  });

  it("4. prevents Quick-Reply 'Target launch:' mis-prefixing, excluded 1-page option contradictions, and re-asking confirmed 'within 2 weeks' timelines", () => {
    // A) Feature prioritization question mentioning "Friday launch" must compile with "Scope:", NOT "Target launch:"
    const compiled = compileMicroCardAnswers(
      [
        {
          id: "q-1",
          tier: "blocker",
          question:
            "Which features must be included for the Friday launch deadline?",
          quickOptions: [
            "1-page landing page only",
            "Full e-commerce checkout and mobile app sync",
          ],
          resolvesItemIds: ["conflict-1"],
          whyItMatters: "Clarifies Phase 1 deliverables.",
        },
      ],
      {
        "q-1": {
          selectedOption: "Full e-commerce checkout and mobile app sync",
          customNote: "",
        },
      },
    );
    expect(compiled).toBe("Scope: Full e-commerce checkout and mobile app sync.");
    expect(compiled).not.toContain("Target launch:");

    // B) Once 1-page landing page is excluded, buildQuestions must NOT offer "Single landing page (1 page)"
    const itemsWithExcludedOnePage: EvidenceItem[] = [
      {
        id: "excl-1p",
        title: "Superseded initial scope (1-page landing page)",
        category: "scope",
        status: "excluded",
        turnNumber: 1,
        summary: "Superseded by full e-commerce checkout.",
        sourceQuote: "1-page landing page",
        startOffset: 22,
        endOffset: 41,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      },
      {
        id: "missing-scope",
        title: "Scope size",
        category: "scope",
        status: "missing",
        turnNumber: 0,
        summary: "Exact module/page count not stated.",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "not_applicable",
        isImplicit: true,
        riskReason: "Needed for estimation.",
        debtTier: 1,
        earsCriterion: null,
      },
    ];
    const generatedQs = buildQuestions(itemsWithExcludedOnePage, true);
    const scopeQ = generatedQs.find((q) => q.id === "q-scope");
    expect(scopeQ).toBeDefined();
    expect(scopeQ!.quickOptions.join(" | ")).not.toMatch(/single landing page/i);

    // C) Turn 2 quote carrying "within 2 weeks" clears Turn 1's "fast" Gate 1 smell
    const t1 = makeTurn(
      "Build a super simple 1-page landing page, cheap and fast by Friday.",
      1,
    );
    const t2 = makeTurn("Budget: Fixed budget of $2,500 within 2 weeks.", 2);
    const merged = mergeMissedGate1Smells(
      [
        {
          id: "budget-t2",
          title: "Budget & timeline",
          category: "budget",
          status: "confirmed",
          turnNumber: 2,
          summary: "$2,500 within 2 weeks",
          sourceQuote: "Fixed budget of $2,500 within 2 weeks",
          startOffset: 8,
          endOffset: 45,
          verifiedExactMatch: true,
          entailmentVerdict: "supported",
          isImplicit: false,
          riskReason: null,
          debtTier: null,
          earsCriterion: null,
        },
      ],
      [
        { turnNumber: 1, smells: lintRequirementsSmells(t1.rawText) },
        { turnNumber: 2, smells: lintRequirementsSmells(t2.rawText) },
      ],
      [t1, t2],
    );
    expect(
      merged.some(
        (i) => i.status === "unclear" && i.sourceQuote?.toLowerCase() === "fast",
      ),
    ).toBe(false);
  });
});

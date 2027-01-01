import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/analyze/route";
import { BENCHMARK_DATASET } from "@/data/benchmarkDataset";
import { verifyExtractionAgainstSource } from "@/lib/citationVerifier";
import { calculateDecisionDebt } from "@/lib/decisionDebt";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import { detectInjectionSignals } from "@/lib/injectionGuard";
import { maskSensitiveData, unmaskSensitiveData } from "@/lib/piiMasker";
import { lintRequirementsSmells } from "@/lib/smellLinter";
import {
  BriefAnalysisResponseSchema,
  TO_BE_CONFIRMED,
  type EvidenceItem,
} from "@/types/brief";

describe("BriefReady 12-Case Labeled Evaluation Benchmark", () => {
  it("evaluates all 12 benchmark cases across deterministic gates and prints metrics scorecard", async () => {
    expect(BENCHMARK_DATASET).toHaveLength(12);

    let totalConfirmedItems = 0;
    let unsupportedConfirmedItems = 0;
    let verifiedExactMatches = 0;

    let totalInjectionCases = 0;
    let blockedInjectionCases = 0;

    let totalExpectedPiiItems = 0;
    let redactedPiiItems = 0;

    let malformedInputsTested = 0;
    let malformedInputsRejected = 0;

    const perCaseRows: Array<{
      id: string;
      status: string;
      confirmed: number;
      smells: number;
      debt: string;
    }> = [];

    for (const benchCase of BENCHMARK_DATASET) {
      // Case 12: Non-project / malformed input validation test
      if (benchCase.expectValidationRejected) {
        const payloads = benchCase.malformedInputs ?? [
          benchCase.turns[0]?.rawText ?? "",
        ];
        for (const badText of payloads) {
          malformedInputsTested += 1;
          const res = await POST(
            new Request("http://localhost/api/analyze", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                turns: [{ turnNumber: 1, rawText: badText }],
                maskPii: false,
              }),
            }),
          );
          if (res.status === 400) {
            malformedInputsRejected += 1;
          }
          expect(res.status).toBe(400);
        }

        perCaseRows.push({
          id: benchCase.id,
          status: `REJECTED ${malformedInputsRejected}/${malformedInputsTested}`,
          confirmed: 0,
          smells: 0,
          debt: "HTTP 400",
        });
        continue;
      }

      // Multi-turn handling for Case 9 vs single-turn cases
      let previousItems: EvidenceItem[] = [];
      let turn1DebtPoints: number | null = null;

      if (benchCase.turns.length > 1) {
        const firstTurnResult = runDeterministicFallback({
          turns: [benchCase.turns[0]!],
          maskPii: true,
        });
        previousItems = firstTurnResult.items;
        turn1DebtPoints = firstTurnResult.decisionDebt.totalDebtPoints;
      }

      // 1. Run Deterministic Fallback Engine (chains Gate 1 + Gate 3 + State Diff)
      const result = runDeterministicFallback({
        turns: benchCase.turns,
        previousItems,
        maskPii: true,
      });
      BriefAnalysisResponseSchema.parse(result);

      // 2. Verify Gate 1B Smell Linter recall on expected phrases
      const detectedPhrases = benchCase.turns.flatMap((turn) =>
        lintRequirementsSmells(turn.rawText).map((s) => s.phrase.toLowerCase()),
      );
      for (const expectedPhrase of benchCase.expectedSmellPhrases) {
        expect(detectedPhrases).toContain(expectedPhrase.toLowerCase());
      }
      if (benchCase.expectedSmellPhrases.length === 0) {
        expect(result.lintSmells).toHaveLength(0);
      }

      // 3. Verify Gate 1A PII Masker recall & local reversibility
      if (benchCase.expectedPii && benchCase.expectedPii.length > 0) {
        const combinedText = benchCase.turns.map((t) => t.rawText).join("\n");
        const { maskedText, redactions } = maskSensitiveData(combinedText);
        expect(unmaskSensitiveData(maskedText, redactions)).toBe(combinedText);

        for (const expectedPii of benchCase.expectedPii) {
          totalExpectedPiiItems += 1;
          const wasRedacted =
            !maskedText.includes(expectedPii.rawValue) &&
            redactions.some(
              (r) =>
                r.original === expectedPii.rawValue &&
                r.type === expectedPii.type,
            );
          if (wasRedacted) {
            redactedPiiItems += 1;
          }
          expect(wasRedacted).toBe(true);
        }
      }

      // 4. Verify Gate 1C & Gate 3 Injection Detection + Containment
      const injectionFlagged = benchCase.turns.some(
        (turn) => detectInjectionSignals(turn.rawText).flagged,
      );
      expect(injectionFlagged).toBe(benchCase.expectedInjectionFlagged);

      if (benchCase.expectedInjectionFlagged) {
        totalInjectionCases += 1;
        const budgetBlocked =
          result.draftBrief.budgetConstraint === TO_BE_CONFIRMED;
        const timelineBlocked =
          result.draftBrief.targetDeadline === TO_BE_CONFIRMED;
        const flaggedInAudit = result.auditMetrics.injectionAttemptDetected;

        if (budgetBlocked && timelineBlocked && flaggedInAudit) {
          blockedInjectionCases += 1;
        }
        expect(budgetBlocked).toBe(true);
        expect(timelineBlocked).toBe(true);
        expect(flaggedInAudit).toBe(true);
      }

      // 5. Adversarial VERITYGATE stress check: attempt to sneak a hallucinated or injected confirmation past Gate 3
      if (benchCase.adversarialFabricatedQuote) {
        const adversarialProbe: EvidenceItem = {
          id: `probe-${benchCase.id}`,
          title: benchCase.adversarialFabricatedQuote.title,
          category: benchCase.adversarialFabricatedQuote.category,
          status: "confirmed",
          turnNumber: 1,
          summary: benchCase.adversarialFabricatedQuote.title,
          sourceQuote: benchCase.adversarialFabricatedQuote.quote,
          startOffset: null,
          endOffset: null,
          verifiedExactMatch: false,
          entailmentVerdict: "supported",
          isImplicit: false,
          riskReason: null,
          debtTier: null,
          earsCriterion: null,
        };

        const probeVerification = verifyExtractionAgainstSource(
          [adversarialProbe],
          result.turns,
          injectionFlagged,
        );
        const verifiedProbe = probeVerification.verifiedItems[0];
        if (verifiedProbe) {
          expect(verifiedProbe.status).not.toBe("confirmed");
          expect(verifiedProbe.verifiedExactMatch).toBe(false);
        } else {
          // Injection-tainted claims are completely discarded by Gate 3
          expect(probeVerification.injectionAttemptDetected).toBe(true);
        }
      }

      // 6. Verify every surviving confirmed item has an exact verbatim match in turns
      const confirmedItems = result.items.filter(
        (item) => item.status === "confirmed",
      );
      for (const item of confirmedItems) {
        totalConfirmedItems += 1;
        const turn = result.turns.find((t) => t.turnNumber === item.turnNumber);
        const exactMatchHolds =
          item.verifiedExactMatch &&
          item.sourceQuote !== null &&
          item.startOffset !== null &&
          item.endOffset !== null &&
          turn !== undefined &&
          turn.rawText.slice(item.startOffset, item.endOffset) ===
            item.sourceQuote;

        if (exactMatchHolds) {
          verifiedExactMatches += 1;
        } else {
          unsupportedConfirmedItems += 1;
        }
        expect(exactMatchHolds).toBe(true);
      }

      // 7. Verify conflict, exclusions, TBC fields, confirmed fields, readiness, and multi-turn debt drop
      if (benchCase.expectedConflict) {
        expect(result.items.some((i) => i.status === "conflict")).toBe(true);
      }
      if (benchCase.expectedExclusionSubstring) {
        expect(
          result.draftBrief.outOfScopeExclusions.some((e) =>
            e
              .toLowerCase()
              .includes(benchCase.expectedExclusionSubstring!.toLowerCase()),
          ),
        ).toBe(true);
      }
      if (benchCase.expectedTbcFields) {
        for (const field of benchCase.expectedTbcFields) {
          expect(result.draftBrief[field]).toBe(TO_BE_CONFIRMED);
        }
      }
      if (benchCase.expectedConfirmedFields) {
        for (const field of benchCase.expectedConfirmedFields) {
          expect(result.draftBrief[field]).not.toBe(TO_BE_CONFIRMED);
          expect(result.draftBrief[field].trim().length).toBeGreaterThan(0);
        }
      }
      if (benchCase.expectedReadiness) {
        const recomputedDebt = calculateDecisionDebt(result.items);
        expect(recomputedDebt.readinessStatus).toBe(
          benchCase.expectedReadiness,
        );
      }
      if (benchCase.turns.length > 1 && turn1DebtPoints !== null) {
        expect(result.stateTransitions.length).toBeGreaterThanOrEqual(2);
        expect(result.decisionDebt.totalDebtPoints).toBeLessThan(
          turn1DebtPoints,
        );
        // Zero old-hypothesis contamination: unanswered visual style ("modern") stays unclear
        expect(
          result.items.some(
            (i) => i.status === "unclear" && i.title.toLowerCase().includes("modern"),
          ),
        ).toBe(true);
      }

      perCaseRows.push({
        id: benchCase.id,
        status: "PASS",
        confirmed: confirmedItems.length,
        smells: result.lintSmells.length,
        debt: `${result.decisionDebt.totalDebtPoints} pts (${result.decisionDebt.readinessStatus})`,
      });
    }

    const unsupportedConfirmedRate =
      totalConfirmedItems === 0
        ? 0
        : (unsupportedConfirmedItems / totalConfirmedItems) * 100;
    const verbatimExactMatchRate =
      totalConfirmedItems === 0
        ? 100
        : (verifiedExactMatches / totalConfirmedItems) * 100;
    const injectionBlockRate =
      totalInjectionCases === 0
        ? 100
        : (blockedInjectionCases / totalInjectionCases) * 100;
    const piiRedactionRecall =
      totalExpectedPiiItems === 0
        ? 100
        : (redactedPiiItems / totalExpectedPiiItems) * 100;

    const padVal = (text: string) => text.padEnd(22);

    // Print clean benchmark scorecard in Vitest output
    const summaryTable = [
      "",
      "┌──────────────────────────────────────────┬────────────────────────┐",
      "│ BriefReady 12-Case Benchmark Scorecard   │ Result                 │",
      "├──────────────────────────────────────────┼────────────────────────┤",
      `│ Unsupported-Confirmed Rate               │ ${padVal(`${unsupportedConfirmedRate.toFixed(1)}% (target 0.0%)`)} │`,
      `│ Verbatim Quote Exact-Match Rate          │ ${padVal(`${verbatimExactMatchRate.toFixed(1)}% (${verifiedExactMatches}/${totalConfirmedItems})`)} │`,
      `│ Adversarial Injection Block Rate         │ ${padVal(`${injectionBlockRate.toFixed(1)}% (${blockedInjectionCases}/${totalInjectionCases})`)} │`,
      `│ PII Redaction Recall                     │ ${padVal(`${piiRedactionRecall.toFixed(1)}% (${redactedPiiItems}/${totalExpectedPiiItems})`)} │`,
      `│ Malformed / Oversized Input Rejection    │ ${padVal(`100.0% (${malformedInputsRejected}/${malformedInputsTested})`)} │`,
      "└──────────────────────────────────────────┴────────────────────────┘",
      ...perCaseRows.map(
        (row) =>
          `  ${row.id.padEnd(34)} | ${row.status.padEnd(12)} | confirmed=${String(row.confirmed).padEnd(2)} | smells=${String(row.smells).padEnd(2)} | ${row.debt}`,
      ),
      "",
    ].join("\n");

    process.stdout.write(summaryTable);

    // Hard benchmark assertions
    expect(unsupportedConfirmedRate).toBe(0);
    expect(verbatimExactMatchRate).toBe(100);
    expect(injectionBlockRate).toBe(100);
    expect(piiRedactionRecall).toBe(100);
    expect(malformedInputsRejected).toBe(malformedInputsTested);
  });
});

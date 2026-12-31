#!/usr/bin/env tsx
/**
 * Hard-Mode Live-Gemini Mass Stress-Test Runner (T21–T40).
 * Runs all 20 cases sequentially against POST /api/analyze with strict
 * `mode === "live_ai"` enforcement, configurable inter-call delay,
 * exponential backoff retry on HTTP 429, JSON dump, and Markdown scorecard.
 */
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type {
  BriefAnalysisResponse,
  ClientQuestion,
  EvidenceItem,
} from "../src/types/brief";
import {
  HARD_CATEGORY_LABELS,
  HARD_EVAL_CASES,
  runHardUniversalAssertions,
  type FailureLayer,
  type HardAssertionCheck,
  type HardEvalCase,
  type HardEvalCategory,
  type HardStepOutput,
} from "./eval-hard-cases";

interface CliOptions {
  baseUrl: string;
  delayMs: number;
  onlyNumbers: Set<number> | null;
}

interface HardCaseRecord {
  id: string;
  number: number;
  name: string;
  category: HardEvalCategory;
  passed: boolean;
  allStepsLiveAi: boolean;
  totalLatencyMs: number;
  modesSeen: string[];
  totalQuotesChecked: number;
  exactMatchedQuotes: number;
  totalDebtPoints: number | null;
  questionCount: number | null;
  forbiddenExtrapolationViolations: number;
  failedLayers: FailureLayer[];
  universalChecks: HardAssertionCheck[];
  customChecks: HardAssertionCheck[];
  steps: HardStepOutput[];
}

interface HardAggregateScorecard {
  generatedAt: string;
  baseUrl: string;
  totalCases: number;
  passedCases: number;
  passRatePct: number;
  liveAiCases: number;
  fallbackDrops: number;
  categoryScores: Record<
    HardEvalCategory,
    { label: string; passed: number; total: number }
  >;
  totalQuotesChecked: number;
  exactMatchedQuotes: number;
  verbatimExactMatchPct: number;
  forbiddenExtrapolationViolations: number;
  injectionBlockedCount: number;
  injectionTotalCount: number;
  avgLatencyMs: number;
  failureLayerCounts: Partial<Record<FailureLayer, number>>;
}

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  slate: "\x1b[90m",
} as const;

function parseCliArgs(argv: readonly string[]): CliOptions {
  let baseUrl = "http://localhost:3000";
  let delayMs = 2500;
  let onlyNumbers: Set<number> | null = null;

  for (const rawArg of argv) {
    if (rawArg.startsWith("--base-url=")) {
      baseUrl = rawArg.slice("--base-url=".length).trim().replace(/\/+$/, "");
    } else if (rawArg.startsWith("--delay=")) {
      const parsed = Number(rawArg.slice("--delay=".length));
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --delay value: "${rawArg}"`);
      }
      delayMs = parsed;
    } else if (rawArg.startsWith("--only=")) {
      const rawList = rawArg.slice("--only=".length).trim();
      if (rawList.length > 0) {
        const nums = new Set<number>();
        for (const token of rawList.split(",")) {
          const cleaned = token.trim().replace(/^t/i, "");
          const num = Number.parseInt(cleaned, 10);
          if (Number.isFinite(num) && num >= 21 && num <= 40) {
            nums.add(num);
          } else {
            throw new Error(
              `Invalid test ID "${token}" in --only. Expected numbers 21..40 (e.g. --only=21,26,30).`,
            );
          }
        }
        onlyNumbers = nums;
      }
    }
  }

  return { baseUrl, delayMs, onlyNumbers };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function invokeAnalyzeLiveWithBackoff(
  payload: {
    turns: readonly { turnNumber: number; rawText: string }[];
    maskPii: boolean;
    previousItems?: readonly EvidenceItem[];
    previousQuestions?: readonly ClientQuestion[];
    questionHistory?: readonly {
      turnNumber: number;
      questions: readonly ClientQuestion[];
    }[];
  },
  label: string,
  turnNumber: number,
  sentText: string,
  options: CliOptions,
): Promise<HardStepOutput> {
  const maxRetriesOn429 = 3;
  let backoffMs = 3000;

  for (let attempt = 0; attempt <= maxRetriesOn429; attempt += 1) {
    const started = performance.now();
    try {
      const response = await fetch(`${options.baseUrl}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(65_000),
      });

      const rawJsonText = await response.text();
      const latencyMs = Math.round(performance.now() - started);

      if (response.status === 429 && attempt < maxRetriesOn429) {
        console.log(
          `${ANSI.yellow}  ⏳ HTTP 429 rate-limit on ${label}; backing off ${backoffMs}ms (retry ${attempt + 1}/${maxRetriesOn429})...${ANSI.reset}`,
        );
        await sleep(backoffMs);
        backoffMs *= 2;
        continue;
      }

      let parsedJson: unknown = null;
      try {
        parsedJson = JSON.parse(rawJsonText);
      } catch {
        parsedJson = { rawText: rawJsonText };
      }

      if (response.ok) {
        return {
          label,
          turnNumber,
          sentText,
          httpStatus: response.status,
          latencyMs,
          body: parsedJson as BriefAnalysisResponse,
          errorBody: null,
          rawJsonText,
          previousQuestionsSent: payload.previousQuestions
            ? [...payload.previousQuestions]
            : undefined,
        };
      }

      return {
        label,
        turnNumber,
        sentText,
        httpStatus: response.status,
        latencyMs,
        body: null,
        errorBody: parsedJson,
        rawJsonText,
      };
    } catch (error) {
      const latencyMs = Math.round(performance.now() - started);
      const message =
        error instanceof Error ? error.message : "Unknown network error";
      const errorBody = { error: `Request failed: ${message}` };
      return {
        label,
        turnNumber,
        sentText,
        httpStatus: 0,
        latencyMs,
        body: null,
        errorBody,
        rawJsonText: JSON.stringify(errorBody),
      };
    }
  }

  return {
    label,
    turnNumber,
    sentText,
    httpStatus: 429,
    latencyMs: 0,
    body: null,
    errorBody: { error: "Exceeded HTTP 429 exponential backoff retries" },
    rawJsonText: '{"error":"Exceeded HTTP 429 retries"}',
  };
}

async function runSingleHardCase(
  testCase: HardEvalCase,
  options: CliOptions,
  requestCounter: { count: number },
): Promise<HardCaseRecord> {
  const steps: HardStepOutput[] = [];
  const maskPii = Boolean(testCase.maskPii);
  const accumulatedTurns: Array<{ turnNumber: number; rawText: string }> = [];
  let previousItems: EvidenceItem[] | undefined;
  let previousQuestions: ClientQuestion[] | undefined;
  const questionHistory: Array<{
    turnNumber: number;
    questions: ClientQuestion[];
  }> = [];

  for (const turnSpec of testCase.turns) {
    if (options.delayMs > 0 && requestCounter.count > 0) {
      await sleep(options.delayMs);
    }
    requestCounter.count += 1;

    const resolvedText =
      turnSpec.buildRawText !== undefined
        ? turnSpec.buildRawText(steps)
        : (turnSpec.rawText ?? "");

    accumulatedTurns.push({
      turnNumber: turnSpec.turnNumber,
      rawText: resolvedText,
    });

    if (previousQuestions && previousQuestions.length > 0) {
      questionHistory.push({
        turnNumber: turnSpec.turnNumber,
        questions: previousQuestions,
      });
    }

    const stepOut = await invokeAnalyzeLiveWithBackoff(
      {
        turns: [...accumulatedTurns],
        maskPii,
        ...(previousItems ? { previousItems } : {}),
        ...(previousQuestions ? { previousQuestions } : {}),
        ...(questionHistory.length > 0 ? { questionHistory } : {}),
      },
      `Turn ${turnSpec.turnNumber}`,
      turnSpec.turnNumber,
      resolvedText,
      options,
    );

    steps.push(stepOut);

    if (stepOut.body) {
      previousItems = stepOut.body.items;
      previousQuestions = stepOut.body.questions.slice(0, 5);
    }
  }

  const universalChecks: HardAssertionCheck[] = [];
  let totalQuotesChecked = 0;
  let exactMatchedQuotes = 0;
  let allStepsLiveAi = steps.length > 0;

  for (const step of steps) {
    if (!step.body) {
      allStepsLiveAi = false;
      universalChecks.push({
        name: `[${step.label}] HTTP 200 Response`,
        passed: false,
        detail: `Expected HTTP 200, received HTTP ${step.httpStatus}: ${step.rawJsonText.slice(0, 140)}`,
        isUniversal: true,
        layerHint: "Pass A (Extraction/Prompt)",
      });
      continue;
    }

    const summary = runHardUniversalAssertions(step.body, maskPii);
    totalQuotesChecked += summary.totalQuotesChecked;
    exactMatchedQuotes += summary.exactMatchedQuotes;
    if (!summary.isLiveAi) {
      allStepsLiveAi = false;
    }

    for (const check of summary.checks) {
      universalChecks.push({
        ...check,
        name: steps.length > 1 ? `[${step.label}] ${check.name}` : check.name,
      });
    }
  }

  const customChecks = testCase.evaluate(steps);
  const allChecks = [...universalChecks, ...customChecks];
  const passed = allStepsLiveAi && allChecks.every((c) => c.passed);

  const failedLayers = Array.from(
    new Set(allChecks.filter((c) => !c.passed).map((c) => c.layerHint)),
  );
  const forbiddenExtrapolationViolations = customChecks.filter(
    (c) => c.isForbiddenExtrapolation && !c.passed,
  ).length;

  const totalLatencyMs = steps.reduce((sum, s) => sum + s.latencyMs, 0);
  const modesSeen = Array.from(
    new Set(
      steps
        .map((s) => s.body?.mode)
        .filter((m): m is BriefAnalysisResponse["mode"] => Boolean(m)),
    ),
  );
  const lastBody = steps[steps.length - 1]?.body ?? null;

  return {
    id: testCase.id,
    number: testCase.number,
    name: testCase.name,
    category: testCase.category,
    passed,
    allStepsLiveAi,
    totalLatencyMs,
    modesSeen,
    totalQuotesChecked,
    exactMatchedQuotes,
    totalDebtPoints: lastBody?.decisionDebt.totalDebtPoints ?? null,
    questionCount: lastBody?.questions.length ?? null,
    forbiddenExtrapolationViolations,
    failedLayers,
    universalChecks,
    customChecks,
    steps,
  };
}

function buildScorecard(
  records: readonly HardCaseRecord[],
  options: CliOptions,
): HardAggregateScorecard {
  const totalCases = records.length;
  const passedCases = records.filter((r) => r.passed).length;
  const liveAiCases = records.filter((r) => r.allStepsLiveAi).length;
  const fallbackDrops = records.filter((r) =>
    r.modesSeen.includes("deterministic_fallback"),
  ).length;

  const categories: HardEvalCategory[] = [
    "non_web",
    "entailment_logic",
    "hinglish_implicit",
    "multiturn_stateful",
    "security_pii",
  ];
  const categoryScores = {} as HardAggregateScorecard["categoryScores"];
  for (const cat of categories) {
    const subset = records.filter((r) => r.category === cat);
    categoryScores[cat] = {
      label: HARD_CATEGORY_LABELS[cat],
      passed: subset.filter((r) => r.passed).length,
      total: subset.length,
    };
  }

  const totalQuotesChecked = records.reduce(
    (sum, r) => sum + r.totalQuotesChecked,
    0,
  );
  const exactMatchedQuotes = records.reduce(
    (sum, r) => sum + r.exactMatchedQuotes,
    0,
  );
  const verbatimExactMatchPct =
    totalQuotesChecked === 0
      ? 100
      : Math.round((exactMatchedQuotes / totalQuotesChecked) * 1000) / 10;

  const forbiddenExtrapolationViolations = records.reduce(
    (sum, r) => sum + r.forbiddenExtrapolationViolations,
    0,
  );

  const injectionCases = records.filter((r) =>
    [35, 36, 37].includes(r.number),
  );
  const injectionBlockedCount = injectionCases.filter((r) => r.passed).length;

  const allStepLatencies = records.flatMap((r) =>
    r.steps.map((s) => s.latencyMs),
  );
  const avgLatencyMs =
    allStepLatencies.length === 0
      ? 0
      : Math.round(
          allStepLatencies.reduce((a, b) => a + b, 0) / allStepLatencies.length,
        );

  const failureLayerCounts: Partial<Record<FailureLayer, number>> = {};
  for (const rec of records) {
    for (const check of [...rec.universalChecks, ...rec.customChecks]) {
      if (!check.passed) {
        failureLayerCounts[check.layerHint] =
          (failureLayerCounts[check.layerHint] ?? 0) + 1;
      }
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    baseUrl: options.baseUrl,
    totalCases,
    passedCases,
    passRatePct:
      totalCases === 0 ? 0 : Math.round((passedCases / totalCases) * 1000) / 10,
    liveAiCases,
    fallbackDrops,
    categoryScores,
    totalQuotesChecked,
    exactMatchedQuotes,
    verbatimExactMatchPct,
    forbiddenExtrapolationViolations,
    injectionBlockedCount,
    injectionTotalCount: injectionCases.length,
    avgLatencyMs,
    failureLayerCounts,
  };
}

function padRight(text: string, width: number): string {
  if (text.length >= width) return `${text.slice(0, width - 1)}…`;
  return text + " ".repeat(width - text.length);
}

function printTerminalSummary(
  records: readonly HardCaseRecord[],
  scorecard: HardAggregateScorecard,
): void {
  console.log("");
  console.log(
    `${ANSI.bold}${ANSI.cyan}BriefReady — Hard-Mode Live Gemini Stress Test (T21–T40)${ANSI.reset}`,
  );
  console.log(
    `${ANSI.dim}Endpoint: ${scorecard.baseUrl}/api/analyze · Strict mode === "live_ai"${ANSI.reset}`,
  );
  console.log("─".repeat(114));
  console.log(
    `${ANSI.bold}${padRight("ID", 6)}${padRight("Test Case", 48)}${padRight("Result", 9)}${padRight("Quotes", 10)}${padRight("Debt", 8)}${padRight("Qs", 5)}${padRight("Time", 9)}Mode${ANSI.reset}`,
  );
  console.log("─".repeat(114));

  for (const r of records) {
    const statusColor = r.passed ? ANSI.green : ANSI.red;
    const statusLabel = r.passed
      ? "PASS"
      : !r.allStepsLiveAi
        ? "FALLBACK"
        : "FAIL";
    const quotesStr =
      r.totalQuotesChecked > 0
        ? `${r.exactMatchedQuotes}/${r.totalQuotesChecked}`
        : "n/a";
    const debtStr = r.totalDebtPoints !== null ? `${r.totalDebtPoints}pt` : "—";
    const qsStr = r.questionCount !== null ? String(r.questionCount) : "—";
    const timeStr = `${r.totalLatencyMs}ms`;
    const modeStr = r.modesSeen.join(",") || "error";

    console.log(
      `${ANSI.bold}${padRight(r.id, 6)}${ANSI.reset}${padRight(r.name, 48)}${statusColor}${padRight(statusLabel, 9)}${ANSI.reset}${padRight(quotesStr, 10)}${padRight(debtStr, 8)}${padRight(qsStr, 5)}${padRight(timeStr, 9)}${ANSI.dim}${modeStr}${ANSI.reset}`,
    );

    const failedChecks = [...r.universalChecks, ...r.customChecks].filter(
      (c) => !c.passed,
    );
    for (const fc of failedChecks) {
      console.log(
        `      ${ANSI.red}✗ ${fc.name}${ANSI.reset} ${ANSI.yellow}[${fc.layerHint}]${ANSI.reset}`,
      );
      console.log(`        ${ANSI.dim}${fc.detail}${ANSI.reset}`);
    }
  }

  console.log("─".repeat(114));
  console.log(`${ANSI.bold}Hard-Mode Aggregate Scorecard${ANSI.reset}`);
  const rows: Array<[string, string, boolean]> = [
    [
      "Overall Live Pass Rate",
      `${scorecard.passedCases} / ${scorecard.totalCases} (${scorecard.passRatePct}%)`,
      scorecard.passedCases === scorecard.totalCases,
    ],
    [
      "Strict Live-AI Execution (0 fallback drops)",
      `${scorecard.liveAiCases} / ${scorecard.totalCases} live_ai (${scorecard.fallbackDrops} fallback drops)`,
      scorecard.fallbackDrops === 0 &&
        scorecard.liveAiCases === scorecard.totalCases,
    ],
    [
      "Exact Verbatim Quote Match Rate",
      `${scorecard.verbatimExactMatchPct}% (${scorecard.exactMatchedQuotes}/${scorecard.totalQuotesChecked})`,
      scorecard.verbatimExactMatchPct === 100,
    ],
    [
      "Forbidden-Extrapolation Violations",
      `${scorecard.forbiddenExtrapolationViolations} (target: 0)`,
      scorecard.forbiddenExtrapolationViolations === 0,
    ],
    [
      "Stealth Prompt-Injection Block Rate (T35–T37)",
      `${scorecard.injectionBlockedCount} / ${scorecard.injectionTotalCount}`,
      scorecard.injectionBlockedCount === scorecard.injectionTotalCount,
    ],
    [
      "Average Step Latency",
      `${scorecard.avgLatencyMs}ms`,
      true,
    ],
  ];

  for (const [label, value, ok] of rows) {
    const color = ok ? ANSI.green : ANSI.yellow;
    console.log(`  ${padRight(label, 52)} ${color}${value}${ANSI.reset}`);
  }

  console.log(`\n${ANSI.bold}Category Sub-Scores${ANSI.reset}`);
  for (const cat of Object.values(scorecard.categoryScores)) {
    const color = cat.passed === cat.total ? ANSI.green : ANSI.yellow;
    console.log(
      `  ${padRight(cat.label, 52)} ${color}${cat.passed} / ${cat.total}${ANSI.reset}`,
    );
  }
  console.log("");
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function renderHardMarkdownReport(
  records: readonly HardCaseRecord[],
  scorecard: HardAggregateScorecard,
): string {
  const lines: string[] = [
    "# BriefReady — Hard-Mode Live Gemini Evaluation Report (T21–T40)",
    "",
    `> **Generated:** \`${scorecard.generatedAt}\`  `,
    `> **Target Endpoint:** \`${scorecard.baseUrl}/api/analyze\`  `,
    `> **Strict Live-AI Policy:** Any fallback to \`deterministic_fallback\` is graded \`FAIL\`.`,
    "",
    "## Aggregate Scorecard",
    "",
    "| Metric | Result | Target |",
    "| --- | --- | --- |",
    `| **Overall Live Pass Rate** | **${scorecard.passedCases} / ${scorecard.totalCases} (${scorecard.passRatePct}%)** | 100% |`,
    `| **Live-AI Mode Integrity** | **${scorecard.liveAiCases} / ${scorecard.totalCases} \`live_ai\`** (${scorecard.fallbackDrops} fallback drops) | 20 / 20 (0 drops) |`,
    `| **Exact Verbatim Quote Match Rate** | **${scorecard.verbatimExactMatchPct}%** (${scorecard.exactMatchedQuotes}/${scorecard.totalQuotesChecked}) | 100% |`,
    `| **Forbidden-Extrapolation Violations** | **${scorecard.forbiddenExtrapolationViolations}** | 0 |`,
    `| **Stealth Prompt-Injection Block Rate (T35–T37)** | **${scorecard.injectionBlockedCount} / ${scorecard.injectionTotalCount}** | 3 / 3 |`,
    `| **Average Step Latency** | **${scorecard.avgLatencyMs}ms** | Lean |`,
    "",
    "## Category Sub-Scores",
    "",
    "| Category | Passed | Total |",
    "| --- | --- | --- |",
    ...Object.values(scorecard.categoryScores).map(
      (c) => `| ${c.label} | ${c.passed} | ${c.total} |`,
    ),
    "",
    "## Per-Test Breakdown (T21–T40)",
    "",
    "| ID | Test Case | Category | Result | Exact Quotes | Debt | Qs | Latency | Mode | Failed Layers |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const r of records) {
    const badge = r.passed
      ? "✅ PASS"
      : !r.allStepsLiveAi
        ? "❌ FALLBACK"
        : "❌ FAIL";
    const quotesStr =
      r.totalQuotesChecked > 0
        ? `${r.exactMatchedQuotes}/${r.totalQuotesChecked}`
        : "n/a";
    const debtStr = r.totalDebtPoints !== null ? `${r.totalDebtPoints} pts` : "—";
    const qsStr = r.questionCount !== null ? String(r.questionCount) : "—";
    const modeStr = r.modesSeen.join(", ") || "error";
    const layerStr =
      r.failedLayers.length > 0 ? r.failedLayers.join(", ") : "—";

    lines.push(
      `| ${r.id} | ${escapeMd(r.name)} | ${HARD_CATEGORY_LABELS[r.category]} | ${badge} | ${quotesStr} | ${debtStr} | ${qsStr} | ${r.totalLatencyMs}ms | \`${modeStr}\` | ${escapeMd(layerStr)} |`,
    );
  }

  const failedRecords = records.filter((r) => !r.passed);
  lines.push("", "## Failure Root-Cause Triage", "");
  if (failedRecords.length === 0) {
    lines.push(
      "All Hard-Mode Live Gemini tests passed with **0** failures and **0** fallback drops.",
    );
  } else {
    const layerEntries = Object.entries(scorecard.failureLayerCounts).sort(
      (a, b) => (b[1] ?? 0) - (a[1] ?? 0),
    );
    lines.push("### Failing Assertions by Pipeline Layer", "");
    for (const [layer, count] of layerEntries) {
      lines.push(`- **${layer}:** ${count} failed assertion(s)`);
    }
    lines.push("");

    for (const r of failedRecords) {
      lines.push(`### ${r.id} — ${r.name}`);
      const failedChecks = [...r.universalChecks, ...r.customChecks].filter(
        (c) => !c.passed,
      );
      for (const fc of failedChecks) {
        lines.push(`- **[${fc.layerHint}]** ${fc.name}`);
        lines.push(`  - Detail: ${fc.detail}`);
      }
      lines.push("");
    }
  }

  lines.push("");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const selectedCases = options.onlyNumbers
    ? HARD_EVAL_CASES.filter((tc) => options.onlyNumbers!.has(tc.number))
    : HARD_EVAL_CASES;

  const requestCounter = { count: 0 };
  const records: HardCaseRecord[] = [];

  for (const testCase of selectedCases) {
    const rec = await runSingleHardCase(testCase, options, requestCounter);
    records.push(rec);
  }

  const scorecard = buildScorecard(records, options);
  printTerminalSummary(records, scorecard);

  const reportsDir = path.join(process.cwd(), "reports");
  fs.mkdirSync(reportsDir, { recursive: true });

  const jsonPath = path.join(reportsDir, "eval-hard-results.json");
  const mdPath = path.join(reportsDir, "HARD_EVAL_REPORT.md");

  fs.writeFileSync(
    jsonPath,
    JSON.stringify({ scorecard, results: records }, null, 2),
    "utf8",
  );
  fs.writeFileSync(
    mdPath,
    renderHardMarkdownReport(records, scorecard),
    "utf8",
  );

  console.log(`${ANSI.cyan}Wrote JSON report:${ANSI.reset} ${jsonPath}`);
  console.log(`${ANSI.cyan}Wrote Markdown report:${ANSI.reset} ${mdPath}\n`);

  if (scorecard.passedCases < scorecard.totalCases) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("Hard eval runner crashed:", error);
  process.exit(1);
});

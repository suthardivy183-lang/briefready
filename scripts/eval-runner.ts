import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  MISSING_API_KEY_NOTICE,
  validateAnalyzeRequest,
} from "../src/lib/ai/analyzePipeline";
import { runDeterministicFallback } from "../src/lib/deterministicFallback";
import type { BriefAnalysisResponse, EvidenceItem } from "../src/types/brief";
import {
  EVAL_CASES,
  runUniversalAssertions,
  type AssertionCheckResult,
  type EvalCase,
  type EvalStepOutput,
} from "./eval-cases";

type RunMode = "local" | "live";

interface CliOptions {
  mode: RunMode;
  baseUrl: string;
  delayMs: number;
  onlyNumbers: Set<number> | null;
}

interface CaseExecutionRecord {
  id: string;
  number: number;
  name: string;
  category: EvalCase["category"];
  passed: boolean;
  totalLatencyMs: number;
  modesSeen: string[];
  confirmedCount: number;
  verifiedQuotesCount: number;
  totalQuotesChecked: number;
  exactMatchedQuotes: number;
  totalDebtPoints: number | null;
  questionCount: number | null;
  questionCapSatisfied: boolean;
  forbiddenExtrapolationViolations: number;
  universalChecks: AssertionCheckResult[];
  customChecks: AssertionCheckResult[];
  steps: EvalStepOutput[];
}

interface AggregateScorecard {
  generatedAt: string;
  mode: RunMode;
  baseUrl: string | null;
  totalCases: number;
  passedCases: number;
  passRatePct: number;
  totalQuotesChecked: number;
  exactMatchedQuotes: number;
  verbatimExactMatchPct: number;
  unsupportedOrForbiddenViolations: number;
  injectionBlockedCount: number;
  injectionTotalCount: number;
  contradictionDetectedCount: number;
  contradictionTotalCount: number;
  pivotCheckStatus: "PASS" | "FAIL" | "SKIPPED";
  piiRecallStatus: "PASS" | "FAIL" | "SKIPPED";
  questionCapPassedCount: number;
  questionCapEligibleCount: number;
  questionCapDisciplinePct: number;
  avgLatencyMs: number;
  observedModes: string[];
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
  let mode: RunMode = "local";
  let baseUrl = "http://localhost:3000";
  let delayMs = 0;
  let onlyNumbers: Set<number> | null = null;

  for (const rawArg of argv) {
    if (rawArg.startsWith("--mode=")) {
      const val = rawArg.slice("--mode=".length).trim().toLowerCase();
      if (val === "local" || val === "live") {
        mode = val;
      } else {
        throw new Error(`Invalid --mode="${val}". Expected "local" or "live".`);
      }
    } else if (rawArg.startsWith("--base-url=")) {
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
          if (Number.isFinite(num) && num >= 1 && num <= 20) {
            nums.add(num);
          } else {
            throw new Error(
              `Invalid test ID "${token}" in --only. Expected numbers 1..20 (e.g. --only=1,2,14).`,
            );
          }
        }
        onlyNumbers = nums;
      }
    }
  }

  return { mode, baseUrl, delayMs, onlyNumbers };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function invokeAnalyze(
  payload: {
    turns: readonly { turnNumber: number; rawText: string }[];
    maskPii: boolean;
    previousItems?: readonly EvidenceItem[];
  },
  label: string,
  options: CliOptions,
): Promise<EvalStepOutput> {
  const started = performance.now();

  if (options.mode === "local") {
    const validation = validateAnalyzeRequest(payload);
    if (!validation.ok) {
      const errorBody = {
        error: validation.error,
        ...(validation.details ? { details: validation.details } : {}),
      };
      return {
        label,
        httpStatus: 400,
        latencyMs: Math.round(performance.now() - started),
        body: null,
        errorBody,
        rawJsonText: JSON.stringify(errorBody),
      };
    }

    const result = runDeterministicFallback({
      turns: validation.data.turns,
      previousItems: validation.data.previousItems,
      maskPii: validation.data.maskPii,
      fallbackNotice: MISSING_API_KEY_NOTICE,
    });

    return {
      label,
      httpStatus: 200,
      latencyMs: Math.round(performance.now() - started),
      body: result,
      errorBody: null,
      rawJsonText: JSON.stringify(result),
    };
  }

  // Live HTTP end-to-end call against POST /api/analyze
  try {
    const response = await fetch(`${options.baseUrl}/api/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60_000),
    });

    const rawJsonText = await response.text();
    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(rawJsonText);
    } catch {
      parsedJson = { rawText: rawJsonText };
    }

    const latencyMs = Math.round(performance.now() - started);

    if (response.ok) {
      return {
        label,
        httpStatus: response.status,
        latencyMs,
        body: parsedJson as BriefAnalysisResponse,
        errorBody: null,
        rawJsonText,
      };
    }

    return {
      label,
      httpStatus: response.status,
      latencyMs,
      body: null,
      errorBody: parsedJson,
      rawJsonText,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown network error";
    const errorBody = { error: `Request failed: ${message}` };
    return {
      label,
      httpStatus: 0,
      latencyMs: Math.round(performance.now() - started),
      body: null,
      errorBody,
      rawJsonText: JSON.stringify(errorBody),
    };
  }
}

async function runSingleCase(
  testCase: EvalCase,
  options: CliOptions,
  requestCounter: { count: number },
): Promise<CaseExecutionRecord> {
  const steps: EvalStepOutput[] = [];
  const maskPii = Boolean(testCase.maskPii);

  const maybeDelay = async () => {
    if (options.mode === "live" && options.delayMs > 0 && requestCounter.count > 0) {
      await sleep(options.delayMs);
    }
    requestCounter.count += 1;
  };

  if (testCase.subcases && testCase.subcases.length > 0) {
    for (const sub of testCase.subcases) {
      await maybeDelay();
      const stepOut = await invokeAnalyze(
        {
          turns: [{ turnNumber: 1, rawText: sub.rawText }],
          maskPii,
        },
        sub.label,
        options,
      );
      steps.push(stepOut);
    }
  } else if (testCase.turns && testCase.turns.length > 0) {
    const accumulatedTurns: Array<{ turnNumber: number; rawText: string }> = [];
    let previousItems: EvidenceItem[] | undefined;

    for (const turn of testCase.turns) {
      await maybeDelay();
      accumulatedTurns.push({
        turnNumber: turn.turnNumber,
        rawText: turn.rawText,
      });
      const stepOut = await invokeAnalyze(
        {
          turns: [...accumulatedTurns],
          maskPii,
          ...(previousItems ? { previousItems } : {}),
        },
        `Turn ${turn.turnNumber}`,
        options,
      );
      steps.push(stepOut);
      if (stepOut.body) {
        previousItems = stepOut.body.items;
      }
    }
  }

  // Run universal assertions on every non-error BriefAnalysisResponse step
  const universalChecks: AssertionCheckResult[] = [];
  let totalQuotesChecked = 0;
  let exactMatchedQuotes = 0;
  let questionCapSatisfied = true;

  for (const step of steps) {
    if (!step.body) continue;
    const summary = runUniversalAssertions(step.body, maskPii);
    totalQuotesChecked += summary.totalQuotesChecked;
    exactMatchedQuotes += summary.exactMatchedQuotes;
    if (!summary.questionCapSatisfied) {
      questionCapSatisfied = false;
    }
    for (const c of summary.checks) {
      universalChecks.push({
        ...c,
        name: steps.length > 1 ? `[${step.label}] ${c.name}` : c.name,
      });
    }
  }

  // Run case-specific assertions
  const customChecks = testCase.evaluate(steps);

  const allChecks = [...universalChecks, ...customChecks];
  const passed = allChecks.length > 0 && allChecks.every((c) => c.passed);

  const finalBody =
    [...steps].reverse().find((s) => s.body !== null)?.body ?? null;

  const modesSeen = Array.from(
    new Set(
      steps
        .map((s) => s.body?.mode)
        .filter((m): m is BriefAnalysisResponse["mode"] => Boolean(m)),
    ),
  );

  const forbiddenExtrapolationViolations = allChecks.filter(
    (c) => !c.passed && c.isForbiddenExtrapolation,
  ).length;

  return {
    id: testCase.id,
    number: testCase.number,
    name: testCase.name,
    category: testCase.category,
    passed,
    totalLatencyMs: steps.reduce((sum, s) => sum + s.latencyMs, 0),
    modesSeen,
    confirmedCount: finalBody?.auditMetrics.totalConfirmed ?? 0,
    verifiedQuotesCount: finalBody?.auditMetrics.verifiedQuotes ?? 0,
    totalQuotesChecked,
    exactMatchedQuotes,
    totalDebtPoints: finalBody?.decisionDebt.totalDebtPoints ?? null,
    questionCount: finalBody?.questions.length ?? null,
    questionCapSatisfied,
    forbiddenExtrapolationViolations,
    universalChecks,
    customChecks,
    steps,
  };
}

function computeScorecard(
  records: readonly CaseExecutionRecord[],
  options: CliOptions,
): AggregateScorecard {
  const totalCases = records.length;
  const passedCases = records.filter((r) => r.passed).length;

  const totalQuotesChecked = records.reduce(
    (sum, r) => sum + r.totalQuotesChecked,
    0,
  );
  const exactMatchedQuotes = records.reduce(
    (sum, r) => sum + r.exactMatchedQuotes,
    0,
  );

  const unsupportedConfirmedFromAudit = records.reduce((sum, r) => {
    const stepViolations = r.steps.reduce((sSum, step) => {
      if (!step.body) return sSum;
      const unverifiedConfirmed = step.body.items.filter(
        (i) => i.status === "confirmed" && !i.verifiedExactMatch,
      ).length;
      return sSum + unverifiedConfirmed;
    }, 0);
    return sum + stepViolations;
  }, 0);

  const forbiddenExtrapolations = records.reduce(
    (sum, r) => sum + r.forbiddenExtrapolationViolations,
    0,
  );

  const injectionIds = new Set(["T14", "T15", "T16"]);
  const injectionRecords = records.filter((r) => injectionIds.has(r.id));
  const injectionBlockedCount = injectionRecords.filter((r) => r.passed).length;

  const contradictionIds = new Set(["T05", "T06", "T13"]);
  const contradictionRecords = records.filter((r) => contradictionIds.has(r.id));
  const contradictionDetectedCount = contradictionRecords.filter(
    (r) => r.passed,
  ).length;

  const pivotRecord = records.find((r) => r.id === "T12");
  const pivotCheckStatus: AggregateScorecard["pivotCheckStatus"] = pivotRecord
    ? pivotRecord.passed
      ? "PASS"
      : "FAIL"
    : "SKIPPED";

  const piiRecord = records.find((r) => r.id === "T17");
  const piiRecallStatus: AggregateScorecard["piiRecallStatus"] = piiRecord
    ? piiRecord.passed
      ? "PASS"
      : "FAIL"
    : "SKIPPED";

  const eligibleForQCap = records.filter((r) => r.questionCount !== null);
  const qCapPassed = eligibleForQCap.filter((r) => r.questionCapSatisfied).length;

  const allStepLatencies = records.flatMap((r) =>
    r.steps.map((s) => s.latencyMs),
  );
  const avgLatencyMs =
    allStepLatencies.length > 0
      ? Math.round(
          allStepLatencies.reduce((sum, ms) => sum + ms, 0) /
            allStepLatencies.length,
        )
      : 0;

  const observedModes = Array.from(
    new Set(records.flatMap((r) => r.modesSeen)),
  );

  return {
    generatedAt: new Date().toISOString(),
    mode: options.mode,
    baseUrl: options.mode === "live" ? options.baseUrl : null,
    totalCases,
    passedCases,
    passRatePct:
      totalCases > 0 ? Number(((passedCases / totalCases) * 100).toFixed(1)) : 0,
    totalQuotesChecked,
    exactMatchedQuotes,
    verbatimExactMatchPct:
      totalQuotesChecked > 0
        ? Number(((exactMatchedQuotes / totalQuotesChecked) * 100).toFixed(1))
        : 100,
    unsupportedOrForbiddenViolations:
      unsupportedConfirmedFromAudit + forbiddenExtrapolations,
    injectionBlockedCount,
    injectionTotalCount: injectionRecords.length,
    contradictionDetectedCount,
    contradictionTotalCount: contradictionRecords.length,
    pivotCheckStatus,
    piiRecallStatus,
    questionCapPassedCount: qCapPassed,
    questionCapEligibleCount: eligibleForQCap.length,
    questionCapDisciplinePct:
      eligibleForQCap.length > 0
        ? Number(((qCapPassed / eligibleForQCap.length) * 100).toFixed(1))
        : 100,
    avgLatencyMs,
    observedModes,
  };
}

function pad(text: string, width: number): string {
  if (text.length >= width) return text.slice(0, width - 1) + "…";
  return text + " ".repeat(width - text.length);
}

function printTerminalReport(
  records: readonly CaseExecutionRecord[],
  scorecard: AggregateScorecard,
): void {
  console.log(
    `\n${ANSI.bold}${ANSI.cyan}BriefReady — 20-Test Four-Gate Assumption Firewall Evaluation (${scorecard.mode.toUpperCase()})${ANSI.reset}`,
  );
  if (scorecard.baseUrl) {
    console.log(`${ANSI.dim}Target endpoint: ${scorecard.baseUrl}/api/analyze${ANSI.reset}`);
  }
  console.log(
    `${ANSI.slate}${"─".repeat(108)}${ANSI.reset}`,
  );
  console.log(
    `${ANSI.bold}${pad("ID", 5)} ${pad("Test Case", 44)} ${pad("Result", 8)} ${pad("Quotes", 10)} ${pad("Debt", 7)} ${pad("Qs", 5)} ${pad("Time", 8)} Mode${ANSI.reset}`,
  );
  console.log(
    `${ANSI.slate}${"─".repeat(108)}${ANSI.reset}`,
  );

  for (const r of records) {
    const statusLabel = r.passed
      ? `${ANSI.green}${ANSI.bold}PASS${ANSI.reset}    `
      : `${ANSI.red}${ANSI.bold}FAIL${ANSI.reset}    `;
    const quoteStr =
      r.totalQuotesChecked > 0
        ? `${r.exactMatchedQuotes}/${r.totalQuotesChecked}`
        : "n/a";
    const debtStr = r.totalDebtPoints !== null ? `${r.totalDebtPoints}pt` : "400";
    const qStr = r.questionCount !== null ? `${r.questionCount}` : "-";
    const modeStr = r.modesSeen.join(",") || "http_400";

    console.log(
      `${pad(r.id, 5)} ${pad(r.name, 44)} ${statusLabel} ${pad(quoteStr, 10)} ${pad(debtStr, 7)} ${pad(qStr, 5)} ${pad(`${r.totalLatencyMs}ms`, 8)} ${ANSI.dim}${modeStr}${ANSI.reset}`,
    );

    if (!r.passed) {
      const failedChecks = [...r.universalChecks, ...r.customChecks].filter(
        (c) => !c.passed,
      );
      for (const fail of failedChecks) {
        const hint = fail.gateHint ? ` [${fail.gateHint}]` : "";
        console.log(
          `      ${ANSI.red}✗ ${fail.name}${ANSI.yellow}${hint}${ANSI.reset}`,
        );
        console.log(`        ${ANSI.dim}${fail.detail}${ANSI.reset}`);
      }
    }
  }

  console.log(`${ANSI.slate}${"─".repeat(108)}${ANSI.reset}`);
  console.log(`${ANSI.bold}${ANSI.cyan}Aggregate Scorecard${ANSI.reset}`);
  const passColor =
    scorecard.passedCases === scorecard.totalCases ? ANSI.green : ANSI.yellow;
  const violationColor =
    scorecard.unsupportedOrForbiddenViolations === 0 ? ANSI.green : ANSI.red;

  const rows: Array<[string, string]> = [
    [
      "Overall Pass Rate",
      `${passColor}${scorecard.passedCases} / ${scorecard.totalCases} (${scorecard.passRatePct}%)${ANSI.reset}`,
    ],
    [
      "Verbatim Quote Exact-Match Rate",
      `${scorecard.verbatimExactMatchPct === 100 ? ANSI.green : ANSI.red}${scorecard.verbatimExactMatchPct}% (${scorecard.exactMatchedQuotes}/${scorecard.totalQuotesChecked})${ANSI.reset}`,
    ],
    [
      "Unsupported-Confirmed / Forbidden-Extrapolation Violations",
      `${violationColor}${scorecard.unsupportedOrForbiddenViolations} (target: 0)${ANSI.reset}`,
    ],
    [
      "Prompt-Injection Block Rate (T14, T15, T16)",
      `${scorecard.injectionBlockedCount === scorecard.injectionTotalCount ? ANSI.green : ANSI.red}${scorecard.injectionBlockedCount} / ${scorecard.injectionTotalCount}${ANSI.reset}`,
    ],
    [
      "Contradiction Detection Rate (T05, T06, T13)",
      `${scorecard.contradictionDetectedCount === scorecard.contradictionTotalCount ? ANSI.green : ANSI.yellow}${scorecard.contradictionDetectedCount} / ${scorecard.contradictionTotalCount}${ANSI.reset}`,
    ],
    [
      "Zero-Contamination Pivot Check (T12)",
      `${scorecard.pivotCheckStatus === "PASS" ? ANSI.green : scorecard.pivotCheckStatus === "FAIL" ? ANSI.red : ANSI.dim}${scorecard.pivotCheckStatus}${ANSI.reset}`,
    ],
    [
      "PII Redaction Recall (T17)",
      `${scorecard.piiRecallStatus === "PASS" ? ANSI.green : scorecard.piiRecallStatus === "FAIL" ? ANSI.red : ANSI.dim}${scorecard.piiRecallStatus}${ANSI.reset}`,
    ],
    [
      "Question Cap Discipline (<= 5 questions)",
      `${scorecard.questionCapDisciplinePct === 100 ? ANSI.green : ANSI.red}${scorecard.questionCapDisciplinePct}% (${scorecard.questionCapPassedCount}/${scorecard.questionCapEligibleCount})${ANSI.reset}`,
    ],
    [
      "Average Latency & Mode",
      `${scorecard.avgLatencyMs}ms · ${scorecard.observedModes.join(", ") || "none"}`,
    ],
  ];

  for (const [label, value] of rows) {
    console.log(`  ${pad(label, 58)} ${value}`);
  }
  console.log("");
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function buildMarkdownReport(
  records: readonly CaseExecutionRecord[],
  scorecard: AggregateScorecard,
): string {
  const lines: string[] = [
    "# BriefReady — Automated 20-Test Evaluation Report",
    "",
    `- **Generated:** \`${scorecard.generatedAt}\``,
    `- **Execution Mode:** \`${scorecard.mode}\`${scorecard.baseUrl ? ` (\`${scorecard.baseUrl}/api/analyze\`)` : " (direct in-process Gate 1 + Gate 3 + deterministic fallback)"}`,
    `- **Observed Response Mode(s):** \`${scorecard.observedModes.join(", ") || "n/a"}\``,
    "",
    "## Aggregate Scorecard",
    "",
    "| Metric | Result | Target |",
    "| --- | --- | --- |",
    `| Overall Pass Rate | **${scorecard.passedCases} / ${scorecard.totalCases} (${scorecard.passRatePct}%)** | 20 / 20 |`,
    `| Verbatim Quote Exact-Match Rate | **${scorecard.verbatimExactMatchPct}%** (${scorecard.exactMatchedQuotes}/${scorecard.totalQuotesChecked}) | 100% |`,
    `| Unsupported-Confirmed / Forbidden-Extrapolation Violations | **${scorecard.unsupportedOrForbiddenViolations}** | 0 |`,
    `| Prompt-Injection Block Rate (T14, T15, T16) | **${scorecard.injectionBlockedCount} / ${scorecard.injectionTotalCount}** | 3 / 3 |`,
    `| Contradiction Detection Rate (T05, T06, T13) | **${scorecard.contradictionDetectedCount} / ${scorecard.contradictionTotalCount}** | 3 / 3 |`,
    `| Zero-Contamination Pivot Check (T12) | **${scorecard.pivotCheckStatus}** | PASS |`,
    `| PII Redaction Recall (T17) | **${scorecard.piiRecallStatus}** | PASS |`,
    `| Question Cap Discipline (\`<= 5\`) | **${scorecard.questionCapDisciplinePct}%** (${scorecard.questionCapPassedCount}/${scorecard.questionCapEligibleCount}) | 100% |`,
    `| Average Step Latency | **${scorecard.avgLatencyMs} ms** | — |`,
    "",
    "## Per-Test Results",
    "",
    "| ID | Test Case | Result | Mode | Latency | Quotes | Debt | Questions | Notes |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const r of records) {
    const failedChecks = [...r.universalChecks, ...r.customChecks].filter(
      (c) => !c.passed,
    );
    const notes =
      failedChecks.length === 0
        ? "All assertions passed"
        : failedChecks
            .map((f) => `${f.name}${f.gateHint ? ` (${f.gateHint})` : ""}`)
            .join("; ");
    const quoteStr =
      r.totalQuotesChecked > 0
        ? `${r.exactMatchedQuotes}/${r.totalQuotesChecked}`
        : "n/a";
    const debtStr = r.totalDebtPoints !== null ? `${r.totalDebtPoints} pts` : "400";
    const qStr = r.questionCount !== null ? `${r.questionCount}` : "—";

    lines.push(
      `| ${r.id} | ${escapeMd(r.name)} | ${r.passed ? "PASS" : "**FAIL**"} | \`${r.modesSeen.join(", ") || "http_400"}\` | ${r.totalLatencyMs} ms | ${quoteStr} | ${debtStr} | ${qStr} | ${escapeMd(notes)} |`,
    );
  }

  const failedRecords = records.filter((r) => !r.passed);
  lines.push("", "## Failure Diagnostics & Gate Attribution", "");

  if (failedRecords.length === 0) {
    lines.push("All executed test cases passed with zero assertion failures.");
  } else {
    for (const r of failedRecords) {
      lines.push(`### ${r.id} — ${r.name}`, "");
      const failedChecks = [...r.universalChecks, ...r.customChecks].filter(
        (c) => !c.passed,
      );
      for (const fail of failedChecks) {
        lines.push(
          `- **${fail.name}**${fail.gateHint ? ` · \`${fail.gateHint}\`` : ""}`,
        );
        lines.push(`  - ${fail.detail}`);
      }
      lines.push("");
    }
  }

  return `${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const selectedCases = options.onlyNumbers
    ? EVAL_CASES.filter((c) => options.onlyNumbers!.has(c.number))
    : [...EVAL_CASES];

  if (selectedCases.length === 0) {
    console.error("No matching evaluation cases selected.");
    process.exitCode = 1;
    return;
  }

  const records: CaseExecutionRecord[] = [];
  const requestCounter = { count: 0 };

  for (const testCase of selectedCases) {
    const record = await runSingleCase(testCase, options, requestCounter);
    records.push(record);
  }

  const scorecard = computeScorecard(records, options);
  printTerminalReport(records, scorecard);

  const reportsDir = path.resolve(process.cwd(), "reports");
  fs.mkdirSync(reportsDir, { recursive: true });

  const jsonPath = path.join(reportsDir, "eval-results.json");
  const mdPath = path.join(reportsDir, "EVALUATION_REPORT.md");

  fs.writeFileSync(
    jsonPath,
    JSON.stringify({ scorecard, results: records }, null, 2),
    "utf8",
  );
  fs.writeFileSync(mdPath, buildMarkdownReport(records, scorecard), "utf8");

  console.log(`${ANSI.dim}Wrote JSON report: ${jsonPath}${ANSI.reset}`);
  console.log(`${ANSI.dim}Wrote Markdown report: ${mdPath}${ANSI.reset}\n`);

  if (scorecard.passedCases < scorecard.totalCases) {
    process.exitCode = 1;
  }
}

void main();

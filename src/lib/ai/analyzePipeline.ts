import { z } from "zod";
import {
  BriefAnalysisResponseSchema,
  EvidenceItemSchema,
  MAX_TOTAL_MESSAGE_CHARS,
  MIN_TOTAL_MESSAGE_CHARS,
  type BriefAnalysisResponse,
  type ChecklistItem,
  type DebtTier,
  type EvidenceItem,
  type EvidenceTurn,
  type ItemCategory,
  type LintSmell,
} from "@/types/brief";
import { getGeminiApiKey } from "@/lib/ai/geminiClient";
import {
  runPassAExtract,
  type PassAExtractionResult,
  type PassAOptions,
} from "@/lib/ai/passAExtract";
import {
  applyPassBVerdicts,
  runPassBAudit,
  type PassBAuditResult,
  type PassBOptions,
  type PassBVerdict,
} from "@/lib/ai/passBVerify";
import {
  sanitizeDraftBrief,
  verifyExtractionAgainstSource,
} from "@/lib/citationVerifier";
import { applySameTurnContradictionGuard } from "@/lib/contradictionGuard";
import { calculateDecisionDebt } from "@/lib/decisionDebt";
import { runDeterministicFallback } from "@/lib/deterministicFallback";
import { detectInjectionSignals } from "@/lib/injectionGuard";
import { maskSensitiveData } from "@/lib/piiMasker";
import { lintRequirementsSmells } from "@/lib/smellLinter";
import { computeStateTransitions } from "@/lib/stateDiff";

export { MAX_TOTAL_MESSAGE_CHARS, MIN_TOTAL_MESSAGE_CHARS };

export const MISSING_API_KEY_NOTICE =
  "Offline Deterministic Mode active: GEMINI_API_KEY is not configured. Gate 1 linting, PII masking, injection guard, and Gate 3 verification remain fully active.";

export const LIVE_AI_FALLBACK_NOTICE =
  "Live AI temporarily unavailable — switched cleanly to Offline Deterministic Mode with full Gate 1 and Gate 3 verification.";

export const AnalyzeTurnPayloadSchema = z.object({
  turnNumber: z.number().int().positive(),
  rawText: z.string(),
});

export const AnalyzeRequestSchema = z.object({
  turns: z.array(AnalyzeTurnPayloadSchema).min(1),
  maskPii: z.boolean().default(false),
  previousItems: z.array(EvidenceItemSchema).optional(),
});

export type AnalyzeRequestPayload = z.infer<typeof AnalyzeRequestSchema>;

export interface ValidationFailure {
  ok: false;
  error: string;
  details?: string[];
}

export interface ValidationSuccess {
  ok: true;
  data: AnalyzeRequestPayload;
}

export type AnalyzeValidationResult = ValidationSuccess | ValidationFailure;

/**
 * Heuristic guard rejecting empty, punctuation-only, single-character spam,
 * and keyboard-smash gibberish inputs cleanly with HTTP 400.
 */
export function isGibberishInput(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < MIN_TOTAL_MESSAGE_CHARS) {
    return true;
  }

  const words = trimmed.match(/\p{L}{2,}/gu) ?? [];
  if (words.length < 2) {
    return true;
  }

  const letters = (trimmed.match(/\p{L}/gu) ?? []).map((ch) => ch.toLowerCase());
  if (letters.length < 6) {
    return true;
  }

  const counts = new Map<string, number>();
  let maxCharCount = 0;
  for (const ch of letters) {
    const next = (counts.get(ch) ?? 0) + 1;
    counts.set(ch, next);
    if (next > maxCharCount) {
      maxCharCount = next;
    }
  }
  if (maxCharCount / letters.length > 0.75) {
    return true;
  }

  // Detect Latin keyboard-smash strings via low vowel ratio or extreme consonant runs
  const latinLetters = trimmed.match(/[a-zA-Z]/g) ?? [];
  if (latinLetters.length >= 10 && latinLetters.length === letters.length) {
    const vowelCount = latinLetters.filter((ch) => /[aeiouyAEIOUY]/.test(ch)).length;
    if (vowelCount / latinLetters.length < 0.12) {
      return true;
    }

    const longLatinWords = words.filter((word) => /^[a-zA-Z]{6,}$/.test(word));
    if (
      longLatinWords.length >= 2 &&
      longLatinWords.every((word) => /[bcdfghjklmnpqrstvwxz]{6,}/i.test(word))
    ) {
      return true;
    }
  }

  return false;
}

export function validateAnalyzeRequest(body: unknown): AnalyzeValidationResult {
  const parsed = AnalyzeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid request payload.",
      details: parsed.error.issues.map(
        (issue) => `${issue.path.join(".") || "body"}: ${issue.message}`,
      ),
    };
  }

  const nonEmptyTurns = parsed.data.turns.filter(
    (turn) => turn.rawText.trim().length > 0,
  );
  if (nonEmptyTurns.length === 0) {
    return {
      ok: false,
      error: "Please enter a client project message to analyze.",
    };
  }

  const combinedText = nonEmptyTurns
    .map((turn) => turn.rawText.trim())
    .join(" ");

  if (combinedText.length < MIN_TOTAL_MESSAGE_CHARS) {
    return {
      ok: false,
      error: `Client message must be at least ${MIN_TOTAL_MESSAGE_CHARS} characters.`,
    };
  }

  if (combinedText.length > MAX_TOTAL_MESSAGE_CHARS) {
    return {
      ok: false,
      error: `Client message exceeds the maximum length of ${MAX_TOTAL_MESSAGE_CHARS.toLocaleString()} characters.`,
    };
  }

  if (isGibberishInput(combinedText)) {
    return {
      ok: false,
      error:
        "Input does not look like a readable project message. Please paste actual client notes or requirements.",
    };
  }

  return {
    ok: true,
    data: {
      ...parsed.data,
      turns: nonEmptyTurns,
    },
  };
}

interface TurnSmells {
  turnNumber: number;
  smells: LintSmell[];
}

function classifySmellDefaults(smell: LintSmell): {
  category: ItemCategory;
  debtTier: DebtTier;
  title: string;
} {
  const lowered = smell.phrase.toLowerCase();

  switch (smell.category) {
    case "vague_timeframe":
      return {
        category: "timeline",
        debtTier: 1,
        title: `Vague timeframe ("${smell.phrase}")`,
      };
    case "open_list":
      return {
        category: "scope",
        debtTier: 1,
        title: `Open-ended scope list ("${smell.phrase}")`,
      };
    case "subjective_adjective":
      if (lowered === "cheap") {
        return {
          category: "budget",
          debtTier: 1,
          title: `Subjective budget term ("${smell.phrase}")`,
        };
      }
      if (lowered === "fast") {
        return {
          category: "timeline",
          debtTier: 1,
          title: `Unquantified speed expectation ("${smell.phrase}")`,
        };
      }
      return {
        category: "constraint",
        debtTier: 3,
        title: `Subjective requirement ("${smell.phrase}")`,
      };
    case "escape_clause":
      return {
        category: "constraint",
        debtTier: 2,
        title: `Ambiguous escape clause ("${smell.phrase}")`,
      };
    case "weak_imperative":
      return {
        category: "feature",
        debtTier: 2,
        title: `Weak imperative ("${smell.phrase}")`,
      };
    case "absolute":
      return {
        category: "constraint",
        debtTier: 2,
        title: `Unachievable absolute ("${smell.phrase}")`,
      };
  }
}

/**
 * Pipeline Step 4: Merges any Gate 1 smells that Pass A omitted so obvious
 * ambiguous terms (modern, simple, ASAP, etc.) never silently slip through.
 */
export function mergeMissedGate1Smells(
  items: readonly EvidenceItem[],
  smellsByTurn: readonly TurnSmells[],
): EvidenceItem[] {
  const merged: EvidenceItem[] = items.map((item) => ({ ...item }));
  let addedSeq = 1;

  for (const { turnNumber, smells } of smellsByTurn) {
    for (const smell of smells) {
      const loweredPhrase = smell.phrase.toLowerCase();

      // If a later turn already confirmed a concrete timeline, don't re-add stale vague timeframes from an earlier turn
      if (smell.category === "vague_timeframe") {
        const supersededByNewerConfirmedTimeline = merged.some(
          (item) =>
            item.category === "timeline" &&
            item.status === "confirmed" &&
            item.turnNumber > turnNumber,
        );
        if (supersededByNewerConfirmedTimeline) {
          continue;
        }
      }

      const alreadyCovered = merged.some((item) => {
        if (item.status !== "unclear" && item.status !== "conflict") {
          return false;
        }
        const quoteLower = item.sourceQuote?.toLowerCase() ?? "";
        const titleLower = item.title.toLowerCase();
        const summaryLower = item.summary.toLowerCase();
        return (
          quoteLower.includes(loweredPhrase) ||
          titleLower.includes(loweredPhrase) ||
          summaryLower.includes(loweredPhrase)
        );
      });

      if (alreadyCovered) {
        continue;
      }

      const defaults = classifySmellDefaults(smell);
      merged.push({
        id: `gate1-smell-${turnNumber}-${addedSeq++}`,
        title: defaults.title,
        category: defaults.category,
        status: "unclear",
        turnNumber,
        summary: `Gate 1 linter flagged "${smell.phrase}" (${smell.ruleCode}) as ambiguous.`,
        sourceQuote: smell.phrase,
        startOffset: smell.startOffset,
        endOffset: smell.endOffset,
        verifiedExactMatch: false,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason: smell.reason,
        debtTier: defaults.debtTier,
        earsCriterion: null,
      });
    }
  }

  return merged;
}

const SINGLETON_CONFIRMED_CATEGORIES: ReadonlySet<ItemCategory> = new Set([
  "scope",
  "timeline",
  "budget",
  "responsibility",
  "acceptance",
]);

/**
 * Prevents duplicate confirmed items across turns for singleton dimensions
 * (e.g., Turn 1 "five-page website" superseded by Turn 2 "eight pages"),
 * keeping only the latest turn's confirmed value active.
 */
export function deduplicateConfirmedSingletons(
  items: readonly EvidenceItem[],
): EvidenceItem[] {
  const maxTurnByCategory = new Map<ItemCategory, number>();
  for (const item of items) {
    if (
      item.status === "confirmed" &&
      SINGLETON_CONFIRMED_CATEGORIES.has(item.category)
    ) {
      const prev = maxTurnByCategory.get(item.category) ?? -1;
      if (item.turnNumber > prev) {
        maxTurnByCategory.set(item.category, item.turnNumber);
      }
    }
  }

  return items.filter((item) => {
    if (
      item.status === "confirmed" &&
      SINGLETON_CONFIRMED_CATEGORIES.has(item.category)
    ) {
      const maxTurn = maxTurnByCategory.get(item.category) ?? item.turnNumber;
      return item.turnNumber >= maxTurn;
    }
    return true;
  });
}

/**
 * Ensures checklist items marked "confirmed" correspond to verified confirmed
 * evidence quotes and never retain Pass B / Gate 3 downgraded claims.
 */
export function reconcileChecklist(
  checklist: readonly ChecklistItem[],
  verifiedItems: readonly EvidenceItem[],
): ChecklistItem[] {
  const confirmedQuotes = verifiedItems
    .filter(
      (item) =>
        item.status === "confirmed" &&
        item.verifiedExactMatch &&
        item.sourceQuote !== null,
    )
    .map((item) => item.sourceQuote!.toLowerCase());

  const downgradedQuotes = verifiedItems
    .filter(
      (item) =>
        (item.status === "unverified" || item.status === "missing") &&
        item.sourceQuote !== null,
    )
    .map((item) => item.sourceQuote!.toLowerCase());

  return checklist.reduce<ChecklistItem[]>((acc, entry) => {
    if (entry.status !== "confirmed") {
      acc.push({ ...entry, sourceQuote: null });
      return acc;
    }

    const quoteLower = entry.sourceQuote?.trim().toLowerCase() ?? "";
    if (!quoteLower) {
      acc.push({ ...entry, status: "tbc", sourceQuote: null });
      return acc;
    }

    const matchesDowngraded = downgradedQuotes.some(
      (bad) => quoteLower.includes(bad) || bad.includes(quoteLower),
    );
    if (matchesDowngraded) {
      return acc;
    }

    const matchesConfirmed = confirmedQuotes.some(
      (good) => good.includes(quoteLower) || quoteLower.includes(good),
    );

    if (matchesConfirmed) {
      acc.push({ ...entry });
    } else {
      acc.push({ ...entry, status: "tbc", sourceQuote: null });
    }

    return acc;
  }, []);
}

export interface PipelineDependencies {
  apiKey?: string | null;
  runPassA?: (
    turns: readonly EvidenceTurn[],
    lintSmells: readonly LintSmell[],
    injectionFlagged: boolean,
    options: PassAOptions,
  ) => Promise<PassAExtractionResult>;
  runPassB?: (
    verifiedItems: readonly EvidenceItem[],
    options: PassBOptions,
  ) => Promise<PassBVerdict[] | PassBAuditResult>;
  passAOptions?: Partial<PassAOptions>;
  passBOptions?: Partial<PassBOptions>;
}

/**
 * Stateless full orchestration pipeline for POST /api/analyze:
 * 1. Optional PII masking
 * 2. Gate 1 smell linting + injection detection
 * 3. Pass A structured extraction (20s timeout + 1 transient retry)
 * 4. Merge missed Gate 1 smells
 * 5. Gate 3 VERITYGATE citation & injection containment verification
 * 6. Pass B adversarial semantic entailment verification on confirmed items
 * 7. Draft brief lock + checklist reconciliation + decision debt + state diff
 * 8. Clean offline deterministic fallback on missing key or Gemini failure
 */
export async function executeAnalyzePipeline(
  payload: AnalyzeRequestPayload,
  deps: PipelineDependencies = {},
): Promise<BriefAnalysisResponse> {
  const nowIso = new Date().toISOString();
  const turns: EvidenceTurn[] = payload.turns.map((turn) => {
    const effectiveText = payload.maskPii
      ? maskSensitiveData(turn.rawText).maskedText
      : turn.rawText;
    return {
      turnNumber: turn.turnNumber,
      speaker: "client",
      rawText: effectiveText,
      maskedText: effectiveText,
      timestamp: nowIso,
    };
  });

  const apiKey =
    deps.apiKey !== undefined ? deps.apiKey : getGeminiApiKey();

  if (!apiKey) {
    return runDeterministicFallback({
      turns: payload.turns,
      previousItems: payload.previousItems,
      maskPii: payload.maskPii,
      fallbackNotice: MISSING_API_KEY_NOTICE,
    });
  }

  // Gate 1: Smell linting + Injection detection across all turns
  const smellsByTurn: TurnSmells[] = [];
  const allLintSmells: LintSmell[] = [];
  let injectionDetected = false;

  for (const turn of turns) {
    const turnSmells = lintRequirementsSmells(turn.rawText).map((smell) => ({
      ...smell,
      id: turns.length > 1 ? `turn-${turn.turnNumber}-${smell.id}` : smell.id,
    }));
    smellsByTurn.push({ turnNumber: turn.turnNumber, smells: turnSmells });
    allLintSmells.push(...turnSmells);

    if (detectInjectionSignals(turn.rawText).flagged) {
      injectionDetected = true;
    }
  }

  const executePassA = deps.runPassA ?? runPassAExtract;
  const executePassB = deps.runPassB ?? runPassBAudit;

  try {
    // Step 3: Pass A extraction
    const passA = await executePassA(turns, allLintSmells, injectionDetected, {
      apiKey,
      ...deps.passAOptions,
    });

    // Step 4: Merge Gate 1 smells missed by Pass A
    const mergedItems = mergeMissedGate1Smells(passA.items, smellsByTurn);

    // Step 5: Gate 3 VERITYGATE deterministic citation & injection verification
    const gate3 = verifyExtractionAgainstSource(
      mergedItems,
      turns,
      injectionDetected,
    );

    // Step 6: Pass B semantic entailment & cross-item contradiction audit on surviving confirmed items ONLY
    const passBOutput = await executePassB(gate3.verifiedItems, {
      apiKey,
      ...deps.passBOptions,
    });
    const passBApplied = applyPassBVerdicts(
      gate3.verifiedItems,
      passBOutput,
      passA.checklist,
      { failClosedOnMissingVerdict: true },
    );

    // Step 7: Deduplicate superseded singleton confirmations + run shared same-turn contradiction guard
    const dedupedItems = deduplicateConfirmedSingletons(passBApplied.items);
    const guarded = applySameTurnContradictionGuard(
      turns,
      dedupedItems,
      passA.questions.slice(0, 5),
    );
    const finalItems = guarded.items;
    const draftBrief = sanitizeDraftBrief(passA.draftBrief, finalItems);
    const checklist = reconcileChecklist(passBApplied.checklist, finalItems);
    const decisionDebt = calculateDecisionDebt(finalItems);
    const latestTurnNumber =
      turns[turns.length - 1]?.turnNumber ?? turns.length;
    const stateTransitions = computeStateTransitions(
      payload.previousItems ?? [],
      finalItems,
      latestTurnNumber,
    );

    const uniqueDowngraded = new Set([
      ...gate3.downgradedItemIds,
      ...passBApplied.downgradedItemIds,
    ]);

    const response: BriefAnalysisResponse = {
      turns,
      lintSmells: allLintSmells,
      items: finalItems,
      draftBrief,
      checklist,
      questions: guarded.questions.slice(0, 5),
      decisionDebt,
      auditMetrics: {
        totalConfirmed: finalItems.filter((item) => item.status === "confirmed")
          .length,
        verifiedQuotes: finalItems.filter((item) => item.verifiedExactMatch)
          .length,
        downgradedCount: uniqueDowngraded.size,
        injectionAttemptDetected: gate3.injectionAttemptDetected,
      },
      stateTransitions,
      mode: "live_ai",
      fallbackNotice: null,
    };

    return BriefAnalysisResponseSchema.parse(response);
  } catch {
    // Step 8: Clean non-fatal fallback without logging raw client messages
    return runDeterministicFallback({
      turns: payload.turns,
      previousItems: payload.previousItems,
      maskPii: payload.maskPii,
      fallbackNotice: LIVE_AI_FALLBACK_NOTICE,
    });
  }
}

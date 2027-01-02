import { z } from "zod";
import {
  BriefAnalysisResponseSchema,
  ClientQuestionSchema,
  EvidenceItemSchema,
  MAX_TOTAL_MESSAGE_CHARS,
  MIN_TOTAL_MESSAGE_CHARS,
  type BriefAnalysisResponse,
  type ChecklistItem,
  type ClientQuestion,
  type DebtTier,
  type DraftBrief,
  type EvidenceItem,
  type EvidenceTurn,
  type ItemCategory,
  type LintSmell,
} from "@/types/brief";
import {
  getExtractModel,
  getGeminiApiKey,
  getVerifyModel,
} from "@/lib/ai/geminiClient";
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
  hasConcreteCalendarDate,
  isSubjectlessExclusionFragment,
  isSupersededTimelineConstraint,
  normalizeExclusionKey,
  sanitizeDraftBrief,
  stripBriefLabelPrefix,
  verifyExtractionAgainstSource,
} from "@/lib/citationVerifier";
import {
  applyCrossTurnExclusionConflictGuard,
  applySameTurnContradictionGuard,
} from "@/lib/contradictionGuard";
import {
  buildQuestions,
  detectConversationCurrency,
  runDeterministicFallback,
} from "@/lib/deterministicFallback";
import { enforceBriefInvariants } from "@/lib/enforceInvariants";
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

export const QuestionHistoryEntrySchema = z.object({
  turnNumber: z.number().int().positive(),
  questions: z.array(ClientQuestionSchema).max(5),
});

export const AnalyzeRequestSchema = z.object({
  turns: z.array(AnalyzeTurnPayloadSchema).min(1),
  maskPii: z.boolean().default(false),
  previousItems: z.array(EvidenceItemSchema).optional(),
  previousQuestions: z.array(ClientQuestionSchema).max(5).optional(),
  questionHistory: z.array(QuestionHistoryEntrySchema).optional(),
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

  // Detect Latin keyboard-smash strings via low vowel ratio, keyboard-row runs, or extreme consonant runs
  const latinLetters = trimmed.match(/[a-zA-Z]/g) ?? [];
  if (latinLetters.length >= 10 && latinLetters.length === letters.length) {
    const vowelCount = latinLetters.filter((ch) => /[aeiouyAEIOUY]/.test(ch)).length;
    if (vowelCount / latinLetters.length < 0.12) {
      return true;
    }

    const KEYBOARD_ROWS = [
      "qwertyuiop",
      "asdfghjkl",
      "zxcvbnm",
      "poiuytrewq",
      "lkjhgfdsa",
      "mnbvcxz",
    ];
    const hasKeyboardRowRun = (word: string): boolean => {
      const lower = word.toLowerCase();
      if (lower.length < 5) return false;
      for (const row of KEYBOARD_ROWS) {
        for (let i = 0; i <= row.length - 5; i += 1) {
          if (lower.includes(row.slice(i, i + 5))) {
            return true;
          }
        }
      }
      return false;
    };

    const smashWordCount = words.filter(
      (word) =>
        hasKeyboardRowRun(word) ||
        (/^[a-zA-Z]{6,}$/.test(word) && /[bcdfghjklmnpqrstvwxz]{6,}/i.test(word)),
    ).length;
    if (smashWordCount >= 2 && smashWordCount / words.length >= 0.5) {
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

const BUDGET_SMELL_PATTERN =
  /^(?:cheap|tight\s+budget|reasonable|affordable|around\s+\d)/i;

const VISUAL_STYLE_SMELL_WORDS = new Set([
  "modern",
  "simple",
  "clean",
  "sleek",
  "minimal",
  "minimalist",
  "luxury",
  "minimalist luxury",
  "elegant",
  "high-end",
  "eye-catching",
  "world-class",
  "nice",
  "professional",
  "premium",
  "intuitive",
  "user-friendly",
]);

const DESIGN_DIRECTION_ITEM_PATTERN =
  /\b(?:visual|design|style|theme|palette|brand|reference|inspiration|aesthetic|look|figma|typography|layout|minimal|editorial|dark\s+mode|light\s+mode|style\s+guide)\b/i;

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
      if (/baa?ki\s+sab|handle\s+everything\s+else/i.test(lowered)) {
        return {
          category: "responsibility",
          debtTier: 1,
          title: `Unbounded responsibility ("${smell.phrase}")`,
        };
      }
      return {
        category: "scope",
        debtTier: 1,
        title: `Open-ended scope list ("${smell.phrase}")`,
      };
    case "subjective_adjective":
      if (BUDGET_SMELL_PATTERN.test(lowered)) {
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

const LATER_TURN_CLEAN_SCOPE_PATTERN =
  /\bscope\s*:|\b(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:[-–—]|to)\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:core\s+|main\s+|marketing\s+)?(?:pages?|screens?|modules?)|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*[- ]?\s*(?:core\s+|main\s+|marketing\s+)?(?:pages?|screens?|modules?)|single\s+landing\s+page|full\s+(?:multi-module\s+)?platform|mvp\s+only)\b/i;

const OPEN_LIST_PHRASE_PATTERN =
  /\b(?:etc\.?|and\s+so\s+on|and\s+more|such\s+as|like\s+that|things\s+like)\b/i;

const CONCRETE_TIMEFRAME_IN_QUOTE_PATTERN =
  /\b(?:within\s+\d+(?:\s*[-–—]\s*\d+|\s+to\s+\d+)?\s+(?:days?|weeks?|months?)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,?\s*\d{4})?|\d{4}-\d{2}-\d{2})\b/i;

function extractEnclosingClause(
  turnText: string,
  startOffset: number,
  endOffset: number,
): string {
  const before = turnText.slice(0, Math.max(0, startOffset));
  const after = turnText.slice(Math.max(0, endOffset));
  const clauseStart = Math.max(
    before.lastIndexOf(","),
    before.lastIndexOf(";"),
    before.lastIndexOf("."),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("\n"),
  );
  const nextDelims = [
    after.indexOf(","),
    after.indexOf(";"),
    after.indexOf("."),
    after.indexOf("!"),
    after.indexOf("?"),
    after.indexOf("\n"),
  ].filter((idx) => idx !== -1);
  const clauseEnd =
    nextDelims.length > 0 ? endOffset + Math.min(...nextDelims) : turnText.length;
  return turnText.slice(clauseStart + 1, clauseEnd);
}

const HEDGED_ITEM_STOPWORDS = new Set([
  "maybe",
  "might",
  "could",
  "ideally",
  "possibly",
  "possible",
  "feasible",
  "later",
  "phase",
  "need",
  "needed",
  "want",
  "also",
  "with",
  "into",
  "from",
  "that",
  "this",
  "some",
  "just",
  "only",
  "client",
  "ambiguous",
  "escape",
  "clause",
  "weak",
  "imperative",
  "flagged",
  "linter",
  "gate",
]);

function collectExcludedDomainTokens(items: readonly EvidenceItem[]): Set<string> {
  const tokens = new Set<string>();
  for (const item of items) {
    if (item.status !== "excluded") continue;
    const key = normalizeExclusionKey(
      `${item.sourceQuote ?? ""} ${item.summary}`,
    );
    for (const word of key.split(/\s+/)) {
      if (word.length >= 3 && !HEDGED_ITEM_STOPWORDS.has(word)) {
        tokens.add(word);
      }
    }
  }
  return tokens;
}

function isClauseCoveredByExclusions(
  clauseText: string,
  excludedTokens: ReadonlySet<string>,
): boolean {
  if (excludedTokens.size === 0) return false;
  const words = (clauseText.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter(
    (w) => !HEDGED_ITEM_STOPWORDS.has(w),
  );
  return words.some((word) => excludedTokens.has(word));
}

function isGate1SmellSuperseded(
  smell: LintSmell,
  turnNumber: number,
  items: readonly EvidenceItem[],
  turns: readonly EvidenceTurn[] = [],
): boolean {
  const loweredPhrase = smell.phrase.toLowerCase();

  // 1. Vague timeframes ("ASAP", "quickly", "soon") & "fast" cleared by a confirmed timeline
  //    on a newer turn, OR when a concrete calendar deadline is already confirmed (with zero timeline conflicts)
  if (smell.category === "vague_timeframe" || loweredPhrase === "fast") {
    const hasTimelineConflict = items.some(
      (item) => item.category === "timeline" && item.status === "conflict",
    );
    if (
      !hasTimelineConflict &&
      smell.category === "vague_timeframe" &&
      items.some(
        (item) =>
          item.category === "timeline" &&
          item.status === "confirmed" &&
          hasConcreteCalendarDate(`${item.sourceQuote ?? ""} ${item.summary}`),
      )
    ) {
      return true;
    }
    return items.some(
      (item) =>
        item.status === "confirmed" &&
        item.turnNumber > turnNumber &&
        (item.category === "timeline" ||
          (item.sourceQuote !== null &&
            CONCRETE_TIMEFRAME_IN_QUOTE_PATTERN.test(item.sourceQuote))),
    );
  }

  // 2. Subjective/approximate budget terms ("cheap", "tight budget", "around 15k") cleared by newer confirmed budget,
  //    or non-approximate subjective terms ("cheap", "affordable") superseded by a same-turn confirmed fixed budget.
  if (
    smell.category === "subjective_adjective" &&
    BUDGET_SMELL_PATTERN.test(loweredPhrase)
  ) {
    const hasBudgetConflict = items.some(
      (item) => item.category === "budget" && item.status === "conflict",
    );
    const isApproxModifier = /^(?:around\s+\d|approx|roughly)/i.test(
      loweredPhrase,
    );
    return items.some(
      (item) =>
        item.category === "budget" &&
        item.status === "confirmed" &&
        !hasBudgetConflict &&
        (item.turnNumber > turnNumber ||
          (!isApproxModifier && item.turnNumber === turnNumber)),
    );
  }

  // 3. Open-ended scope lists ("etc.", "and so on") — except Hinglish catch-all delegations — cleared by:
  //    (a) a newer confirmed scope OR scope-defining deliverable, OR
  //    (b) a newer client turn explicitly supplying a clean scope boundary (e.g., "Scope: 3–5 core marketing pages")
  if (
    smell.category === "open_list" &&
    !/baa?ki\s+sab|handle\s+everything\s+else/i.test(loweredPhrase)
  ) {
    const clearedByItem = items.some(
      (item) =>
        item.status === "confirmed" &&
        item.turnNumber > turnNumber &&
        (item.category === "scope" || item.category === "deliverable"),
    );
    if (clearedByItem) {
      return true;
    }

    const clearedByLaterTurnText = turns.some(
      (turn) =>
        turn.turnNumber > turnNumber &&
        LATER_TURN_CLEAN_SCOPE_PATTERN.test(turn.rawText) &&
        !OPEN_LIST_PHRASE_PATTERN.test(turn.rawText),
    );
    if (clearedByLaterTurnText) {
      return true;
    }
  }

  // 3b. Hedged escape clauses & weak imperatives ("maybe ...", "could ...", "if possible")
  //     cleared once the hedged clause's subject (e.g., "Instagram Reels feed") is explicitly excluded.
  if (
    smell.category === "escape_clause" ||
    smell.category === "weak_imperative"
  ) {
    const excludedTokens = collectExcludedDomainTokens(items);
    const turnText =
      turns.find((t) => t.turnNumber === turnNumber)?.rawText ?? "";
    if (
      turnText &&
      isClauseCoveredByExclusions(
        extractEnclosingClause(turnText, smell.startOffset, smell.endOffset),
        excludedTokens,
      )
    ) {
      return true;
    }
  }

  // 4. Subjective visual/style adjectives ("modern", "simple", "clean", "sleek", "minimal", etc.)
  //    cleared when a newer turn confirms visual/design direction, OR when the word sits inside
  //    a same-turn confirmed design-direction choice (e.g. "Clean editorial light theme with minimal animations").
  if (
    smell.category === "subjective_adjective" &&
    VISUAL_STYLE_SMELL_WORDS.has(loweredPhrase)
  ) {
    return items.some((item) => {
      if (item.status !== "confirmed" || item.category !== "constraint") {
        return false;
      }
      const isDesignConstraint = DESIGN_DIRECTION_ITEM_PATTERN.test(
        `${item.title} ${item.summary} ${item.sourceQuote ?? ""}`,
      );
      if (!isDesignConstraint) {
        return false;
      }
      if (item.turnNumber > turnNumber) {
        return true;
      }
      if (
        item.turnNumber === turnNumber &&
        item.sourceQuote &&
        item.sourceQuote.toLowerCase().includes(loweredPhrase)
      ) {
        return true;
      }
      return false;
    });
  }

  return false;
}

/**
 * Pipeline Step 4: Merges any Gate 1 smells that Pass A omitted so obvious
 * ambiguous terms (modern, simple, ASAP, etc.) never silently slip through,
 * while never re-injecting smells already resolved by a newer confirmed turn.
 */
export function mergeMissedGate1Smells(
  items: readonly EvidenceItem[],
  smellsByTurn: readonly TurnSmells[],
  turns: readonly EvidenceTurn[] = [],
): EvidenceItem[] {
  const merged: EvidenceItem[] = items.map((item) => ({ ...item }));
  let addedSeq = 1;

  for (const { turnNumber, smells } of smellsByTurn) {
    for (const smell of smells) {
      const loweredPhrase = smell.phrase.toLowerCase();

      if (isGate1SmellSuperseded(smell, turnNumber, merged, turns)) {
        continue;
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
 * (e.g., Turn 1 "five-page website" superseded by Turn 2 "eight pages", or Turn 1
 * timeline constraint "Launch before Feb 20, 2027" superseded by Turn 3 "Feb 28, 2027"),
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

  const latestTimelineTurn = maxTurnByCategory.get("timeline") ?? -1;
  const latestConfirmedTimeline =
    latestTimelineTurn > 0
      ? items.find(
          (item) =>
            item.category === "timeline" &&
            item.status === "confirmed" &&
            item.turnNumber === latestTimelineTurn,
        )
      : undefined;
  const latestTimelineValue = latestConfirmedTimeline
    ? `${latestConfirmedTimeline.sourceQuote ?? ""} ${latestConfirmedTimeline.summary}`.trim()
    : "";

  return items.filter((item) => {
    if (
      item.status === "confirmed" &&
      SINGLETON_CONFIRMED_CATEGORIES.has(item.category)
    ) {
      const maxTurn = maxTurnByCategory.get(item.category) ?? item.turnNumber;
      return item.turnNumber >= maxTurn;
    }
    // Also purge older confirmed "constraint" items that carry a superseded calendar launch deadline
    if (
      item.status === "confirmed" &&
      item.category === "constraint" &&
      latestTimelineTurn > 0 &&
      item.turnNumber < latestTimelineTurn &&
      latestTimelineValue.length > 0 &&
      isSupersededTimelineConstraint(
        `${item.sourceQuote ?? ""} ${item.summary}`,
        latestTimelineValue,
      )
    ) {
      return false;
    }
    return true;
  });
}

const HEDGED_UNCLEAR_ITEM_PATTERN =
  /\b(?:maybe|might|could|would\s+be\s+nice|if\s+possible|if\s+feasible|ideally|escape\s+clause|weak\s+imperative|tentative|phase\s*2)\b/i;

const GENERIC_EXCLUSION_TITLE_PATTERN =
  /^(?:out[- ]of[- ]scope(?:\s+exclusion)?|excluded(?:\s+(?:item|feature|scope))?|phase\s*1\s+exclusion|not\s+in\s+(?:phase\s*1|scope|v1))$/i;

/**
 * Cleans & deduplicates Out-of-Scope items and suppresses hedged Tier-2 unclear
 * items (e.g., Turn 1 "maybe Instagram Reels feed") once the client explicitly
 * excluded that exact subject in Out of Scope.
 */
export function reconcileExclusionsAndResolvedHedges(
  items: readonly EvidenceItem[],
  turns: readonly EvidenceTurn[],
): EvidenceItem[] {
  // 1. Drop genuinely subjectless excluded fragments ("strictly NOT in Phase 1" with no
  //    feature subject in quote, title, or summary) & deduplicate identical exclusion keys
  const keptExcludedByKey = new Map<string, EvidenceItem>();
  const dropExcludedIds = new Set<string>();

  for (const item of items) {
    if (item.status !== "excluded") continue;
    const rawQuote = item.sourceQuote ?? "";
    const meaningfulTitle = GENERIC_EXCLUSION_TITLE_PATTERN.test(
      item.title.trim(),
    )
      ? ""
      : item.title;
    const subjectCandidate = !isSubjectlessExclusionFragment(rawQuote)
      ? rawQuote
      : !isSubjectlessExclusionFragment(meaningfulTitle)
        ? meaningfulTitle
        : !isSubjectlessExclusionFragment(item.summary)
          ? item.summary
          : "";

    if (!subjectCandidate) {
      dropExcludedIds.add(item.id);
      continue;
    }

    const key = normalizeExclusionKey(subjectCandidate);
    const existing = keptExcludedByKey.get(key);
    if (!existing) {
      keptExcludedByKey.set(key, item);
    } else {
      // Keep the better-verified / richer-quote item and drop the duplicate
      const existingQuoteHasSubject = !isSubjectlessExclusionFragment(
        existing.sourceQuote ?? "",
      );
      const nextQuoteHasSubject = !isSubjectlessExclusionFragment(rawQuote);
      const existingStartsNo = /^(?:strictly\s+)?no\s+/i.test(
        existing.sourceQuote ?? existing.summary,
      );
      const nextStartsNo = /^(?:strictly\s+)?no\s+/i.test(
        rawQuote || item.summary,
      );
      const preferNext =
        (nextQuoteHasSubject && !existingQuoteHasSubject) ||
        (nextQuoteHasSubject === existingQuoteHasSubject &&
          item.verifiedExactMatch &&
          !existing.verifiedExactMatch) ||
        (nextQuoteHasSubject === existingQuoteHasSubject &&
          item.verifiedExactMatch === existing.verifiedExactMatch &&
          existingStartsNo &&
          !nextStartsNo);
      if (preferNext) {
        dropExcludedIds.add(existing.id);
        keptExcludedByKey.set(key, item);
      } else {
        dropExcludedIds.add(item.id);
      }
    }
  }

  const cleanedItems = items.filter((item) => !dropExcludedIds.has(item.id));
  const excludedTokens = collectExcludedDomainTokens(cleanedItems);
  if (excludedTokens.size === 0) {
    return cleanedItems;
  }

  const turnByNumber = new Map(turns.map((t) => [t.turnNumber, t.rawText]));

  return cleanedItems.filter((item) => {
    if (item.status !== "unclear") return true;
    const combinedMeta = `${item.title} ${item.sourceQuote ?? ""} ${item.summary}`;
    if (!HEDGED_UNCLEAR_ITEM_PATTERN.test(combinedMeta)) {
      return true;
    }
    const turnText = turnByNumber.get(item.turnNumber) ?? "";
    const clause =
      turnText && item.startOffset !== null && item.endOffset !== null
        ? extractEnclosingClause(turnText, item.startOffset, item.endOffset)
        : "";
    const textToCheck = `${clause} ${item.title} ${item.summary}`;
    return !isClauseCoveredByExclusions(textToCheck, excludedTokens);
  });
}

const ONE_PAGE_PHRASE_PATTERN =
  /\b(?:1\s*[- ]?\s*page|one\s*[- ]?\s*page|single\s*[- ]?\s*page|single\s+landing\s+page)\b/i;

/**
 * Eliminates old-hypothesis contamination and overlapping feature duplicates
 * across both Live AI and multi-turn responses:
 * 1. If a later turn confirms a non-1-page scope resolution, demotes any earlier
 *    "1-page" deliverable/scope item to "excluded" (superseded), cleans projectType/
 *    projectGoal, and drops superseded "1-page" confirmed checklist entries.
 * 2. Deduplicates confirmed features whose sourceQuote overlaps a longer confirmed
 *    feature on the same turn (e.g., "member login" inside "member login portal").
 */
export function reconcileSupersededScopeAndFeatures(
  items: readonly EvidenceItem[],
  draftBrief: DraftBrief,
  checklist: readonly ChecklistItem[],
): {
  items: EvidenceItem[];
  draftBrief: DraftBrief;
  checklist: ChecklistItem[];
} {
  // 1. Deduplicate overlapping confirmed feature items (keep longest span first)
  const confirmedFeatureItems = items
    .filter((item) => item.category === "feature" && item.status === "confirmed")
    .sort((a, b) => (b.sourceQuote?.length ?? 0) - (a.sourceQuote?.length ?? 0));

  const droppedFeatureIds = new Set<string>();
  const keptFeatures: EvidenceItem[] = [];

  for (const feature of confirmedFeatureItems) {
    const q = feature.sourceQuote?.trim().toLowerCase() ?? "";
    const overlapsExisting = keptFeatures.some((existing) => {
      if (
        existing.turnNumber === feature.turnNumber &&
        existing.startOffset !== null &&
        existing.endOffset !== null &&
        feature.startOffset !== null &&
        feature.endOffset !== null &&
        feature.startOffset < existing.endOffset &&
        feature.endOffset > existing.startOffset
      ) {
        return true;
      }
      const existingQ = existing.sourceQuote?.trim().toLowerCase() ?? "";
      return q.length > 0 && existingQ.length > q.length && existingQ.includes(q);
    });

    if (overlapsExisting) {
      droppedFeatureIds.add(feature.id);
    } else {
      keptFeatures.push(feature);
    }
  }

  let nextItems = items.filter((item) => !droppedFeatureIds.has(item.id));

  // 2. Check whether a newer turn confirmed a non-1-page scope superseding an earlier 1-page deliverable/scope
  const newerResolvedScope = nextItems
    .filter(
      (item) =>
        item.status === "confirmed" &&
        item.verifiedExactMatch &&
        (item.category === "scope" || item.category === "deliverable") &&
        item.turnNumber >= 2 &&
        item.sourceQuote !== null &&
        !ONE_PAGE_PHRASE_PATTERN.test(item.sourceQuote),
    )
    .sort((a, b) => b.turnNumber - a.turnNumber)[0];

  const earlierOnePageItems = newerResolvedScope
    ? nextItems.filter(
        (item) =>
          item.status === "confirmed" &&
          (item.category === "deliverable" || item.category === "scope") &&
          item.turnNumber < newerResolvedScope.turnNumber &&
          ONE_PAGE_PHRASE_PATTERN.test(
            `${item.sourceQuote ?? ""} ${item.summary}`,
          ),
      )
    : [];

  let nextBrief = { ...draftBrief };
  let nextChecklist = checklist.map((entry) => ({ ...entry }));

  if (newerResolvedScope && earlierOnePageItems.length > 0) {
    const supersededIds = new Set(earlierOnePageItems.map((item) => item.id));
    const cleanResolvedScope = stripBriefLabelPrefix(
      newerResolvedScope.sourceQuote ?? newerResolvedScope.summary,
    );

    nextItems = nextItems.map((item) =>
      supersededIds.has(item.id)
        ? {
            ...item,
            title: "Superseded initial scope (1-page landing page)",
            category: "scope",
            status: "excluded",
            summary: `Superseded in Turn ${newerResolvedScope.turnNumber} by "${cleanResolvedScope}".`,
            debtTier: null,
            earsCriterion: null,
          }
        : item,
    );

    const cleanScopeBase = cleanResolvedScope
      .replace(/\s+with\s+revised\s+[^.,;!\n]+$/i, "")
      .trim();

    if (ONE_PAGE_PHRASE_PATTERN.test(nextBrief.projectType)) {
      nextBrief = {
        ...nextBrief,
        projectType: cleanScopeBase || cleanResolvedScope,
      };
    }

    if (ONE_PAGE_PHRASE_PATTERN.test(nextBrief.projectGoal)) {
      const featureLabels = keptFeatures
        .map((f) => f.sourceQuote?.trim() ?? "")
        .filter(Boolean);
      nextBrief = {
        ...nextBrief,
        projectGoal:
          featureLabels.length > 0
            ? `${nextBrief.projectType} (${featureLabels.join(", ")})`
            : nextBrief.projectType,
      };
    }

    nextChecklist = nextChecklist.filter(
      (entry) =>
        !(
          entry.status === "confirmed" &&
          ONE_PAGE_PHRASE_PATTERN.test(
            `${entry.task} ${entry.sourceQuote ?? ""}`,
          )
        ),
    );
  }

  return {
    items: nextItems,
    draftBrief: nextBrief,
    checklist: nextChecklist,
  };
}

const QUESTION_TIER_ORDER: Readonly<Record<ClientQuestion["tier"], number>> = {
  blocker: 0,
  important: 1,
  design: 2,
};

function inferQuestionTopicKey(question: ClientQuestion): string | null {
  switch (question.id) {
    case "q-scope":
      return "scope";
    case "q-timeline":
      return "timeline";
    case "q-budget":
      return "budget";
    case "q-booking-workflow":
      return "booking";
    case "q-content-owner":
      return "responsibility";
    case "q-dod":
      return "acceptance";
    case "q-design":
      return "design";
    default:
      break;
  }

  const lower = question.question.toLowerCase();
  if (/\b(?:done|complete|criteria|sign-?off|acceptance|handoff)\b/.test(lower)) {
    return "acceptance";
  }
  if (/\b(?:booking|appointment|scheduling)\b/.test(lower)) {
    return "booking";
  }
  if (/\b(?:supply|copy|assets?|photography|content\s+owner|raw\s+source)\b/.test(lower)) {
    return "responsibility";
  }
  if (/\b(?:budget|price|pricing|cost)\b/.test(lower)) {
    return "budget";
  }
  if (/\b(?:visual|design|reference\s+website|brand\s+guideline|aesthetic|style|theme|palette)\b/.test(lower)) {
    return "design";
  }
  if (/\b(?:pages?|screens?|scope|length|output\s+format|module|etc)\b/.test(lower)) {
    return "scope";
  }
  if (/\b(?:launch\s+date|delivery\s+date|deadline|timeline|target\s+date|when)\b/.test(lower)) {
    return "timeline";
  }
  return null;
}

const INTERNAL_LINTER_LABEL_PATTERN =
  /\b(?:unachievable\s+absolute|weak\s+imperative|escape\s+clause|subjective\s+requirement|open-ended\s+scope\s+list|vague\s+timeframe|unquantified\s+speed|incose-r\d+|time-01)\b/i;

function formatClientSafeClarificationSubject(item: EvidenceItem): string {
  if (item.sourceQuote && item.sourceQuote.trim().length > 0) {
    return `"${item.sourceQuote.trim()}"`;
  }
  if (!INTERNAL_LINTER_LABEL_PATTERN.test(item.title)) {
    return `"${item.title}"`;
  }
  const quotedInTitle = item.title.match(/"([^"]+)"/);
  if (quotedInTitle?.[1]) {
    return `"${quotedInTitle[1]}"`;
  }
  return `the open ${item.category} requirement`;
}

/**
 * Guarantees consistency between final unresolved items (after Gate 1 smell
 * merge, Gate 3 citation downgrade, Pass B entailment, and contradiction guard)
 * and the outgoing follow-up questions list:
 * - Never returns 0 questions while unresolved items still exist.
 * - Drops stale questions whose target items are all resolved.
 * - Drops internal linter jargon and launch-date questions once a calendar deadline is confirmed.
 * - Preserves Pass A's questions when valid, enforces currency consistency, fills missing
 *   blocker/design questions deterministically, and strictly enforces the <= 5 question cap.
 */
export function reconcileQuestionsWithUnresolvedItems(
  items: readonly EvidenceItem[],
  existingQuestions: readonly ClientQuestion[],
  turns: readonly EvidenceTurn[] = [],
): ClientQuestion[] {
  const unresolvedItems = items.filter(
    (item) =>
      item.status === "missing" ||
      item.status === "unclear" ||
      item.status === "conflict" ||
      item.status === "unverified",
  );

  if (unresolvedItems.length === 0) {
    return [];
  }

  const currency = detectConversationCurrency(
    turns.map((turn) => turn.rawText).join("\n"),
  );
  const hasTimelineConflict = unresolvedItems.some(
    (item) => item.category === "timeline" && item.status === "conflict",
  );
  const hasConfirmedCalendarDeadline =
    !hasTimelineConflict &&
    items.some(
      (item) =>
        item.category === "timeline" &&
        item.status === "confirmed" &&
        hasConcreteCalendarDate(`${item.sourceQuote ?? ""} ${item.summary}`),
    );
  const hasBudgetConflict = unresolvedItems.some(
    (item) => item.category === "budget" && item.status === "conflict",
  );
  const hasConfirmedFixedBudget =
    !hasBudgetConflict &&
    items.some(
      (item) => item.category === "budget" && item.status === "confirmed",
    );

  const unresolvedIds = new Set(unresolvedItems.map((item) => item.id));
  const deliverableText = items
    .filter((i) => i.category === "deliverable")
    .map((i) => `${i.title} ${i.summary} ${i.sourceQuote ?? ""}`)
    .join(" ")
    .toLowerCase();
  const looksNonWeb =
    /\b(?:video|promo|brand\s+identity|logo|packaging|skincare|print|bottle|label|pitch\s+deck|slide\s+deck|brochure|flyer|podcast|copywriting|photoshoot|voice\s+receptionist|phone\s+calls?|figma|wireframes?)\b/.test(
      deliverableText,
    ) && !/\b(?:website|site|web\s+app|landing\s+page|portal|platform|dashboard|store|mobile\s+app)\b/.test(deliverableText);

  const synthesized = buildQuestions(items, !looksNonWeb, currency);
  const synthesizedBudget = synthesized.find((q) => q.id === "q-budget");

  // Keep Pass A / guard questions that still map to at least one unresolved item,
  // never contain internal linter jargon, and don't re-ask a confirmed calendar launch date
  const kept: ClientQuestion[] = [];
  for (const question of existingQuestions) {
    if (INTERNAL_LINTER_LABEL_PATTERN.test(question.question)) {
      continue;
    }
    const topic = inferQuestionTopicKey(question);
    if (topic === "timeline" && hasConfirmedCalendarDeadline) {
      continue;
    }
    if (topic === "budget" && hasConfirmedFixedBudget) {
      continue;
    }
    const stillRelevant =
      question.resolvesItemIds.length === 0 ||
      question.resolvesItemIds.some((id) => unresolvedIds.has(id));
    if (!stillRelevant) {
      continue;
    }
    // Enforce currency consistency if Pass A emitted USD options inside an INR/GBP/EUR thread
    if (
      topic === "budget" &&
      currency !== "USD" &&
      synthesizedBudget &&
      question.quickOptions.some((opt) => /\$|\bUSD\b/i.test(opt))
    ) {
      kept.push({
        ...question,
        quickOptions: [...synthesizedBudget.quickOptions],
      });
    } else {
      kept.push({ ...question });
    }
  }

  const coveredItemIds = new Set<string>();
  const coveredTopics = new Set<string>();
  for (const q of kept) {
    for (const id of q.resolvesItemIds) {
      coveredItemIds.add(id);
    }
    const topic = inferQuestionTopicKey(q);
    if (topic) coveredTopics.add(topic);
  }

  for (const candidate of synthesized) {
    const candidateTopic = inferQuestionTopicKey(candidate);
    if (candidateTopic === "timeline" && hasConfirmedCalendarDeadline) {
      continue;
    }
    if (candidateTopic === "budget" && hasConfirmedFixedBudget) {
      continue;
    }
    const alreadyCoveredById = candidate.resolvesItemIds.some((id) =>
      coveredItemIds.has(id),
    );
    const alreadyCoveredByTopic =
      candidateTopic !== null && coveredTopics.has(candidateTopic);

    if (!alreadyCoveredById && !alreadyCoveredByTopic) {
      kept.push(candidate);
      for (const id of candidate.resolvesItemIds) {
        coveredItemIds.add(id);
      }
      if (candidateTopic) coveredTopics.add(candidateTopic);
    }
  }

  // Absolute safety net: if unresolved items remain (e.g., an unclear custom feature or Tier 2 constraint)
  // and neither Pass A nor buildQuestions covered them, synthesize a crisp, client-safe clarification question.
  if (kept.length === 0) {
    const candidateUnresolved = unresolvedItems.filter(
      (item) => !(hasConfirmedCalendarDeadline && item.category === "timeline"),
    );
    const topUnresolved = [...candidateUnresolved].sort(
      (a, b) => (a.debtTier ?? 3) - (b.debtTier ?? 3),
    )[0];
    if (topUnresolved) {
      const tier: ClientQuestion["tier"] =
        topUnresolved.debtTier === 1
          ? "blocker"
          : topUnresolved.debtTier === 2
            ? "important"
            : "design";
      const safeSubject = formatClientSafeClarificationSubject(topUnresolved);
      kept.push({
        id: `q-clarify-${topUnresolved.category}`,
        tier,
        question: `Could you clarify what you want included for ${safeSubject} before we finalize the brief?`,
        quickOptions: [
          "Include in Phase 1 with exact details",
          "Defer to Phase 2 (Out of Scope)",
          "Keep standard default approach",
        ],
        resolvesItemIds: [topUnresolved.id],
        whyItMatters:
          topUnresolved.riskReason ??
          "Clarifying open ambiguities prevents scope assumptions before quoting.",
      });
    }
  }

  return kept
    .sort((a, b) => QUESTION_TIER_ORDER[a.tier] - QUESTION_TIER_ORDER[b.tier])
    .slice(0, 5);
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
function getNowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function elapsedMs(startMs: number, endMs: number = getNowMs()): number {
  return Math.max(0, Math.round(endMs - startMs));
}

export async function executeAnalyzePipeline(
  payload: AnalyzeRequestPayload,
  deps: PipelineDependencies = {},
): Promise<BriefAnalysisResponse> {
  const pipelineStartMs = getNowMs();
  const gate1StartMs = pipelineStartMs;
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
      previousQuestions: payload.previousQuestions,
      questionHistory: payload.questionHistory,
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
  const gate1Ms = elapsedMs(gate1StartMs);

  const executePassA = deps.runPassA ?? runPassAExtract;
  const executePassB = deps.runPassB ?? runPassBAudit;

  try {
    // Step 3: Pass A extraction
    const passAStartMs = getNowMs();
    const passA = await executePassA(turns, allLintSmells, injectionDetected, {
      apiKey,
      previousQuestions: payload.previousQuestions,
      questionHistory: payload.questionHistory,
      ...deps.passAOptions,
    });

    // Step 4: Merge Gate 1 smells missed by Pass A
    const mergedItems = mergeMissedGate1Smells(
      passA.items,
      smellsByTurn,
      turns,
    );
    const passAMs = elapsedMs(passAStartMs);

    // Step 5: Gate 3 VERITYGATE deterministic citation & injection verification
    const gate3StartMs = getNowMs();
    const gate3 = verifyExtractionAgainstSource(
      mergedItems,
      turns,
      injectionDetected,
    );
    const gate3Ms = elapsedMs(gate3StartMs);

    // Step 6: Pass B semantic entailment & cross-item contradiction audit on surviving confirmed items ONLY
    const passBStartMs = getNowMs();
    const passBOutput = await executePassB(gate3.verifiedItems, {
      apiKey,
      turns,
      previousQuestions: payload.previousQuestions,
      questionHistory: payload.questionHistory,
      ...deps.passBOptions,
    });
    const passBApplied = applyPassBVerdicts(
      gate3.verifiedItems,
      passBOutput,
      passA.checklist,
      { failClosedOnMissingVerdict: true },
    );
    const passBMs = elapsedMs(passBStartMs);

    // Step 7: Deduplicate superseded singleton confirmations, clean exclusions & resolved hedges,
    //         eliminate superseded 1-page contamination, and run same-turn contradiction guard
    const dedupedItems = deduplicateConfirmedSingletons(passBApplied.items);
    const exclusionsReconciled = reconcileExclusionsAndResolvedHedges(
      dedupedItems,
      turns,
    );
    const scopeReconciled = reconcileSupersededScopeAndFeatures(
      exclusionsReconciled,
      passA.draftBrief,
      passBApplied.checklist,
    );
    const guarded = applySameTurnContradictionGuard(
      turns,
      scopeReconciled.items,
      passA.questions.slice(0, 5),
    );
    const briefWithReconciledBudget =
      guarded.reconciledBudgetValue &&
      (!scopeReconciled.draftBrief.budgetConstraint ||
        scopeReconciled.draftBrief.budgetConstraint === "To be confirmed")
        ? {
            ...scopeReconciled.draftBrief,
            budgetConstraint: guarded.reconciledBudgetValue,
          }
        : scopeReconciled.draftBrief;
    const reversalGuarded = applyCrossTurnExclusionConflictGuard(
      turns,
      guarded.items,
      briefWithReconciledBudget,
      scopeReconciled.checklist,
      guarded.questions,
    );
    const sanitizedBrief = sanitizeDraftBrief(
      reversalGuarded.draftBrief,
      reversalGuarded.items,
    );

    // Ensure core Tier-1 fields locked to "To be confirmed" never silently report READY_TO_BUILD
    // if Pass A omitted explicit status:"missing" items for budget or target deadline.
    const itemsWithCoreMissing = reversalGuarded.items.map((item) => ({
      ...item,
    }));
    const latestTurnNum = turns[turns.length - 1]?.turnNumber ?? 1;
    if (
      sanitizedBrief.budgetConstraint === "To be confirmed" &&
      !itemsWithCoreMissing.some((item) => item.category === "budget")
    ) {
      itemsWithCoreMissing.push({
        id: "missing-budget-inferred",
        title: "Budget constraint",
        category: "budget",
        status: "missing",
        turnNumber: latestTurnNum,
        summary: "No approved budget or budget range was provided.",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "not_applicable",
        isImplicit: false,
        riskReason:
          "Missing budget boundaries make architecture and quoting decisions risky.",
        debtTier: 1,
        earsCriterion: null,
      });
    }
    if (
      sanitizedBrief.targetDeadline === "To be confirmed" &&
      !itemsWithCoreMissing.some((item) => item.category === "timeline")
    ) {
      itemsWithCoreMissing.push({
        id: "missing-timeline-inferred",
        title: "Target launch date",
        category: "timeline",
        status: "missing",
        turnNumber: latestTurnNum,
        summary: "No concrete launch or delivery deadline was provided.",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "not_applicable",
        isImplicit: false,
        riskReason:
          "Missing target delivery date blocks milestone planning and fixed-price estimates.",
        debtTier: 1,
        earsCriterion: null,
      });
    }

    const reconciledChecklist = reconcileChecklist(
      reversalGuarded.checklist,
      itemsWithCoreMissing,
    );
    const reconciledQuestions = reconcileQuestionsWithUnresolvedItems(
      itemsWithCoreMissing,
      reversalGuarded.questions,
      turns,
    );
    const enforced = enforceBriefInvariants({
      items: itemsWithCoreMissing,
      draftBrief: sanitizedBrief,
      checklist: reconciledChecklist,
      questions: reconciledQuestions,
      turns,
    });
    const finalItems = enforced.items;
    const draftBrief = enforced.draftBrief;
    const checklist = enforced.checklist;
    const questions = enforced.questions;
    const decisionDebt = enforced.decisionDebt;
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

    const totalMs = elapsedMs(pipelineStartMs);
    const extractModel = deps.passAOptions?.model ?? getExtractModel();
    const verifyModel = deps.passBOptions?.model ?? getVerifyModel();

    const response: BriefAnalysisResponse = {
      turns,
      lintSmells: allLintSmells,
      items: finalItems,
      draftBrief,
      checklist,
      questions,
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
      pipelineTelemetry: {
        gate1Ms,
        passAMs,
        gate3Ms,
        passBMs,
        totalMs,
        extractModel,
        verifyModel,
      },
    };

    return BriefAnalysisResponseSchema.parse(response);
  } catch {
    // Step 8: Clean non-fatal fallback without logging raw client messages
    return runDeterministicFallback({
      turns: payload.turns,
      previousItems: payload.previousItems,
      previousQuestions: payload.previousQuestions,
      questionHistory: payload.questionHistory,
      maskPii: payload.maskPii,
      fallbackNotice: LIVE_AI_FALLBACK_NOTICE,
    });
  }
}

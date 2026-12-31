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
  sanitizeDraftBrief,
  stripBriefLabelPrefix,
  verifyExtractionAgainstSource,
} from "@/lib/citationVerifier";
import { applySameTurnContradictionGuard } from "@/lib/contradictionGuard";
import { calculateDecisionDebt } from "@/lib/decisionDebt";
import {
  buildQuestions,
  runDeterministicFallback,
} from "@/lib/deterministicFallback";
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
  /\b(?:visual|design|style|theme|palette|brand|reference|inspiration|aesthetic|look|figma|layout|minimal|editorial|dark\s+mode|light\s+mode)\b/i;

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

function isGate1SmellSuperseded(
  smell: LintSmell,
  turnNumber: number,
  items: readonly EvidenceItem[],
  turns: readonly EvidenceTurn[] = [],
): boolean {
  const loweredPhrase = smell.phrase.toLowerCase();

  // 1. Vague timeframes ("ASAP", "quickly", "soon") & "fast" cleared by newer confirmed timeline
  if (smell.category === "vague_timeframe" || loweredPhrase === "fast") {
    return items.some(
      (item) =>
        item.category === "timeline" &&
        item.status === "confirmed" &&
        item.turnNumber > turnNumber,
    );
  }

  // 2. Subjective/approximate budget terms ("cheap", "tight budget", "around 15k") cleared by newer confirmed budget
  if (
    smell.category === "subjective_adjective" &&
    BUDGET_SMELL_PATTERN.test(loweredPhrase)
  ) {
    return items.some(
      (item) =>
        item.category === "budget" &&
        item.status === "confirmed" &&
        item.turnNumber > turnNumber,
    );
  }

  // 3. Open-ended scope lists ("etc.", "and so on") cleared by:
  //    (a) a newer confirmed scope OR scope-defining deliverable, OR
  //    (b) a newer client turn explicitly supplying a clean scope boundary (e.g., "Scope: 3–5 core marketing pages")
  //        with no open-list phrase — preventing infinite loops if Pass A anchored scope back to an earlier turn.
  if (smell.category === "open_list") {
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

/**
 * Guarantees consistency between final unresolved items (after Gate 1 smell
 * merge, Gate 3 citation downgrade, Pass B entailment, and contradiction guard)
 * and the outgoing follow-up questions list:
 * - Never returns 0 questions while unresolved items still exist.
 * - Drops stale questions whose target items are all resolved.
 * - Preserves Pass A's questions when valid, fills any missing blocker/design
 *   questions deterministically, and strictly enforces the <= 5 question cap.
 */
export function reconcileQuestionsWithUnresolvedItems(
  items: readonly EvidenceItem[],
  existingQuestions: readonly ClientQuestion[],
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

  // Keep Pass A / guard questions that still map to at least one unresolved item (or have no explicit item IDs)
  const kept: ClientQuestion[] = [];
  for (const question of existingQuestions) {
    const stillRelevant =
      question.resolvesItemIds.length === 0 ||
      question.resolvesItemIds.some((id) => unresolvedIds.has(id));
    if (stillRelevant) {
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

  const synthesized = buildQuestions(items, !looksNonWeb);
  for (const candidate of synthesized) {
    const candidateTopic = inferQuestionTopicKey(candidate);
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
  // and neither Pass A nor buildQuestions covered them, synthesize a crisp clarification question.
  if (kept.length === 0) {
    const topUnresolved = [...unresolvedItems].sort(
      (a, b) => (a.debtTier ?? 3) - (b.debtTier ?? 3),
    )[0]!;
    const tier: ClientQuestion["tier"] =
      topUnresolved.debtTier === 1
        ? "blocker"
        : topUnresolved.debtTier === 2
          ? "important"
          : "design";
    kept.push({
      id: `q-clarify-${topUnresolved.category}`,
      tier,
      question: `Could you clarify "${topUnresolved.title}" before we finalize the brief?`,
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

    // Step 7: Deduplicate superseded singleton confirmations, eliminate superseded 1-page contamination, and run same-turn contradiction guard
    const dedupedItems = deduplicateConfirmedSingletons(passBApplied.items);
    const scopeReconciled = reconcileSupersededScopeAndFeatures(
      dedupedItems,
      passA.draftBrief,
      passBApplied.checklist,
    );
    const guarded = applySameTurnContradictionGuard(
      turns,
      scopeReconciled.items,
      passA.questions.slice(0, 5),
    );
    const finalItems = guarded.items;
    const draftBrief = sanitizeDraftBrief(scopeReconciled.draftBrief, finalItems);
    const checklist = reconcileChecklist(scopeReconciled.checklist, finalItems);
    const questions = reconcileQuestionsWithUnresolvedItems(
      finalItems,
      guarded.questions,
    );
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

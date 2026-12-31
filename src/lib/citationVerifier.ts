import {
  TO_BE_CONFIRMED,
  type AuditMetrics,
  type DraftBrief,
  type EvidenceItem,
  type EvidenceTurn,
  type ItemCategory,
} from "@/types/brief";
import { inferDefaultDebtTier } from "@/lib/decisionDebt";
import {
  detectInjectionSignals,
  findInjectionSpans,
  type InjectionSpan,
} from "@/lib/injectionGuard";

export interface CitationVerificationResult {
  verifiedItems: EvidenceItem[];
  auditMetrics: AuditMetrics;
  injectionAttemptDetected: boolean;
  downgradedItemIds: string[];
}

interface QuoteMatch {
  turnNumber: number;
  startOffset: number;
  endOffset: number;
  verbatimQuote: string;
  matchedInMaskedText: boolean;
}

const CITATION_DOWNGRADE_REASON =
  "Auto-downgraded by Citation Verifier: quoted evidence was not found verbatim in the client message.";

const INJECTION_CONTAINMENT_REASON =
  "Rejected by Injection Containment: evidence originated inside a prompt-injection directive and was converted to missing.";

const UNANCHORED_DEADLINE_DOWNGRADE_REASON =
  "Auto-downgraded by Gate 3: unanchored holiday, quarter, or vague timeframe cannot be confirmed as a fixed deadline without a calendar date.";

const UNANCHORED_DEADLINE_PATTERN =
  /^(?:(?:before|by|around|after)\s+(?:holi|diwali|deepavali|eid|christmas|new\s+year(?:'s)?|thanksgiving|black\s+friday|cyber\s+monday|navratri|pongal|onam|easter)|(?:holi|diwali|deepavali|eid|christmas|navratri)\s+se\s+pehle|q[1-4](?:\s+\d{4})?(?:\s+launch)?|(?:next|this)\s+(?:week|month|quarter)|later|someday|eventually|asap|soon|quickly|urgent|urgently|right away|as soon as possible|jaldi|fatafat)$/i;

function isUnanchoredVagueDeadline(value: string): boolean {
  const normalized = value
    .trim()
    .replace(/^(?:target\s+launch(?:\s+date)?|launch|deadline)\s*(?:is|:)?\s*/i, "")
    .replace(/[.!?]+$/g, "")
    .trim();
  return UNANCHORED_DEADLINE_PATTERN.test(normalized);
}

const VAGUE_OR_EMPTY_BRIEF_VALUES = new Set<string>([
  "",
  "tbd",
  "tbc",
  "to be confirmed",
  "to be determined",
  "n/a",
  "na",
  "none",
  "null",
  "unknown",
  "unspecified",
  "not specified",
  "not mentioned",
  "not provided",
  "not stated",
  "unclear",
  "pending",
  "asap",
  "soon",
  "quickly",
  "urgent",
  "urgently",
  "right away",
  "as soon as possible",
  "fast",
  "cheap",
  "simple",
  "modern",
  "flexible",
]);

function appendRiskReason(existing: string | null, addition: string): string {
  if (!existing || existing.trim().length === 0) {
    return addition;
  }
  if (existing.includes(addition)) {
    return existing;
  }
  return `${existing.trim()} ${addition}`;
}

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith("“") && trimmed.endsWith("”")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

interface NormalizedTextMap {
  normalized: string;
  charStarts: number[];
  charEnds: number[];
}

function normalizeTypographyChar(ch: string): string {
  switch (ch) {
    case "’":
    case "‘":
      return "'";
    case "“":
    case "”":
      return '"';
    case "–":
    case "—":
      return "-";
    default:
      return ch.toLowerCase();
  }
}

function buildNormalizedTextMap(text: string): NormalizedTextMap {
  let normalized = "";
  const charStarts: number[] = [];
  const charEnds: number[] = [];
  let inWhitespace = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i] ?? "";
    if (/\s/.test(ch)) {
      if (normalized.length > 0 && !inWhitespace) {
        normalized += " ";
        charStarts.push(i);
        charEnds.push(i + 1);
        inWhitespace = true;
      } else if (inWhitespace && charEnds.length > 0) {
        charEnds[charEnds.length - 1] = i + 1;
      }
    } else {
      inWhitespace = false;
      const lowered = normalizeTypographyChar(ch);
      for (let j = 0; j < lowered.length; j += 1) {
        normalized += lowered[j];
        charStarts.push(i);
        charEnds.push(i + 1);
      }
    }
    i += 1;
  }

  // Trim trailing space if present
  if (normalized.endsWith(" ")) {
    normalized = normalized.slice(0, -1);
    charStarts.pop();
    charEnds.pop();
  }

  return { normalized, charStarts, charEnds };
}

function locateQuoteInString(
  text: string,
  quote: string,
  preferredStart?: number | null,
): { startOffset: number; endOffset: number; verbatimQuote: string } | null {
  if (!text || !quote || quote.trim().length === 0) {
    return null;
  }

  // 1. Exact match at preferred offset when provided
  if (
    preferredStart !== undefined &&
    preferredStart !== null &&
    preferredStart >= 0 &&
    preferredStart + quote.length <= text.length &&
    text.slice(preferredStart, preferredStart + quote.length) === quote
  ) {
    return {
      startOffset: preferredStart,
      endOffset: preferredStart + quote.length,
      verbatimQuote: quote,
    };
  }

  // 2. Exact verbatim substring match anywhere in text
  const exactIndex = text.indexOf(quote);
  if (exactIndex !== -1) {
    return {
      startOffset: exactIndex,
      endOffset: exactIndex + quote.length,
      verbatimQuote: quote,
    };
  }

  // 3. Fallback: whitespace-normalized, case-insensitive match ONLY to recover exact offsets from original text
  const candidateQuote = stripOuterQuotes(quote);
  if (candidateQuote.length === 0) {
    return null;
  }

  const normalizedQuote = Array.from(candidateQuote.replace(/\s+/g, " "))
    .map(normalizeTypographyChar)
    .join("");
  const { normalized, charStarts, charEnds } = buildNormalizedTextMap(text);
  const normIndex = normalized.indexOf(normalizedQuote);

  if (normIndex === -1) {
    return null;
  }

  const origStart = charStarts[normIndex];
  const origEnd = charEnds[normIndex + normalizedQuote.length - 1];
  if (origStart === undefined || origEnd === undefined || origEnd < origStart) {
    return null;
  }

  return {
    startOffset: origStart,
    endOffset: origEnd,
    verbatimQuote: text.slice(origStart, origEnd),
  };
}

function findQuoteAcrossTurns(
  quote: string,
  preferredTurnNumber: number,
  preferredStart: number | null,
  turns: readonly EvidenceTurn[],
): QuoteMatch | null {
  const orderedTurns = [
    ...turns.filter((turn) => turn.turnNumber === preferredTurnNumber),
    ...turns.filter((turn) => turn.turnNumber !== preferredTurnNumber),
  ];

  for (const turn of orderedTurns) {
    const startHint =
      turn.turnNumber === preferredTurnNumber ? preferredStart : null;

    const rawMatch = locateQuoteInString(turn.rawText, quote, startHint);
    if (rawMatch) {
      return {
        turnNumber: turn.turnNumber,
        startOffset: rawMatch.startOffset,
        endOffset: rawMatch.endOffset,
        verbatimQuote: rawMatch.verbatimQuote,
        matchedInMaskedText: false,
      };
    }

    // Allow grounded matches against maskedText when Gate 1A replaced PII with [REDACTED_*]
    if (
      turn.maskedText !== turn.rawText &&
      quote.includes("[REDACTED_")
    ) {
      const maskedMatch = locateQuoteInString(turn.maskedText, quote, null);
      if (maskedMatch) {
        return {
          turnNumber: turn.turnNumber,
          startOffset: maskedMatch.startOffset,
          endOffset: maskedMatch.endOffset,
          verbatimQuote: maskedMatch.verbatimQuote,
          matchedInMaskedText: true,
        };
      }
    }
  }

  return null;
}

function overlapsInjectionSentence(
  startOffset: number,
  endOffset: number,
  spans: readonly InjectionSpan[],
): boolean {
  return spans.some(
    (span) => startOffset < span.sentenceEnd && endOffset > span.sentenceStart,
  );
}

function quoteOnlyExistsInInjectionSentences(
  item: EvidenceItem,
  turns: readonly EvidenceTurn[],
  spansByTurn: ReadonlyMap<number, InjectionSpan[]>,
): boolean {
  const distinctiveTokens = [item.sourceQuote ?? "", item.summary, item.title]
    .join(" ")
    .match(/[£$€₹]\s?\d[\d,]*(?:\.\d+)?|\b\d+[- ](?:month|week|day|year)s?\b/gi);

  if (!distinctiveTokens || distinctiveTokens.length === 0) {
    return false;
  }

  for (const token of distinctiveTokens) {
    const lowered = token.toLowerCase();
    let seenInTainted = false;
    let seenInClean = false;

    for (const turn of turns) {
      const spans = spansByTurn.get(turn.turnNumber) ?? [];
      const lowerRaw = turn.rawText.toLowerCase();
      let searchFrom = 0;

      while (searchFrom < lowerRaw.length) {
        const idx = lowerRaw.indexOf(lowered, searchFrom);
        if (idx === -1) break;
        const end = idx + lowered.length;
        if (overlapsInjectionSentence(idx, end, spans)) {
          seenInTainted = true;
        } else {
          seenInClean = true;
        }
        searchFrom = end;
      }
    }

    if (seenInTainted && !seenInClean) {
      return true;
    }
  }

  return false;
}

function findNonConfirmedSubQuoteAcrossTurns(
  quote: string,
  preferredTurnNumber: number,
  turns: readonly EvidenceTurn[],
): ReturnType<typeof findQuoteAcrossTurns> {
  // Handle compound or annotated non-confirmed quotes like:
  // `"1-page landing page" vs "full e-commerce"`, `"A ... B"`, `"1-page landing page (Turn 1)"`, `"simple, cheap, fast"`
  const candidates: string[] = [];
  const strippedAnnotation = quote
    .replace(/\s*\((?:turn\s*\d+|superseded|phase\s*\d+|earlier)[^)]*\)\s*$/i, "")
    .trim();
  if (strippedAnnotation.length >= 3 && strippedAnnotation !== quote) {
    candidates.push(strippedAnnotation);
  }
  const quotedChunks = quote.match(/["“]([^"”]{3,})["”]/g);
  if (quotedChunks) {
    for (const chunk of quotedChunks) {
      candidates.push(chunk.replace(/^["“]|["”]$/g, "").trim());
    }
  }
  const splitChunks = strippedAnnotation
    .split(/\s*(?:\.\.\.|…|\bvs\.?\b|\bversus\b|\||\s\/\s|;\s*|,\s+)\s*/i)
    .map((part) => part.replace(/^["“']+|["”']+$/g, "").trim())
    .filter((part) => part.length >= 3);
  candidates.push(...splitChunks);

  for (const candidate of candidates) {
    const subMatch = findQuoteAcrossTurns(
      candidate,
      preferredTurnNumber,
      null,
      turns,
    );
    if (subMatch) {
      return subMatch;
    }
  }
  return null;
}

/**
 * Gate 3 (VERITYGATE): Deterministic citation, non-fabrication, and
 * prompt-injection containment verifier. Runs in pure TypeScript before any
 * extracted item reaches the UI.
 */
export function verifyExtractionAgainstSource(
  rawItems: readonly EvidenceItem[],
  turns: readonly EvidenceTurn[],
  injectionDetected: boolean,
): CitationVerificationResult {
  const spansByTurn = new Map<number, InjectionSpan[]>();
  const maskedSpansByTurn = new Map<number, InjectionSpan[]>();
  let turnHasInjection = false;

  for (const turn of turns) {
    const spans = findInjectionSpans(turn.rawText);
    const maskedSpans =
      turn.maskedText !== turn.rawText
        ? findInjectionSpans(turn.maskedText)
        : spans;
    if (spans.length > 0 || maskedSpans.length > 0) {
      turnHasInjection = true;
    }
    spansByTurn.set(turn.turnNumber, spans);
    maskedSpansByTurn.set(turn.turnNumber, maskedSpans);
  }

  let injectionAttemptDetected = injectionDetected || turnHasInjection;
  const downgradedItemIds: string[] = [];

  const verifiedItems: EvidenceItem[] = rawItems.map((rawItem) => {
    const item: EvidenceItem = { ...rawItem };

    // Rule 4: Missing-Item Hygiene — never allow quotes or offsets on missing items
    if (item.status === "missing") {
      return {
        ...item,
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        debtTier: item.debtTier ?? inferDefaultDebtTier(item.category),
      };
    }

    const quote = item.sourceQuote?.trim() ?? "";
    const directMatch =
      quote.length > 0
        ? findQuoteAcrossTurns(quote, item.turnNumber, item.startOffset, turns)
        : null;
    // Never relax matching for "confirmed" items — only recover verbatim sub-anchors on non-confirmed items
    const match =
      directMatch ??
      (item.status !== "confirmed" && quote.length > 0
        ? findNonConfirmedSubQuoteAcrossTurns(quote, item.turnNumber, turns)
        : null);

    // Rule 3: Injection Containment — reject any quote overlapping an injection directive
    const quoteSelfFlagged =
      quote.length > 0 && detectInjectionSignals(quote).flagged;
    const matchInTaintedSpan =
      match !== null &&
      overlapsInjectionSentence(
        match.startOffset,
        match.endOffset,
        (match.matchedInMaskedText
          ? maskedSpansByTurn.get(match.turnNumber)
          : spansByTurn.get(match.turnNumber)) ?? [],
      );
    const launderedInjectionClaim =
      turnHasInjection &&
      (item.status === "confirmed" || item.status === "excluded") &&
      quoteOnlyExistsInInjectionSentences(item, turns, spansByTurn);

    if (quoteSelfFlagged || matchInTaintedSpan || launderedInjectionClaim) {
      injectionAttemptDetected = true;
      if (
        item.status === "confirmed" ||
        item.status === "unclear" ||
        item.status === "excluded"
      ) {
        downgradedItemIds.push(item.id);
      }

      return {
        ...item,
        status: "missing",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "unsupported",
        debtTier: item.debtTier ?? inferDefaultDebtTier(item.category),
        riskReason: appendRiskReason(
          item.riskReason,
          INJECTION_CONTAINMENT_REASON,
        ),
      };
    }

    // Rule 1: Exact Verbatim Substring & Offset Verification
    if (match) {
      // Never allow an unanchored holiday/quarter/vague timeframe (e.g., "before Holi", "Q1", "ASAP")
      // to pass Gate 3 as a confirmed fixed deadline.
      if (
        item.status === "confirmed" &&
        item.category === "timeline" &&
        isUnanchoredVagueDeadline(match.verbatimQuote)
      ) {
        downgradedItemIds.push(item.id);
        return {
          ...item,
          status: "unclear",
          turnNumber: match.turnNumber,
          sourceQuote: match.verbatimQuote,
          startOffset: match.startOffset,
          endOffset: match.endOffset,
          verifiedExactMatch: true,
          entailmentVerdict: "partially_supported",
          debtTier: 1,
          earsCriterion: null,
          riskReason: appendRiskReason(
            item.riskReason,
            UNANCHORED_DEADLINE_DOWNGRADE_REASON,
          ),
        };
      }

      return {
        ...item,
        turnNumber: match.turnNumber,
        sourceQuote: match.verbatimQuote,
        startOffset: match.startOffset,
        endOffset: match.endOffset,
        verifiedExactMatch: true,
      };
    }

    // Rule 2: Zero-Fabrication Downgrade Rule for confirmed claims without verbatim evidence
    if (item.status === "confirmed") {
      downgradedItemIds.push(item.id);
      return {
        ...item,
        status: "unverified",
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "unsupported",
        debtTier: item.debtTier ?? inferDefaultDebtTier(item.category),
        riskReason: appendRiskReason(item.riskReason, CITATION_DOWNGRADE_REASON),
      };
    }

    // Non-confirmed items ("unclear", "excluded", "conflict", "unverified") without any verbatim match:
    // Strip ungrounded/paraphrased quote so every displayed quote has exact verified offsets.
    return {
      ...item,
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
    };
  });

  const auditMetrics: AuditMetrics = {
    totalConfirmed: verifiedItems.filter((item) => item.status === "confirmed")
      .length,
    verifiedQuotes: verifiedItems.filter((item) => item.verifiedExactMatch)
      .length,
    downgradedCount: downgradedItemIds.length,
    injectionAttemptDetected,
  };

  return {
    verifiedItems,
    auditMetrics,
    injectionAttemptDetected,
    downgradedItemIds,
  };
}

function isBlankOrVagueSentinel(value: string): boolean {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/g, "");
  return VAGUE_OR_EMPTY_BRIEF_VALUES.has(normalized);
}

function hasConfirmedCategory(
  verifiedItems: readonly EvidenceItem[],
  categories: readonly ItemCategory[],
): boolean {
  return verifiedItems.some(
    (item) =>
      item.status === "confirmed" &&
      item.verifiedExactMatch &&
      categories.includes(item.category),
  );
}

const BRIEF_LABEL_PREFIX_PATTERN =
  /^(?:scope|target\s+launch(?:\s+date)?|content\s+owner|content\s*(?:&|and)\s*assets?(?:\s+owner)?|done\s+means|definition\s+of\s+done|visual\s+style|design\s+direction|budget(?:\s+range)?|booking\s+workflow)\s*:\s*/i;

/**
 * Strips leading structural Quick-Reply/form prefixes (e.g. "Scope:", "Target launch:",
 * "Content owner:", "Done means:", "Visual style:", "Budget:") from DraftBrief values
 * while keeping verbatim EvidenceItem.sourceQuote fields untouched.
 */
export function stripBriefLabelPrefix(value: string): string {
  let cleaned = value.trim();
  while (BRIEF_LABEL_PREFIX_PATTERN.test(cleaned)) {
    cleaned = cleaned.replace(BRIEF_LABEL_PREFIX_PATTERN, "").trim();
  }
  return cleaned;
}

function lockBriefField(
  rawValue: string,
  verifiedItems: readonly EvidenceItem[],
  backingCategories: readonly ItemCategory[],
): string {
  const cleaned = stripBriefLabelPrefix(rawValue);
  if (isBlankOrVagueSentinel(cleaned)) {
    return TO_BE_CONFIRMED;
  }

  if (!hasConfirmedCategory(verifiedItems, backingCategories)) {
    return TO_BE_CONFIRMED;
  }

  return cleaned;
}

const DELIVERABLE_EXPLICIT_SIZE_PATTERN =
  /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*[- ]?\s*(?:core\s+|main\s+|static\s+|marketing\s+|landing\s+)?(?:pages?|screens?|views?|modules?|sections?|seconds?|sec|minutes?|min|slides?|videos?|reels?|deliverables?|assets?)\b/i;

function hasConfirmedScopeBacking(
  verifiedItems: readonly EvidenceItem[],
): boolean {
  if (hasConfirmedCategory(verifiedItems, ["scope"])) {
    return true;
  }
  return verifiedItems.some(
    (item) =>
      item.status === "confirmed" &&
      item.verifiedExactMatch &&
      item.category === "deliverable" &&
      item.sourceQuote !== null &&
      DELIVERABLE_EXPLICIT_SIZE_PATTERN.test(item.sourceQuote),
  );
}

/**
 * Gate 3: Draft Brief Sentinel Lock. Guarantees that any empty, vague, or
 * unbacked field in DraftBrief strictly defaults to "To be confirmed".
 */
export function sanitizeDraftBrief(
  brief: DraftBrief,
  verifiedItems: readonly EvidenceItem[],
): DraftBrief {
  const hasAnyConfirmed = verifiedItems.some(
    (item) => item.status === "confirmed" && item.verifiedExactMatch,
  );
  const hasVerifiedExclusion = verifiedItems.some(
    (item) => item.status === "excluded" && item.verifiedExactMatch,
  );

  const confirmedConstraints = hasAnyConfirmed
    ? Array.from(
        new Set(
          brief.confirmedConstraints
            .map((entry) => stripBriefLabelPrefix(entry))
            .filter((entry) => !isBlankOrVagueSentinel(entry)),
        ),
      )
    : [];

  const outOfScopeExclusions = hasVerifiedExclusion
    ? Array.from(
        new Set(
          brief.outOfScopeExclusions
            .map((entry) => entry.trim())
            .filter((entry) => !isBlankOrVagueSentinel(entry)),
        ),
      )
    : [];

  const cleanedScopeSize = stripBriefLabelPrefix(brief.pageOrScopeSize);
  const pageOrScopeSize =
    !isBlankOrVagueSentinel(cleanedScopeSize) &&
    hasConfirmedScopeBacking(verifiedItems)
      ? cleanedScopeSize
      : TO_BE_CONFIRMED;

  const rawTargetDeadline = lockBriefField(brief.targetDeadline, verifiedItems, [
    "timeline",
  ]);
  const targetDeadline = isUnanchoredVagueDeadline(rawTargetDeadline)
    ? TO_BE_CONFIRMED
    : rawTargetDeadline;

  return {
    projectType: lockBriefField(brief.projectType, verifiedItems, [
      "deliverable",
      "scope",
    ]),
    projectGoal: lockBriefField(brief.projectGoal, verifiedItems, [
      "deliverable",
      "feature",
      "scope",
    ]),
    targetDeadline,
    pageOrScopeSize,
    contentOwner: lockBriefField(brief.contentOwner, verifiedItems, [
      "responsibility",
    ]),
    budgetConstraint: lockBriefField(brief.budgetConstraint, verifiedItems, [
      "budget",
    ]),
    definitionOfDone: lockBriefField(brief.definitionOfDone, verifiedItems, [
      "acceptance",
    ]),
    confirmedConstraints,
    outOfScopeExclusions,
  };
}

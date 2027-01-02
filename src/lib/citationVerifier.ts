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

const UNANCHORED_DEADLINE_DOWNGRADE_REASON =
  "Auto-downgraded by Gate 3: unanchored holiday, quarter, or vague timeframe cannot be confirmed as a fixed deadline without a calendar date.";

const UNACHIEVABLE_ABSOLUTE_DOWNGRADE_REASON =
  "Auto-downgraded by Gate 3: unachievable absolute SLA ('zero downtime', 'zero bugs', 'bug-free', 'completely secure') requires a measurable target instead of an absolute guarantee.";

const APPROXIMATE_BUDGET_DOWNGRADE_REASON =
  "Auto-downgraded by Gate 3: approximate or tentative budget wording ('approx', 'around', 'roughly', 'lagbhag') must be confirmed before quoting.";

const UNACHIEVABLE_SLA_ABSOLUTE_PATTERN =
  /\b(?:zero\s+(?:downtime|bugs?|errors?|defects?|latency)|no\s+downtime|bug-?free|completely\s+secure|100%\s+(?:uptime|bug-?free|secure))\b/i;

const APPROXIMATE_BUDGET_PATTERN =
  /\b(?:approx(?:\.|imately)?|roughly|lagbhag|ballpark|tentative(?:ly)?)\b/i;

const TURN1_AROUND_BUDGET_PATTERN = /\baround\b/i;

function isApproximateBudgetMention(
  turnText: string,
  turnNumber: number,
  startOffset: number,
  endOffset: number,
  verbatimQuote: string,
): boolean {
  const matchesTentative = (segment: string): boolean =>
    APPROXIMATE_BUDGET_PATTERN.test(segment) ||
    (turnNumber === 1 && TURN1_AROUND_BUDGET_PATTERN.test(segment));

  if (matchesTentative(verbatimQuote)) {
    return true;
  }
  const before = turnText.slice(Math.max(0, startOffset - 22), startOffset);
  const after = turnText.slice(endOffset, Math.min(turnText.length, endOffset + 22));
  const clauseBefore = before.slice(
    Math.max(
      before.lastIndexOf("."),
      before.lastIndexOf(","),
      before.lastIndexOf(";"),
      before.lastIndexOf("\n"),
    ) + 1,
  );
  const afterBreaks = [
    after.indexOf("."),
    after.indexOf(","),
    after.indexOf(";"),
    after.indexOf("\n"),
  ].filter((idx) => idx !== -1);
  const clauseAfter =
    afterBreaks.length > 0 ? after.slice(0, Math.min(...afterBreaks)) : after;

  return matchesTentative(clauseBefore) || matchesTentative(clauseAfter);
}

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

  const verifiedItems: EvidenceItem[] = [];

  for (const rawItem of rawItems) {
    const item: EvidenceItem = { ...rawItem };

    // Rule 4: Missing-Item Hygiene — never allow quotes or offsets on missing items
    if (item.status === "missing") {
      verifiedItems.push({
        ...item,
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        debtTier: item.debtTier ?? inferDefaultDebtTier(item.category),
      });
      continue;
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

    // Rule 3: Injection Containment — completely DISCARD any token, claim, or smell
    // originating inside a prompt-injection block (never emit missing/Tier-2 cards or smells from injections)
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
      continue;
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
        verifiedItems.push({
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
        });
        continue;
      }

      // Rule 2C: Unachievable SLA absolutes ("zero downtime", "zero bugs", "bug-free", "completely secure")
      // cannot be confirmed as guaranteed deliverables/constraints without measurable targets.
      if (
        item.status === "confirmed" &&
        UNACHIEVABLE_SLA_ABSOLUTE_PATTERN.test(match.verbatimQuote) &&
        match.verbatimQuote.length <= 60
      ) {
        downgradedItemIds.push(item.id);
        verifiedItems.push({
          ...item,
          status: "unclear",
          turnNumber: match.turnNumber,
          sourceQuote: match.verbatimQuote,
          startOffset: match.startOffset,
          endOffset: match.endOffset,
          verifiedExactMatch: true,
          entailmentVerdict: "partially_supported",
          debtTier: 2,
          earsCriterion: null,
          riskReason: appendRiskReason(
            item.riskReason,
            UNACHIEVABLE_ABSOLUTE_DOWNGRADE_REASON,
          ),
        });
        continue;
      }

      // Rule 2D: Approximate/tentative budgets ("approx 40-50k lagbhag", "around 15k", "roughly $5k")
      // cannot be locked as confirmed fixed budgets without explicit client confirmation.
      if (item.status === "confirmed" && item.category === "budget") {
        const matchedTurnText =
          turns.find((t) => t.turnNumber === match.turnNumber)?.rawText ?? "";
        if (
          isApproximateBudgetMention(
            matchedTurnText,
            match.turnNumber,
            match.startOffset,
            match.endOffset,
            match.verbatimQuote,
          )
        ) {
          downgradedItemIds.push(item.id);
          verifiedItems.push({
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
              APPROXIMATE_BUDGET_DOWNGRADE_REASON,
            ),
          });
          continue;
        }
      }

      verifiedItems.push({
        ...item,
        turnNumber: match.turnNumber,
        sourceQuote: match.verbatimQuote,
        startOffset: match.startOffset,
        endOffset: match.endOffset,
        verifiedExactMatch: true,
      });
      continue;
    }

    // Rule 2: Zero-Fabrication Downgrade Rule for confirmed claims without verbatim evidence
    if (item.status === "confirmed") {
      downgradedItemIds.push(item.id);
      verifiedItems.push({
        ...item,
        status: "unverified",
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        entailmentVerdict: "unsupported",
        debtTier: item.debtTier ?? inferDefaultDebtTier(item.category),
        riskReason: appendRiskReason(item.riskReason, CITATION_DOWNGRADE_REASON),
      });
      continue;
    }

    // Non-confirmed items ("unclear", "excluded", "conflict", "unverified") without any verbatim match:
    // Strip ungrounded/paraphrased quote so every displayed quote has exact verified offsets.
    verifiedItems.push({
      ...item,
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
    });
  }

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

const EXPLICIT_BUDGET_QUOTE_PATTERN =
  /(?:(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\s*)?(?:[£$€₹]|\bRs\.?\s?)\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:k|lakhs?|lacs?|crores?|rupees?|dollars?|euros?|pounds?|usd|eur|gbp|inr)\b/i;

const EXPLICIT_RESPONSIBILITY_QUOTE_PATTERN =
  /\b(?:client|owner|founder|team|agency|we|i|dr\.?\s+\w+)\s+(?:will\s+)?(?:uploads?|provides?|supplies?|shares?|sends?|gives?|writes?|delivers?|handles?\s+(?:all\s+)?(?:copy|content|photos?|photography|footage|assets?|logos?))\b/i;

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

function hasConfirmedBudgetBacking(
  verifiedItems: readonly EvidenceItem[],
): boolean {
  if (hasConfirmedCategory(verifiedItems, ["budget"])) {
    return true;
  }
  const hasBudgetConflict = verifiedItems.some(
    (item) => item.category === "budget" && item.status === "conflict",
  );
  if (hasBudgetConflict) {
    return false;
  }
  return verifiedItems.some(
    (item) =>
      item.status === "confirmed" &&
      item.verifiedExactMatch &&
      (item.category === "constraint" ||
        item.category === "deliverable" ||
        item.category === "scope") &&
      item.sourceQuote !== null &&
      EXPLICIT_BUDGET_QUOTE_PATTERN.test(item.sourceQuote) &&
      !APPROXIMATE_BUDGET_PATTERN.test(item.sourceQuote),
  );
}

function hasConfirmedResponsibilityBacking(
  verifiedItems: readonly EvidenceItem[],
): boolean {
  if (hasConfirmedCategory(verifiedItems, ["responsibility"])) {
    return true;
  }
  return verifiedItems.some(
    (item) =>
      item.status === "confirmed" &&
      item.verifiedExactMatch &&
      (item.category === "constraint" ||
        item.category === "timeline" ||
        item.category === "deliverable" ||
        item.category === "scope") &&
      item.sourceQuote !== null &&
      EXPLICIT_RESPONSIBILITY_QUOTE_PATTERN.test(item.sourceQuote),
  );
}

const EXCLUSION_STOPWORDS = new Set([
  "no",
  "not",
  "strictly",
  "definitely",
  "absolutely",
  "without",
  "in",
  "for",
  "of",
  "to",
  "on",
  "at",
  "the",
  "a",
  "an",
  "and",
  "or",
  "phase",
  "1",
  "2",
  "v1",
  "v2",
  "needed",
  "required",
  "included",
  "planned",
  "scope",
  "out",
  "excluded",
  "exclude",
  "excluding",
  "do",
  "dont",
  "don't",
  "build",
  "add",
  "include",
  "want",
  "need",
  "yet",
  "now",
  "all",
  "only",
  "just",
  "this",
  "that",
  "it",
  "later",
  "deferred",
  "defer",
  "also",
  "too",
]);

/**
 * Computes a normalized canonical key for an exclusion entry by stripping
 * leading negation prefixes (`no`, `strictly no`, `without`, `do not build`),
 * trailing phase qualifiers (`in Phase 1`), and punctuation.
 */
export function normalizeExclusionKey(raw: string): string {
  let s = raw.trim().toLowerCase();
  // Strip repeated leading negation/scope verbs
  let prev = "";
  while (s !== prev) {
    prev = s;
    s = s
      .replace(
        /^(?:strictly\s+|definitely\s+|absolutely\s+)?(?:we\s+(?:do\s+not|don['’]t)\s+(?:need|want|require)|do\s+not(?:\s+(?:build|include|add|need|want))?|don['’]t(?:\s+(?:build|include|add|need|want))?|no\s+need\s+(?:for\s+)?|no|not|without|exclude|excluding|skip|out\s+of\s+scope(?:\s*:)?)\s+/i,
        "",
      )
      .trim();
  }
  // Strip trailing phase/scope qualifiers & filler
  s = s
    .replace(
      /\b(?:strictly\s+)?(?:not\s+)?(?:needed|required|included|planned)?\s*(?:in|for)\s+(?:phase|v)\s*1\b/gi,
      "",
    )
    .replace(/\b(?:deferred\s+to|in|for)\s+phase\s*2\b/gi, "")
    .replace(/\b(?:strictly\s+not|at\s+all|for\s+now|right\s+now|needed|required|included)\b/gi, "")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function hasDeliverableSubject(normalizedKey: string): boolean {
  if (!normalizedKey) return false;
  const words = normalizedKey.split(/\s+/).filter(Boolean);
  const meaningful = words.filter(
    (word) => word.length >= 2 && !EXCLUSION_STOPWORDS.has(word),
  );
  return meaningful.length > 0;
}

export function isSubjectlessExclusionFragment(raw: string): boolean {
  return !hasDeliverableSubject(normalizeExclusionKey(raw));
}

function formatCleanExclusionDisplay(raw: string): string {
  let cleaned = raw
    .trim()
    .replace(/^[-–—•*:\s]+/, "")
    .replace(/[.;,\s]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  // If Phase 2 is already stated, trim redundant trailing "strictly NOT in Phase 1"
  if (/\bphase\s*2\b/i.test(cleaned)) {
    cleaned = cleaned
      .replace(/[,;—–\s]+(?:strictly\s+)?not\s+in\s+phase\s*1$/i, "")
      .trim();
  }
  return cleaned;
}

/**
 * Deduplicates and cleans Out-of-Scope exclusion items:
 * - Drops subjectless fragments (e.g., "strictly NOT in Phase 1")
 * - Collapses equivalent pairs (e.g., "NO subscription billing" & "subscription billing",
 *   "NO blog in Phase 1" & "blog in Phase 1") into a single clean label while preserving
 *   exact wording for unique non-duplicate exclusions.
 */
export function cleanAndDeduplicateExclusions(
  rawExclusions: readonly string[],
): string[] {
  const byKey = new Map<string, string>();

  for (const raw of rawExclusions) {
    if (isBlankOrVagueSentinel(raw)) continue;
    const key = normalizeExclusionKey(raw);
    if (!hasDeliverableSubject(key)) continue;

    const display = formatCleanExclusionDisplay(raw);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, display);
    } else {
      // When duplicates collide (e.g. "NO subscription billing" vs "subscription billing"),
      // prefer the cleaner label without redundant leading "NO " / "strictly NO " prefix.
      const existingStartsNo = /^(?:strictly\s+)?no\s+/i.test(existing);
      const nextStartsNo = /^(?:strictly\s+)?no\s+/i.test(display);
      if (existingStartsNo && !nextStartsNo) {
        byKey.set(key, display);
      } else if (
        existingStartsNo === nextStartsNo &&
        display.length < existing.length
      ) {
        byKey.set(key, display);
      }
    }
  }

  return Array.from(byKey.values());
}

const BRIEF_CALENDAR_DATE_PATTERN =
  /\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s*\d{4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/gi;

const TIMELINE_CONSTRAINT_KEYWORD_PATTERN =
  /\b(?:launch|deadline|timeline|target|go[- ]live|live\s+by|live\s+before|delivery\s+by|deliver(?:y|ed)?\s+(?:by|before|on)|due\s+(?:on|by)|completed?\s+by|before|release|ship|finish)\b/i;

const CONTENT_HANDOFF_CONSTRAINT_PATTERN =
  /\b(?:copy|photos?|assets?|logos?|images?|text|content|footage|brand\s+colors?|payment|invoice|deposit|milestone)\b/i;

export function hasConcreteCalendarDate(text: string): boolean {
  return extractNormalizedDateTokens(text).length > 0;
}

function extractNormalizedDateTokens(text: string): string[] {
  const matches = text.match(BRIEF_CALENDAR_DATE_PATTERN) ?? [];
  return matches.map((m) => m.toLowerCase().replace(/[,.\s]+/g, " ").trim());
}

export function isSupersededTimelineConstraint(
  constraint: string,
  activeTargetDeadline: string,
): boolean {
  if (activeTargetDeadline === TO_BE_CONFIRMED) {
    return false;
  }
  if (!TIMELINE_CONSTRAINT_KEYWORD_PATTERN.test(constraint)) {
    return false;
  }
  // Never strip content/asset handoff milestones ("Photos supplied by Feb 5")
  if (CONTENT_HANDOFF_CONSTRAINT_PATTERN.test(constraint)) {
    return false;
  }
  const activeDates = extractNormalizedDateTokens(activeTargetDeadline);
  const constraintDates = extractNormalizedDateTokens(constraint);
  if (activeDates.length === 0 || constraintDates.length === 0) {
    return false;
  }
  // If none of the constraint's calendar dates appear in the active confirmed deadline, it's stale/superseded
  return !constraintDates.some((cd) =>
    activeDates.some((ad) => ad.includes(cd) || cd.includes(ad)),
  );
}

/**
 * Gate 3: Draft Brief Sentinel Lock. Guarantees that any empty, vague, or
 * unbacked field in DraftBrief strictly defaults to "To be confirmed",
 * purges superseded timeline constraints, and cleanly deduplicates Out of Scope.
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

  const rawTargetDeadline = lockBriefField(brief.targetDeadline, verifiedItems, [
    "timeline",
  ]);
  const targetDeadline = isUnanchoredVagueDeadline(rawTargetDeadline)
    ? TO_BE_CONFIRMED
    : rawTargetDeadline;

  const confirmedConstraints = hasAnyConfirmed
    ? Array.from(
        new Set(
          brief.confirmedConstraints
            .map((entry) => stripBriefLabelPrefix(entry))
            .filter(
              (entry) =>
                !isBlankOrVagueSentinel(entry) &&
                !isSupersededTimelineConstraint(entry, targetDeadline),
            ),
        ),
      )
    : [];

  const outOfScopeExclusions = hasVerifiedExclusion
    ? cleanAndDeduplicateExclusions(brief.outOfScopeExclusions)
    : [];

  const cleanedScopeSize = stripBriefLabelPrefix(brief.pageOrScopeSize);
  const pageOrScopeSize =
    !isBlankOrVagueSentinel(cleanedScopeSize) &&
    hasConfirmedScopeBacking(verifiedItems)
      ? cleanedScopeSize
      : TO_BE_CONFIRMED;

  const cleanedContentOwner = stripBriefLabelPrefix(brief.contentOwner);
  const contentOwner =
    !isBlankOrVagueSentinel(cleanedContentOwner) &&
    hasConfirmedResponsibilityBacking(verifiedItems)
      ? cleanedContentOwner
      : TO_BE_CONFIRMED;

  const cleanedBudget = stripBriefLabelPrefix(brief.budgetConstraint);
  const budgetConstraint =
    !isBlankOrVagueSentinel(cleanedBudget) &&
    hasConfirmedBudgetBacking(verifiedItems)
      ? cleanedBudget
      : TO_BE_CONFIRMED;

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
    contentOwner,
    budgetConstraint,
    definitionOfDone: lockBriefField(brief.definitionOfDone, verifiedItems, [
      "acceptance",
    ]),
    confirmedConstraints,
    outOfScopeExclusions,
  };
}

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
    const match =
      quote.length > 0
        ? findQuoteAcrossTurns(quote, item.turnNumber, item.startOffset, turns)
        : null;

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

    // Non-confirmed items ("unclear", "excluded", "conflict", "unverified") without verbatim match
    return {
      ...item,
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

function lockBriefField(
  rawValue: string,
  verifiedItems: readonly EvidenceItem[],
  backingCategories: readonly ItemCategory[],
): string {
  const trimmed = rawValue.trim();
  if (isBlankOrVagueSentinel(trimmed)) {
    return TO_BE_CONFIRMED;
  }

  if (!hasConfirmedCategory(verifiedItems, backingCategories)) {
    return TO_BE_CONFIRMED;
  }

  return trimmed;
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
            .map((entry) => entry.trim())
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
    targetDeadline: lockBriefField(brief.targetDeadline, verifiedItems, [
      "timeline",
    ]),
    pageOrScopeSize: lockBriefField(brief.pageOrScopeSize, verifiedItems, [
      "scope",
    ]),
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

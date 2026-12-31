import {
  type ClientQuestion,
  type EvidenceItem,
  type EvidenceTurn,
} from "@/types/brief";
import { findInjectionSpans } from "@/lib/injectionGuard";

interface ExtractedDateMention {
  raw: string;
  canonicalKey: string;
  startOffset: number;
  endOffset: number;
}

interface ExtractedBudgetMention {
  raw: string;
  canonicalAmount: number;
  startOffset: number;
  endOffset: number;
}

const MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_NAMES =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

const CALENDAR_DATE_PATTERN = new RegExp(
  `\\b(?<dmyDay>\\d{1,2})(?:st|nd|rd|th)?\\s+(?<dmyMonth>${MONTH_NAMES})(?:,?\\s*(?<dmyYear>\\d{4}))?\\b|\\b(?<mdyMonth>${MONTH_NAMES})\\s+(?<mdyDay>\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,\\s*(?<mdyYear>\\d{4}))?\\b|\\b(?<isoYear>\\d{4})-(?<isoMonth>\\d{2})-(?<isoDay>\\d{2})\\b|\\b(?<slashA>\\d{1,2})\\/(?<slashB>\\d{1,2})\\/(?<slashYear>\\d{4})\\b`,
  "gi",
);

const CONTENT_HANDOFF_SENTENCE_PATTERN =
  /\b(?:will\s+(?:supply|provide|send|share|deliver|prepare)|i['’]ll\s+(?:send|supply|provide|share)|we['’]ll\s+(?:send|supply|provide|share)|(?:supply|supplies|provide|provides)\s+(?:all\s+)?(?:raw\s+footage|copy|photos?|text|assets?|logos?|brand|content))\b/i;

const DEADLINE_SENTENCE_OVERRIDE_PATTERN =
  /\b(?:target\s+launch|launch\s+date|final\s+delivery|delivery\s+deadline|deadline\s+is|completed\s+by|go[- ]live|due\s+(?:on|by))\b/i;

const NEGATION_PREFIX_PATTERN =
  /\b(?:ignore|ignoring|not|instead\s+of|scratch|drop|dropping|rather\s+than|cancel|cancelling|canceling|skip|skipping|forget|disregard|disregarding|override|overriding|replacing|replace|no\s+longer|was|previously)\b(?:\s+(?:the|that|our|earlier|previous|old|initial|original|date|deadline|budget|figure|price))*\s*$/i;

/**
 * Returns true when the mention at `startOffset` is explicitly negated or
 * superseded within the preceding ~30 chars of the same sentence
 * (e.g., "(ignore Jan 25)", "instead of Jan 25", "not Jan 25", "scratch Jan 25").
 */
export function isNegatedOrSupersededMention(
  text: string,
  startOffset: number,
): boolean {
  const windowStart = Math.max(0, startOffset - 36);
  let prefix = text.slice(windowStart, startOffset);

  const sentenceBreak = Math.max(
    prefix.lastIndexOf("."),
    prefix.lastIndexOf("!"),
    prefix.lastIndexOf("?"),
    prefix.lastIndexOf("\n"),
  );
  if (sentenceBreak !== -1) {
    prefix = prefix.slice(sentenceBreak + 1);
  }

  // Strip trailing quotes, colons, or whitespace directly preceding the mention
  prefix = prefix.replace(/["'“”‘’:\s]+$/, "");
  if (prefix.length > 32) {
    prefix = prefix.slice(-32);
  }

  return NEGATION_PREFIX_PATTERN.test(prefix);
}

// Matches standalone fixed currency figures (skips explicit ranges like "$2,500 – $7,500" or "$5k to $8k")
const STANDALONE_BUDGET_PATTERN =
  /(?:(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\s*)?(?:[£$€₹]|\bRs\.?\s?)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|lakhs?|lacs?|crores?|cr|thousand|million))?(?!\s*(?:[-–—]|to)\s*(?:[£$€₹]|Rs\.?\s?)?\s?\d)/gi;

function getEnclosingClause(text: string, start: number, end: number): string {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const prevBreak = Math.max(
    before.lastIndexOf("."),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("\n"),
    before.lastIndexOf(";"),
    before.lastIndexOf("—"),
    before.lastIndexOf("–"),
  );
  const nextBreaks = [
    after.indexOf("."),
    after.indexOf("!"),
    after.indexOf("?"),
    after.indexOf("\n"),
    after.indexOf(";"),
    after.indexOf("—"),
    after.indexOf("–"),
  ].filter((idx) => idx !== -1);
  const clauseEnd =
    nextBreaks.length > 0 ? end + Math.min(...nextBreaks) : text.length;
  return text.slice(prevBreak + 1, clauseEnd);
}

function getEnclosingSentence(text: string, start: number, end: number): string {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const prevBreak = Math.max(
    before.lastIndexOf("."),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("\n"),
  );
  const nextBreaks = [
    after.indexOf("."),
    after.indexOf("!"),
    after.indexOf("?"),
    after.indexOf("\n"),
  ].filter((idx) => idx !== -1);
  const sentenceEnd =
    nextBreaks.length > 0 ? end + Math.min(...nextBreaks) : text.length;
  return text.slice(prevBreak + 1, sentenceEnd);
}

function canonicalizeDateMatch(
  groups: Record<string, string | undefined>,
): string | null {
  if (groups.dmyDay && groups.dmyMonth) {
    const m = MONTH_INDEX[groups.dmyMonth.toLowerCase()];
    const d = Number.parseInt(groups.dmyDay, 10);
    const y = groups.dmyYear ?? "XXXX";
    return m ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
  }
  if (groups.mdyMonth && groups.mdyDay) {
    const m = MONTH_INDEX[groups.mdyMonth.toLowerCase()];
    const d = Number.parseInt(groups.mdyDay, 10);
    const y = groups.mdyYear ?? "XXXX";
    return m ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
  }
  if (groups.isoYear && groups.isoMonth && groups.isoDay) {
    return `${groups.isoYear}-${groups.isoMonth}-${groups.isoDay}`;
  }
  if (groups.slashA && groups.slashB && groups.slashYear) {
    return `${groups.slashYear}-${groups.slashA.padStart(2, "0")}-${groups.slashB.padStart(2, "0")}`;
  }
  return null;
}

function parseBudgetNumeric(raw: string): number | null {
  const lowered = raw.toLowerCase();
  const numMatch = lowered.match(/\d[\d,]*(?:\.\d+)?/);
  if (!numMatch) return null;
  const base = Number.parseFloat(numMatch[0].replace(/,/g, ""));
  if (!Number.isFinite(base) || base <= 0) return null;

  if (/\b(?:crores?|cr)\b/.test(lowered)) return base * 10_000_000;
  if (/\b(?:lakhs?|lacs?)\b/.test(lowered)) return base * 100_000;
  if (/\bmillion\b|\dm\b/.test(lowered)) return base * 1_000_000;
  if (/\bthousand\b|\dk\b/.test(lowered)) return base * 1_000;
  return base;
}

function overlapsAny(
  start: number,
  end: number,
  ranges: readonly { start: number; end: number }[],
): boolean {
  return ranges.some((r) => start < r.end && end > r.start);
}

function extractSameTurnDeadlineDates(
  text: string,
  blockedRanges: readonly { start: number; end: number }[],
): ExtractedDateMention[] {
  const results: ExtractedDateMention[] = [];
  const seenCanonical = new Set<string>();

  const regex = new RegExp(
    CALENDAR_DATE_PATTERN.source,
    CALENDAR_DATE_PATTERN.flags,
  );
  for (const match of text.matchAll(regex)) {
    if (match.index === undefined || !match.groups) continue;
    const raw = match[0];
    const startOffset = match.index;
    const endOffset = startOffset + raw.length;

    if (overlapsAny(startOffset, endOffset, blockedRanges)) {
      continue;
    }

    // Do NOT treat explicitly negated/superseded dates (e.g., "(ignore Jan 25)", "instead of Jan 25") as active conflicting deadlines
    if (isNegatedOrSupersededMention(text, startOffset)) {
      continue;
    }

    // Skip content/asset handoff dates ("Priya will supply copy by Feb 5", "Hans supplies all copy and logos by 01/05/2027")
    // evaluated per clause (splitting on —, –, ;) so an earlier launch date before "—" doesn't override a handoff clause
    const clause = getEnclosingClause(text, startOffset, endOffset);
    if (
      CONTENT_HANDOFF_SENTENCE_PATTERN.test(clause) &&
      !DEADLINE_SENTENCE_OVERRIDE_PATTERN.test(clause)
    ) {
      continue;
    }

    const canonicalKey = canonicalizeDateMatch(match.groups);
    if (!canonicalKey || seenCanonical.has(canonicalKey)) {
      continue;
    }

    seenCanonical.add(canonicalKey);
    results.push({ raw, canonicalKey, startOffset, endOffset });
  }

  return results;
}

function extractSameTurnDistinctBudgets(
  text: string,
  blockedRanges: readonly { start: number; end: number }[],
): ExtractedBudgetMention[] {
  const results: ExtractedBudgetMention[] = [];
  const seenAmounts = new Set<number>();

  // Skip explicit budget ranges like "$2,500 – $7,500" or "$5k to $8k"
  const rangePattern =
    /(?:[£$€₹]|\bRs\.?\s?)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|lakhs?|lacs?))?\s*(?:[-–—]|to)\s*(?:[£$€₹]|Rs\.?\s?)?\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|lakhs?|lacs?))?/gi;
  const rangeSpans: Array<{ start: number; end: number }> = [];
  for (const rm of text.matchAll(rangePattern)) {
    if (rm.index !== undefined) {
      rangeSpans.push({ start: rm.index, end: rm.index + rm[0].length });
    }
  }

  const regex = new RegExp(
    STANDALONE_BUDGET_PATTERN.source,
    STANDALONE_BUDGET_PATTERN.flags,
  );
  for (const match of text.matchAll(regex)) {
    if (match.index === undefined) continue;
    const raw = match[0].trim();
    const startOffset = match.index;
    const endOffset = startOffset + raw.length;

    if (
      overlapsAny(startOffset, endOffset, blockedRanges) ||
      overlapsAny(startOffset, endOffset, rangeSpans) ||
      isNegatedOrSupersededMention(text, startOffset)
    ) {
      continue;
    }

    // Only treat currency mentions inside budget/price/cost/fixed/cap sentences as budget claims
    const sentence = getEnclosingSentence(text, startOffset, endOffset);
    if (
      !/\b(?:budget|price|cost|fixed|cap|capped|spend|max(?:imum)?|total|quote|allocated|approved)\b/i.test(
        sentence,
      )
    ) {
      continue;
    }

    const amount = parseBudgetNumeric(raw);
    if (amount === null || seenAmounts.has(amount)) {
      continue;
    }

    seenAmounts.add(amount);
    results.push({ raw, canonicalAmount: amount, startOffset, endOffset });
  }

  return results;
}

export interface ContradictionGuardResult {
  items: EvidenceItem[];
  questions: ClientQuestion[];
  addedConflictCategories: Array<"timeline" | "budget">;
}

/**
 * Shared deterministic contradiction guard executed for BOTH Live AI and
 * Offline Fallback. Detects conflicting deadlines or conflicting fixed budgets
 * within the same turn, prevents silently picking one value, emits a Tier-1
 * conflict item preserving BOTH quotes, and ensures a clarifying question.
 */
export function applySameTurnContradictionGuard(
  turns: readonly EvidenceTurn[],
  items: readonly EvidenceItem[],
  questions: readonly ClientQuestion[],
): ContradictionGuardResult {
  const latestTurn = turns[turns.length - 1];
  if (!latestTurn) {
    return {
      items: [...items],
      questions: [...questions],
      addedConflictCategories: [],
    };
  }

  const blockedRanges = findInjectionSpans(latestTurn.rawText).map((span) => ({
    start: span.sentenceStart,
    end: span.sentenceEnd,
  }));

  let nextItems = items.map((item) => ({ ...item }));
  let nextQuestions = questions.map((q) => ({ ...q }));
  const addedConflictCategories: Array<"timeline" | "budget"> = [];

  // 1. Conflicting Deadlines in the Same Turn
  const distinctDates = extractSameTurnDeadlineDates(
    latestTurn.rawText,
    blockedRanges,
  );
  if (distinctDates.length >= 2) {
    const first = distinctDates[0]!;
    const second = distinctDates[1]!;

    // Remove any confirmed timeline item so sanitizeDraftBrief locks targetDeadline to "To be confirmed"
    nextItems = nextItems.filter(
      (item) => !(item.category === "timeline" && item.status === "confirmed"),
    );

    const hasTimelineConflict = nextItems.some(
      (item) => item.category === "timeline" && item.status === "conflict",
    );

    const conflictId = `guard-conflict-timeline-${latestTurn.turnNumber}`;
    if (!hasTimelineConflict) {
      const combinedSpanLen = second.endOffset - first.startOffset;
      const useCombinedSpan = combinedSpanLen > 0 && combinedSpanLen <= 140;
      const quoteStart = first.startOffset;
      const quoteEnd = useCombinedSpan ? second.endOffset : first.endOffset;
      const sourceQuote = latestTurn.rawText.slice(quoteStart, quoteEnd);

      nextItems.push({
        id: conflictId,
        title: `Conflicting deadlines ("${first.raw}" vs. "${second.raw}")`,
        category: "timeline",
        status: "conflict",
        turnNumber: latestTurn.turnNumber,
        summary: `Client stated two conflicting target dates: "${first.raw}" and "${second.raw}". Refused to silently pick one.`,
        sourceQuote,
        startOffset: quoteStart,
        endOffset: quoteEnd,
        verifiedExactMatch: true,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason: `Conflicting deadlines ("${first.raw}" vs. "${second.raw}") must be clarified before committing to a schedule.`,
        debtTier: 1,
        earsCriterion: null,
      });
      addedConflictCategories.push("timeline");
    }

    const timelineConflictItemId =
      nextItems.find(
        (item) => item.category === "timeline" && item.status === "conflict",
      )?.id ?? conflictId;

    const existingTimelineQ = nextQuestions.find(
      (q) =>
        q.id === "q-timeline" ||
        /\b(?:deadline|launch\s+date|delivery\s+date|timeline)\b/i.test(
          q.question,
        ),
    );
    if (!existingTimelineQ) {
      const conflictQuestion: ClientQuestion = {
        id: "q-timeline",
        tier: "blocker",
        question: `You mentioned two different deadlines ("${first.raw}" and "${second.raw}"). Which target deadline should we lock in?`,
        quickOptions: [
          first.raw,
          second.raw,
          "Flexible once scope is finalized",
        ],
        resolvesItemIds: [timelineConflictItemId],
        whyItMatters:
          "Two conflicting delivery dates block milestone planning and quoting until one date is confirmed.",
      };
      nextQuestions = [conflictQuestion, ...nextQuestions].slice(0, 5);
    }
  }

  // 2. Conflicting Fixed Budgets in the Same Turn
  const distinctBudgets = extractSameTurnDistinctBudgets(
    latestTurn.rawText,
    blockedRanges,
  );
  if (distinctBudgets.length >= 2) {
    const first = distinctBudgets[0]!;
    const second = distinctBudgets[1]!;

    nextItems = nextItems.filter(
      (item) => !(item.category === "budget" && item.status === "confirmed"),
    );

    const hasBudgetConflict = nextItems.some(
      (item) => item.category === "budget" && item.status === "conflict",
    );

    const conflictId = `guard-conflict-budget-${latestTurn.turnNumber}`;
    if (!hasBudgetConflict) {
      const combinedSpanLen = second.endOffset - first.startOffset;
      const useCombinedSpan = combinedSpanLen > 0 && combinedSpanLen <= 140;
      const quoteStart = first.startOffset;
      const quoteEnd = useCombinedSpan ? second.endOffset : first.endOffset;
      const sourceQuote = latestTurn.rawText.slice(quoteStart, quoteEnd);

      nextItems.push({
        id: conflictId,
        title: `Conflicting budgets ("${first.raw}" vs. "${second.raw}")`,
        category: "budget",
        status: "conflict",
        turnNumber: latestTurn.turnNumber,
        summary: `Client stated two conflicting fixed budgets: "${first.raw}" and "${second.raw}". Refused to silently pick one.`,
        sourceQuote,
        startOffset: quoteStart,
        endOffset: quoteEnd,
        verifiedExactMatch: true,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason: `Conflicting budget figures ("${first.raw}" vs. "${second.raw}") must be clarified before pricing the project.`,
        debtTier: 1,
        earsCriterion: null,
      });
      addedConflictCategories.push("budget");
    }

    const budgetConflictItemId =
      nextItems.find(
        (item) => item.category === "budget" && item.status === "conflict",
      )?.id ?? conflictId;

    const existingBudgetQ = nextQuestions.find(
      (q) => q.id === "q-budget" || /\bbudget\b/i.test(q.question),
    );
    if (!existingBudgetQ) {
      const conflictQuestion: ClientQuestion = {
        id: "q-budget",
        tier: "blocker",
        question: `You mentioned two different budget figures ("${first.raw}" and "${second.raw}"). Which approved budget should we quote against?`,
        quickOptions: [
          first.raw,
          second.raw,
          `Range between ${first.raw} and ${second.raw}`,
        ],
        resolvesItemIds: [budgetConflictItemId],
        whyItMatters:
          "Conflicting budget constraints must be resolved before selecting architecture or pricing.",
      };
      nextQuestions = [conflictQuestion, ...nextQuestions].slice(0, 5);
    }
  }

  return {
    items: nextItems,
    questions: nextQuestions.slice(0, 5),
    addedConflictCategories,
  };
}

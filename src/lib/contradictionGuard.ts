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
  /\b(?:ignore|ignoring|ignored|not|instead\s+of|scrap|scrapped|scrapping|scratch|scratched|scratching|drop|dropped|dropping|discard|discarded|discarding|void|voided|voiding|rather\s+than|cancel|cancelling|canceling|cancelled|canceled|skip|skipping|forget|disregard|disregarding|override|overriding|replace|replaced|replacing|supersede|superseded|superseding|no\s+longer|was|previously|pushed\s+from|moved\s+from|shifted\s+from|changed\s+from|earlier|old)\b(?:\s+(?:the|that|our|my|your|earlier|previous|old|initial|original|tentative|discussed|date|deadline|budget|figure|price))*\s*$/i;

const NEGATION_SUFFIX_PATTERN =
  /^\s*(?:[-–—:,]\s*)?(?:is\s+|was\s+|has\s+been\s+|will\s+be\s+)?(?:cancelled|canceled|dropped|scrapped|scratched|discarded|voided|void|replaced|ignored|off|out|invalid|superseded|no\s+longer\s+(?:valid|applicable|needed|in\s+play)|won['’]t\s+work|doesn['’]t\s+work|doesn['’]t\s+apply|scratch\s+that|forget\s+that)\b/i;

const SUPERSEDING_LAUNCH_DIRECTIVE_PATTERN =
  /\b(?:actually\s+)?(?:push|pushed|move|moved|shift|shifted|update|updated|lock|locked|confirm|confirmed|set)\s+(?:the\s+)?(?:final\s+|target\s+)?(?:launch|delivery|deadline|go[- ]live)(?:\s+date)?\s+(?:to|for|as)\b/i;

/**
 * Returns true when the mention at `[startOffset, endOffset]` is explicitly
 * negated or superseded either before (`(ignore Feb 20)`, `instead of Jan 25`)
 * or directly after (`(Feb 5 is cancelled)`, `Feb 20 is dropped`).
 */
export function isNegatedOrSupersededMention(
  text: string,
  startOffset: number,
  endOffset?: number,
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

  if (NEGATION_PREFIX_PATTERN.test(prefix)) {
    return true;
  }

  // Check post-positioned negation directly following the mention (e.g. "(Feb 5 is cancelled)")
  if (endOffset !== undefined && endOffset >= startOffset) {
    let suffix = text.slice(endOffset, Math.min(text.length, endOffset + 38));
    const afterBreakCandidates = [
      suffix.indexOf("."),
      suffix.indexOf("!"),
      suffix.indexOf("?"),
      suffix.indexOf("\n"),
      suffix.indexOf(")"),
    ].filter((idx) => idx !== -1);
    if (afterBreakCandidates.length > 0) {
      suffix = suffix.slice(0, Math.min(...afterBreakCandidates));
    }
    if (NEGATION_SUFFIX_PATTERN.test(suffix)) {
      return true;
    }
  }

  return false;
}

// Matches standalone fixed currency figures (skips explicit ranges like "$2,500 – $7,500" or "$5k to $8k")
// Requires word boundary after unit suffix so words like "CRM" never match "cr" (Crore).
const STANDALONE_BUDGET_PATTERN =
  /(?:(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\s*)?(?:[£$€₹]|\bRs\.?\s?)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|lakhs?|lacs?|crores?|cr|thousand|million)\b)?(?!\s*(?:[-–—]|to)\s*(?:[£$€₹]|Rs\.?\s?)?\s?\d)/gi;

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

    // Do NOT treat explicitly negated/superseded dates (e.g., "(ignore Feb 20)", "(Feb 5 is cancelled)") as active conflicting deadlines
    if (isNegatedOrSupersededMention(text, startOffset, endOffset)) {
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
      isNegatedOrSupersededMention(text, startOffset, endOffset)
    ) {
      continue;
    }

    // Only treat currency mentions inside budget/price/cost/fixed/cap/split sentences as budget claims
    const sentence = getEnclosingSentence(text, startOffset, endOffset);
    if (
      !/\b(?:budget|price|cost|fixed|cap|capped|spend|max(?:imum)?|total|quote|allocated|approved|split|breakdown)\b/i.test(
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

const ADDITIVE_SPLIT_CONTEXT_PATTERN =
  /(?:\+|\band\b|\btotal\b|\bsplit\b|\bbreakdown\b|=)/i;

/**
 * Recognizes valid additive budget breakdowns / reconciliations (e.g.,
 * "Split strictly as ₹75,000 CRM + ₹45,000 WhatsApp bot = ₹1,20,000 total")
 * where the component parts sum exactly to the stated total/cap, distinguishing
 * them from genuine conflicts (e.g., ₹65k + ₹45k + ₹25k = ₹1.35L > ₹1.20L cap).
 */
function findReconciledAdditiveBudget(
  text: string,
  mentions: readonly ExtractedBudgetMention[],
): ExtractedBudgetMention | null {
  if (mentions.length < 3 || !ADDITIVE_SPLIT_CONTEXT_PATTERN.test(text)) {
    return null;
  }

  // Test whether the largest figure equals the exact sum of all remaining component figures
  let maxIdx = 0;
  for (let i = 1; i < mentions.length; i += 1) {
    if (mentions[i]!.canonicalAmount > mentions[maxIdx]!.canonicalAmount) {
      maxIdx = i;
    }
  }

  const totalMention = mentions[maxIdx]!;
  const partsSum = mentions.reduce(
    (sum, m, idx) => (idx === maxIdx ? sum : sum + m.canonicalAmount),
    0,
  );

  // Allow tiny floating-point tolerance (< 0.01)
  if (Math.abs(partsSum - totalMention.canonicalAmount) < 0.01) {
    return totalMention;
  }

  return null;
}

export interface ContradictionGuardResult {
  items: EvidenceItem[];
  questions: ClientQuestion[];
  addedConflictCategories: Array<"timeline" | "budget">;
  reconciledBudgetValue?: string;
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
  const hasExplicitSupersedingLaunch = SUPERSEDING_LAUNCH_DIRECTIVE_PATTERN.test(
    latestTurn.rawText,
  );
  // If the client explicitly resolves/pushes launch ("actually push final launch to Feb 28, 2027")
  // alongside an earlier reference, filter out non-superseding dates from triggering a false conflict.
  const activeConflictingDates =
    hasExplicitSupersedingLaunch && distinctDates.length >= 2
      ? distinctDates.filter((d) =>
          SUPERSEDING_LAUNCH_DIRECTIVE_PATTERN.test(
            getEnclosingClause(latestTurn.rawText, d.startOffset, d.endOffset),
          ),
        )
      : distinctDates;

  if (activeConflictingDates.length >= 2) {
    const first = activeConflictingDates[0]!;
    const second = activeConflictingDates[1]!;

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

  // 2. Conflicting Fixed Budgets vs. Additive Split Reconciliation in the Same Turn
  const distinctBudgets = extractSameTurnDistinctBudgets(
    latestTurn.rawText,
    blockedRanges,
  );
  const reconciledAdditiveBudget = findReconciledAdditiveBudget(
    latestTurn.rawText,
    distinctBudgets,
  );
  let reconciledBudgetValue: string | undefined;

  if (reconciledAdditiveBudget) {
    // Valid additive split (e.g. ₹75,000 + ₹45,000 = ₹1,20,000 total) resolves prior budget conflicts
    reconciledBudgetValue = reconciledAdditiveBudget.raw;
    nextItems = nextItems.filter(
      (item) => !(item.category === "budget" && item.status === "conflict"),
    );

    const hasConfirmedLatestBudget = nextItems.some(
      (item) =>
        item.category === "budget" &&
        item.status === "confirmed" &&
        item.turnNumber === latestTurn.turnNumber,
    );
    if (!hasConfirmedLatestBudget) {
      nextItems = nextItems.filter(
        (item) => !(item.category === "budget" && item.status === "confirmed"),
      );
      nextItems.push({
        id: `guard-reconciled-budget-${latestTurn.turnNumber}`,
        title: "Reconciled total budget",
        category: "budget",
        status: "confirmed",
        turnNumber: latestTurn.turnNumber,
        summary: `Reconciled budget total confirmed: ${reconciledAdditiveBudget.raw}.`,
        sourceQuote: reconciledAdditiveBudget.raw,
        startOffset: reconciledAdditiveBudget.startOffset,
        endOffset: reconciledAdditiveBudget.endOffset,
        verifiedExactMatch: true,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: null,
      });
    }

    // Prune stale budget conflict questions once reconciled
    nextQuestions = nextQuestions.filter(
      (q) =>
        !(
          q.id === "q-budget" ||
          /\bbudget\b|\bcap\b|\ballocation/i.test(q.question)
        ),
    );
  } else if (distinctBudgets.length >= 2) {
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
    ...(reconciledBudgetValue ? { reconciledBudgetValue } : {}),
  };
}

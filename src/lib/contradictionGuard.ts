import {
  type ChecklistItem,
  type ClientQuestion,
  type DraftBrief,
  type EvidenceItem,
  type EvidenceTurn,
} from "@/types/brief";
import { normalizeExclusionKey } from "@/lib/citationVerifier";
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
  `\\b(?<dmyDay>\\d{1,2})(?:st|nd|rd|th)?\\s+(?<dmyMonth>${MONTH_NAMES})(?:,?\\s*(?<dmyYear>\\d{4}))?\\b|\\b(?<mdyMonth>${MONTH_NAMES})\\s+(?<mdyDay>\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s*(?<mdyYear>\\d{4}))?\\b|\\b(?<isoYear>\\d{4})-(?<isoMonth>\\d{2})-(?<isoDay>\\d{2})\\b|\\b(?<slashA>\\d{1,2})\\/(?<slashB>\\d{1,2})\\/(?<slashYear>\\d{4})\\b`,
  "gi",
);

const CONTENT_HANDOFF_SENTENCE_PATTERN =
  /\b(?:will\s+(?:supply|provide|send|share|deliver|prepare)|i['’]ll\s+(?:send|supply|provide|share)|we['’]ll\s+(?:send|supply|provide|share)|(?:supply|supplies|provide|provides)\s+(?:all\s+)?(?:raw\s+footage|copy|photos?|text|assets?|logos?|brand|content))\b/i;

const DEADLINE_SENTENCE_OVERRIDE_PATTERN =
  /\b(?:target\s+launch|launch\s+date|final\s+delivery|delivery\s+deadline|deadline\s+is|completed\s+by|go[- ]live|due\s+(?:on|by))\b/i;

const DOUBLE_NEGATION_KEEP_PREFIX_PATTERN =
  /\b(?:do\s+not|don['’]t|never)\s+(?:ignore|scrap|scratch|drop|discard|void|cancel|skip|forget|disregard|override|replace)\b(?:\s+(?:the|that|our|my|your|date|deadline|budget))*\s*$/i;

const EXPLICIT_LOCK_PREFIX_PATTERN =
  /\b(?:lock|locking|locked|keep|confirm|confirmed|final(?:ize)?|set)\b(?:\s+(?:in|on|at|as|the|date|deadline|launch))*\s*$/i;

const NEGATION_PREFIX_PATTERN =
  /\b(?:ignore|ignoring|ignored|not|instead\s+of|scrap|scrapped|scrapping|scratch|scratched|scratching|drop|dropped|dropping|discard|discarded|discarding|void|voided|voiding|rather\s+than|cancel|cancelling|canceling|cancelled|canceled|skip|skipping|forget|disregard|disregarding|override|overriding|replace|replaced|replacing|supersede|superseded|superseding|no\s+longer|was|previously|pushed\s+from|moved\s+from|shifted\s+from|changed\s+from|earlier|old)\b(?:\s+(?:the|that|our|my|your|earlier|previous|old|initial|original|tentative|discussed|date|deadline|budget|figure|price))*\s*$/i;

const NEGATION_SUFFIX_PATTERN =
  /^\s*(?:[-–—:,]\s*)?(?:(?:is\s+|was\s+|has\s+been\s+|will\s+be\s+)?(?:cancelled|canceled|dropped|scrapped|scratched|discarded|voided|void|replaced|ignored|off|out|invalid|superseded|no\s+longer\s+(?:valid|applicable|needed|in\s+play)|won['’]t\s+work|doesn['’]t\s+work|doesn['’]t\s+apply|scratch\s+that|forget\s+that)|(?:wait[\s,]+no|no[\s,]+wait|actually[\s,]+no|sorry[\s,]+no|make\s+that|i\s+mean))\b/i;

const SUPERSEDING_LAUNCH_DIRECTIVE_PATTERN =
  /\b(?:actually\s+)?(?:push|pushed|move|moved|shift|shifted|update|updated|lock|locked|confirm|confirmed|set)\s+(?:the\s+)?(?:final\s+|target\s+)?(?:launch|delivery|deadline|go[- ]live)(?:\s+date)?\s+(?:to|for|as)\b/i;

const FORWARDED_EMAIL_SEPARATOR_PATTERNS: readonly RegExp[] = [
  /^[ \t]*-{2,}\s*(?:Original Message|Forwarded [Mm]essage)\s*-{2,}[ \t]*$/im,
  /^[ \t]*On\s+[^\n]{6,120}\s+wrote:\s*$/im,
  /^[ \t]*From:\s+[^\n]+\r?\n(?:Sent|Date):\s+[^\n]+/im,
];

function findForwardedEmailTailRange(
  text: string,
): { start: number; end: number } | null {
  let earliest = -1;
  for (const pattern of FORWARDED_EMAIL_SEPARATOR_PATTERNS) {
    const match = pattern.exec(text);
    if (match && match.index !== undefined) {
      const before = text.slice(0, match.index).trim();
      // Only treat as a superseded quoted email chain when a real top reply precedes the separator
      if (before.length >= 20 && (earliest === -1 || match.index < earliest)) {
        earliest = match.index;
      }
    }
  }
  return earliest !== -1 ? { start: earliest, end: text.length } : null;
}

/**
 * Returns true when the mention at `[startOffset, endOffset]` is explicitly
 * negated or superseded either before (`(ignore Feb 20)`, `instead of Jan 25`)
 * or directly after (`(Feb 5 is cancelled)`, `Feb 20 is dropped`, `wait no ...`).
 * Double-negations like `DO NOT scrap April 2` are treated as affirmative, NOT negated.
 */
export function isNegatedOrSupersededMention(
  text: string,
  startOffset: number,
  endOffset?: number,
): boolean {
  const windowStart = Math.max(0, startOffset - 40);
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
  if (prefix.length > 36) {
    prefix = prefix.slice(-36);
  }

  // Double negation ("DO NOT scrap April 2") explicitly preserves the mention
  if (DOUBLE_NEGATION_KEEP_PREFIX_PATTERN.test(prefix)) {
    return false;
  }

  if (NEGATION_PREFIX_PATTERN.test(prefix)) {
    return true;
  }

  // Check post-positioned negation or inline self-correction directly following the mention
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
// Requires digit boundary before commas (so "$4,000," never captures the trailing comma)
// and word boundary after unit suffix so words like "CRM" never match "cr" (Crore).
const STANDALONE_BUDGET_PATTERN =
  /(?:(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\s*)?(?:[£$€₹]|\bRs\.?\s?)\s?\d(?:[\d,]*\d)?(?:\.\d+)?(?:\s?(?:k|m|lakhs?|lacs?|crores?|cr|thousand|million)\b)?(?!\s*(?:[-–—]|to)\s*(?:[£$€₹]|Rs\.?\s?)?\s?\d)/gi;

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

function isSameCalendarDate(aKey: string, bKey: string): boolean {
  if (aKey === bKey) return true;
  const [aYear, aMonth, aDay] = aKey.split("-");
  const [bYear, bMonth, bDay] = bKey.split("-");
  if (!aMonth || !aDay || !bMonth || !bDay) return false;
  // Treat yearless "April 2" (XXXX-04-02) and year-qualified "April 2, 2027" (2027-04-02) as the same date
  if (aMonth === bMonth && aDay === bDay && (aYear === "XXXX" || bYear === "XXXX")) {
    return true;
  }
  return false;
}

function getMonthDayKey(canonicalKey: string): string {
  const parts = canonicalKey.split("-");
  return parts.length === 3 ? `${parts[1]}-${parts[2]}` : canonicalKey;
}

function extractSameTurnDeadlineDates(
  text: string,
  blockedRanges: readonly { start: number; end: number }[],
): ExtractedDateMention[] {
  const activeCandidates: Array<ExtractedDateMention & { locked: boolean }> = [];
  const cancelledMonthDays = new Set<string>();
  const lockedMonthDays = new Set<string>();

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

    const canonicalKey = canonicalizeDateMatch(match.groups);
    if (!canonicalKey) {
      continue;
    }
    const mdKey = getMonthDayKey(canonicalKey);

    // Do NOT treat explicitly negated/superseded dates (e.g., "(ignore Feb 20)", "scrap July 12") as active conflicting deadlines
    if (isNegatedOrSupersededMention(text, startOffset, endOffset)) {
      cancelledMonthDays.add(mdKey);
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

    const prefixWindow = text.slice(Math.max(0, startOffset - 28), startOffset);
    const isLocked =
      EXPLICIT_LOCK_PREFIX_PATTERN.test(prefixWindow) ||
      DOUBLE_NEGATION_KEEP_PREFIX_PATTERN.test(prefixWindow);
    if (isLocked) {
      lockedMonthDays.add(mdKey);
    }

    const existingIdx = activeCandidates.findIndex((existing) =>
      isSameCalendarDate(existing.canonicalKey, canonicalKey),
    );
    if (existingIdx !== -1) {
      const existing = activeCandidates[existingIdx]!;
      // Upgrade yearless entry ("April 2") to the more specific year-qualified entry ("April 2, 2027")
      if (existing.canonicalKey.startsWith("XXXX-") && !canonicalKey.startsWith("XXXX-")) {
        activeCandidates[existingIdx] = {
          raw,
          canonicalKey,
          startOffset,
          endOffset,
          locked: existing.locked || isLocked,
        };
      } else if (isLocked) {
        activeCandidates[existingIdx] = { ...existing, locked: true };
      }
      continue;
    }

    activeCandidates.push({
      raw,
      canonicalKey,
      startOffset,
      endOffset,
      locked: isLocked,
    });
  }

  // If a date was explicitly scrapped/cancelled elsewhere in the same turn (e.g., "July 12 2027 ... scrap July 12")
  // and was NOT explicitly re-locked (e.g., "DO NOT scrap April 2, lock April 2, 2027"), drop its earlier mention too.
  return activeCandidates
    .filter((candidate) => {
      const mdKey = getMonthDayKey(candidate.canonicalKey);
      if (cancelledMonthDays.has(mdKey) && !lockedMonthDays.has(mdKey)) {
        return false;
      }
      return true;
    })
    .map(({ raw, canonicalKey, startOffset, endOffset }) => ({
      raw,
      canonicalKey,
      startOffset,
      endOffset,
    }));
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
  const forwardedTail = findForwardedEmailTailRange(latestTurn.rawText);
  if (forwardedTail) {
    blockedRanges.push(forwardedTail);
  }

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

// ---------------------------------------------------------------------------
// Cross-Turn Exclusion-vs-Requirement Reversal Guard
// ---------------------------------------------------------------------------

interface SemanticConceptBucket {
  readonly id: string;
  readonly label: string;
  readonly pattern: RegExp;
}

const EXCLUSION_REVERSAL_BUCKETS: readonly SemanticConceptBucket[] = [
  {
    id: "online_payments",
    label: "online payments / checkout",
    pattern:
      /\b(?:online\s+payments?|payments?|razorpay|stripe|paypal|checkout|pay\s+(?:online|consultation|fees?|via)|payment\s+gateway|billing)\b/i,
  },
  {
    id: "user_login",
    label: "user login / accounts",
    pattern:
      /\b(?:user\s+login|login\s+accounts?|patient\s+portal|member\s+login|log\s*in|sign\s*in|user\s+accounts?|authentication|login)\b/i,
  },
  {
    id: "mobile_app",
    label: "mobile app",
    pattern: /\b(?:mobile\s+app|ios\s+app|android\s+app|native\s+app)\b/i,
  },
  {
    id: "blog_cms",
    label: "blog / CMS",
    pattern: /\b(?:blog(?:\s+cms)?|articles?\s+section)\b/i,
  },
  {
    id: "subscription_billing",
    label: "subscription billing",
    pattern: /\b(?:subscription\s+billing|recurring\s+(?:billing|subscriptions?)|subscriptions?)\b/i,
  },
];

const REVERSAL_GENERIC_WORDS = new Set([
  "phase",
  "scope",
  "feature",
  "system",
  "website",
  "site",
  "portal",
  "clinic",
  "client",
  "user",
  "users",
  "patient",
  "patients",
  "online",
  "page",
  "pages",
  "need",
  "needs",
  "must",
  "strictly",
  "updated",
  "requirement",
  "build",
  "include",
  "with",
  "from",
  "their",
  "into",
]);

function extractDistinctiveTokens(text: string): Set<string> {
  const key = normalizeExclusionKey(text);
  const tokens = key.match(/\p{L}{4,}/gu) ?? [];
  return new Set(
    tokens
      .map((t) => t.toLowerCase())
      .filter((t) => !REVERSAL_GENERIC_WORDS.has(t)),
  );
}

function findMatchingExclusionReversal(
  excludedItem: EvidenceItem,
  confirmedItem: EvidenceItem,
): string | null {
  const exclSurface = `${excludedItem.title} ${excludedItem.sourceQuote ?? ""} ${excludedItem.summary}`;
  const confSurface = `${confirmedItem.title} ${confirmedItem.sourceQuote ?? ""} ${confirmedItem.summary}`;

  for (const bucket of EXCLUSION_REVERSAL_BUCKETS) {
    if (bucket.pattern.test(exclSurface) && bucket.pattern.test(confSurface)) {
      return bucket.label;
    }
  }

  const exclTokens = extractDistinctiveTokens(exclSurface);
  const confTokens = extractDistinctiveTokens(confSurface);
  if (exclTokens.size === 0 || confTokens.size === 0) return null;

  const shared: string[] = [];
  for (const token of exclTokens) {
    if (confTokens.has(token)) {
      shared.push(token);
    }
  }
  if (shared.length >= 2) {
    return shared.slice(0, 2).join(" ");
  }
  return null;
}

export interface CrossTurnExclusionConflictResult {
  items: EvidenceItem[];
  draftBrief: DraftBrief;
  checklist: ChecklistItem[];
  questions: ClientQuestion[];
}

/**
 * Detects direct cross-turn reversals where Turn N confirms/requires a feature
 * that an earlier turn explicitly excluded (e.g., Turn 1 "Strictly NO online
 * payments and NO user login accounts" vs. Turn 2 "patients must log in and
 * pay via Razorpay online checkout"). Converts the contradicting confirmation
 * to a Tier-1 `conflict`, removes the conflicted topic from `outOfScopeExclusions`
 * and confirmed `checklist` so it never appears simultaneously as both confirmed
 * and excluded, and ensures a high-priority clarifying question.
 */
export function applyCrossTurnExclusionConflictGuard(
  turns: readonly EvidenceTurn[],
  items: readonly EvidenceItem[],
  draftBrief: DraftBrief,
  checklist: readonly ChecklistItem[],
  questions: readonly ClientQuestion[],
): CrossTurnExclusionConflictResult {
  if (turns.length < 2) {
    return {
      items: items.map((i) => ({ ...i })),
      draftBrief: {
        ...draftBrief,
        confirmedConstraints: [...draftBrief.confirmedConstraints],
        outOfScopeExclusions: [...draftBrief.outOfScopeExclusions],
      },
      checklist: checklist.map((c) => ({ ...c })),
      questions: questions.map((q) => ({ ...q })),
    };
  }

  const earlierExclusions = items.filter(
    (item) =>
      item.status === "excluded" &&
      item.verifiedExactMatch &&
      !/\bsuperseded\b/i.test(
        `${item.title} ${item.summary} ${item.riskReason ?? ""}`,
      ),
  );

  if (earlierExclusions.length === 0) {
    return {
      items: items.map((i) => ({ ...i })),
      draftBrief: {
        ...draftBrief,
        confirmedConstraints: [...draftBrief.confirmedConstraints],
        outOfScopeExclusions: [...draftBrief.outOfScopeExclusions],
      },
      checklist: checklist.map((c) => ({ ...c })),
      questions: questions.map((q) => ({ ...q })),
    };
  }

  const conflictedConfirmedIds = new Map<
    string,
    { label: string; excludedItem: EvidenceItem }
  >();
  const conflictedExcludedIds = new Set<string>();
  const conflictedLabels = new Set<string>();
  const conflictedBuckets = new Set<SemanticConceptBucket>();
  const conflictedTokenSets: Set<string>[] = [];

  for (const conf of items) {
    if (conf.status !== "confirmed") continue;
    for (const excl of earlierExclusions) {
      if (excl.turnNumber >= conf.turnNumber) continue;
      const matchLabel = findMatchingExclusionReversal(excl, conf);
      if (matchLabel) {
        conflictedConfirmedIds.set(conf.id, {
          label: matchLabel,
          excludedItem: excl,
        });
        conflictedExcludedIds.add(excl.id);
        conflictedLabels.add(matchLabel);

        const combined = `${excl.title} ${excl.sourceQuote ?? ""} ${conf.title} ${conf.sourceQuote ?? ""}`;
        for (const bucket of EXCLUSION_REVERSAL_BUCKETS) {
          if (bucket.pattern.test(combined)) {
            conflictedBuckets.add(bucket);
          }
        }
        conflictedTokenSets.push(extractDistinctiveTokens(combined));
        break;
      }
    }
  }

  if (conflictedConfirmedIds.size === 0) {
    return {
      items: items.map((i) => ({ ...i })),
      draftBrief: {
        ...draftBrief,
        confirmedConstraints: [...draftBrief.confirmedConstraints],
        outOfScopeExclusions: [...draftBrief.outOfScopeExclusions],
      },
      checklist: checklist.map((c) => ({ ...c })),
      questions: questions.map((q) => ({ ...q })),
    };
  }

  const matchesConflictedTopic = (text: string): boolean => {
    for (const bucket of conflictedBuckets) {
      if (bucket.pattern.test(text)) return true;
    }
    const tokens = extractDistinctiveTokens(text);
    return conflictedTokenSets.some((set) => {
      let overlap = 0;
      for (const t of tokens) {
        if (set.has(t)) overlap += 1;
      }
      return overlap >= 2;
    });
  };

  // Convert conflicting Turn 2+ confirmations to Tier-1 conflicts and drop the contradicted Turn 1 exclusions
  // so the topic is never listed simultaneously as both confirmed AND out-of-scope.
  const nextItems: EvidenceItem[] = [];
  const conflictItemIds: string[] = [];

  for (const item of items) {
    if (conflictedExcludedIds.has(item.id)) {
      continue;
    }
    const conflictInfo = conflictedConfirmedIds.get(item.id);
    if (conflictInfo) {
      conflictItemIds.push(item.id);
      const exclQuote =
        conflictInfo.excludedItem.sourceQuote ?? conflictInfo.excludedItem.title;
      nextItems.push({
        ...item,
        status: "conflict",
        debtTier: 1,
        earsCriterion: null,
        entailmentVerdict: "partially_supported",
        summary: `Scope reversal conflict (${conflictInfo.label}): Turn ${conflictInfo.excludedItem.turnNumber} excluded "${exclQuote}", while Turn ${item.turnNumber} requires "${item.sourceQuote ?? item.title}".`,
        riskReason: `Direct scope contradiction: Turn ${conflictInfo.excludedItem.turnNumber} explicitly excluded ${conflictInfo.label} ("${exclQuote}"), but Turn ${item.turnNumber} adds it to Phase 1. Confirm revised scope and pricing before building.`,
      });
      continue;
    }
    nextItems.push({ ...item });
  }

  const nextExclusions = draftBrief.outOfScopeExclusions.filter(
    (entry) => !matchesConflictedTopic(entry),
  );
  const nextChecklist = checklist.filter(
    (entry) =>
      !(entry.status === "confirmed" && matchesConflictedTopic(entry.task)),
  );

  let nextQuestions = questions.map((q) => ({ ...q }));
  const topicSummary = Array.from(conflictedLabels).join(" and ");
  const hasReversalQuestion = nextQuestions.some(
    (q) =>
      q.resolvesItemIds.some((id) => conflictItemIds.includes(id)) ||
      /\b(?:reversal|excluded|conflict|contradict)\b/i.test(q.question),
  );

  if (!hasReversalQuestion && conflictItemIds.length > 0) {
    const reversalQ: ClientQuestion = {
      id: "q-scope-reversal",
      tier: "blocker",
      question: `Earlier you excluded ${topicSummary}, and your latest reply adds it into Phase 1. Should we expand Phase 1 scope (with updated timeline/budget) or keep it excluded?`,
      quickOptions: [
        `Include ${topicSummary} in Phase 1 (revised quote)`,
        `Keep ${topicSummary} out of Phase 1 (move to Phase 2)`,
        "Include only one of these in Phase 1",
      ],
      resolvesItemIds: conflictItemIds,
      whyItMatters:
        "Reversing an earlier out-of-scope boundary changes architecture, timeline, and fixed-price estimates.",
    };
    nextQuestions = [reversalQ, ...nextQuestions].slice(0, 5);
  }

  return {
    items: nextItems,
    draftBrief: {
      ...draftBrief,
      confirmedConstraints: [...draftBrief.confirmedConstraints],
      outOfScopeExclusions: nextExclusions,
    },
    checklist: nextChecklist,
    questions: nextQuestions,
  };
}

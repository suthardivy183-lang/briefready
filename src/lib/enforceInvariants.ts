import {
  hasConcreteCalendarDate,
  isSubjectlessExclusionFragment,
  stripBriefLabelPrefix,
} from "@/lib/citationVerifier";
import { calculateDecisionDebt } from "@/lib/decisionDebt";
import {
  TO_BE_CONFIRMED,
  type BriefAnalysisResponse,
  type ChecklistItem,
  type ClientQuestion,
  type DraftBrief,
  type EvidenceItem,
  type EvidenceTurn,
} from "@/types/brief";

export interface EnforceBriefInvariantsInput {
  items: readonly EvidenceItem[];
  draftBrief: DraftBrief;
  checklist: readonly ChecklistItem[];
  questions: readonly ClientQuestion[];
  turns?: readonly EvidenceTurn[];
}

export interface EnforceBriefInvariantsResult {
  items: EvidenceItem[];
  draftBrief: DraftBrief;
  checklist: ChecklistItem[];
  questions: ClientQuestion[];
  decisionDebt: BriefAnalysisResponse["decisionDebt"];
}

const VAGUE_OR_BLANK_VALUES = new Set<string>([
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
]);

function isBlankOrSentinel(value: string): boolean {
  return VAGUE_OR_BLANK_VALUES.has(
    value
      .trim()
      .toLowerCase()
      .replace(/[.!?]+$/g, ""),
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function capitalizeFirst(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Canonicalizes an Out-of-Scope exclusion for case-insensitive & near-duplicate
 * matching: lowercases, strips leading `no ` / `strictly no ` / `without ` /
 * `do not ...`, strips trailing `in phase 1` / `in phase 2` / `in your scope` /
 * `in scope`, and removes punctuation.
 */
export function normalizeExclusionForDedupe(raw: string): string {
  let s = raw.trim().toLowerCase();
  let prev = "";
  while (s !== prev) {
    prev = s;
    s = s
      .replace(
        /^(?:strictly\s+|definitely\s+|absolutely\s+)?(?:we\s+(?:do\s+not|don['’]t)\s+(?:need|want|include|require)|do\s+not(?:\s+(?:build|include|add|need|want))?|don['’]t(?:\s+(?:build|include|add|need|want))?|no\s+need\s+(?:for\s+)?|no|not|without|exclude|excluding|skip(?:\s+the)?|drop(?:\s+the)?|scratch(?:\s+the)?|cancel(?:\s+the)?|leave\s+out(?:\s+the)?|out\s+of\s+scope(?:\s*:)?)\s+/i,
        "",
      )
      .trim();
  }

  s = s
    .replace(
      /\b(?:strictly\s+)?(?:not\s+)?(?:needed|required|included|planned)?\s*(?:in|for)\s+(?:phase|v)\s*[12]\b/gi,
      "",
    )
    .replace(/\b(?:deferred\s+to|moved\s+to)\s+phase\s*2\b/gi, "")
    .replace(/\b(?:in|for|from)\s+(?:your|our|the|this|my)?\s*scope\b/gi, "")
    .replace(
      /\b(?:strictly\s+not|at\s+all|for\s+now|right\s+now|needed|required|included)\b/gi,
      "",
    )
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  return s;
}

function formatCleanedExclusionCandidate(raw: string): string {
  let cleaned = raw
    .trim()
    .replace(/^[-–—•*:\s]+/, "")
    .replace(/[.;,\s]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (/\bphase\s*2\b/i.test(cleaned)) {
    cleaned = cleaned
      .replace(/[,;—–\s]+(?:strictly\s+)?not\s+in\s+phase\s*1$/i, "")
      .trim();
  }
  return cleaned;
}

function isWholePhraseContained(longer: string, shorter: string): boolean {
  if (shorter.length < 4 || longer.length <= shorter.length) return false;
  const regex = new RegExp(`(?:^|\\s)${escapeRegex(shorter)}(?:\\s|$)`, "i");
  return regex.test(longer);
}

function scoreExclusionRepresentative(text: string): number {
  let score = 0;
  // Prefer clean noun phrases over imperative exclusion verbs ("drop the ...", "scratch the ...")
  if (/^(?:actually\s+)?(?:drop|scratch|cancel|skip|leave\s+out)\s+/i.test(text)) {
    score -= 25;
  }
  // Prefer entries without redundant leading negation ("NO " / "strictly no ")
  if (/^(?:strictly\s+)?(?:no|not|without)\s+/i.test(text)) score -= 18;
  // Prefer entries without noisy trailing "in your scope" / "in scope"
  if (/\b(?:in|for|from)\s+(?:your|our|the|my)?\s*scope\b/i.test(text)) {
    score -= 15;
  }
  // Prefer capitalized entries over all-lowercase duplicates
  if (/^[A-Z]/.test(text)) score += 6;
  // Penalize ALL-CAPS shouting prefixes
  if (/^(?:STRICTLY\s+)?NO\s+/.test(text)) score -= 8;
  // Slightly prefer concise, crisp labels
  score -= text.length * 0.08;
  return score;
}

/**
 * Invariant 1: Final case-insensitive & near-duplicate deduplication for
 * `draftBrief.outOfScopeExclusions` after all Turn 2+ / human-edit merges.
 */
export function deduplicateExclusionsFinal(
  rawExclusions: readonly string[],
): string[] {
  interface ExclusionGroup {
    canonicalKey: string;
    hasCommaList: boolean;
    members: string[];
  }

  const groups: ExclusionGroup[] = [];

  for (const raw of rawExclusions) {
    if (isBlankOrSentinel(raw)) continue;
    if (isSubjectlessExclusionFragment(raw)) continue;
    const key = normalizeExclusionForDedupe(raw);
    if (!key) continue;

    const display = formatCleanedExclusionCandidate(raw);
    const hasCommaList = display.includes(",");

    const matchingGroup = groups.find((group) => {
      if (group.canonicalKey === key) return true;
      // Avoid merging multi-item comma bundles into single-item exclusions
      if (group.hasCommaList || hasCommaList) return false;
      return (
        isWholePhraseContained(group.canonicalKey, key) ||
        isWholePhraseContained(key, group.canonicalKey)
      );
    });

    if (matchingGroup) {
      matchingGroup.members.push(display);
      // Keep the tighter canonical core for subsequent near-duplicate checks
      if (key.length < matchingGroup.canonicalKey.length) {
        matchingGroup.canonicalKey = key;
      }
    } else {
      groups.push({
        canonicalKey: key,
        hasCommaList,
        members: [display],
      });
    }
  }

  return groups.map((group) => {
    if (group.members.length === 1) {
      return group.members[0]!;
    }
    const sorted = [...group.members].sort(
      (a, b) =>
        scoreExclusionRepresentative(b) - scoreExclusionRepresentative(a),
    );
    const winner = sorted[0]!;
    // Strip noisy trailing "in your scope" / "in scope" on colliding duplicates & ensure clean leading cap
    const cleanedWinner = winner
      .replace(/\s+\b(?:in|for|from)\s+(?:your|our|the|my)?\s*scope\b$/i, "")
      .trim();
    return capitalizeFirst(cleanedWinner || winner);
  });
}

// ---------------------------------------------------------------------------
// Invariant 2: Clean `draftBrief.confirmedConstraints`
// ---------------------------------------------------------------------------

const CALENDAR_DATE_TOKEN_PATTERN =
  /\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s*\d{4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/gi;

const NON_DEADLINE_MILESTONE_PATTERN =
  /\b(?:copy|photos?|assets?|logos?|images?|text|content|footage|brand\s+colors?|payment|invoice|deposit|shoot|kickoff|draft|wireframes?)\b/i;

const EXCLUSION_PREFIX_IN_CONSTRAINT_PATTERN =
  /^(?:strictly\s+)?(?:no|without)\s+|^(?:do\s+not|don['’]t)\s+(?:build|include|add|need|want)\s+/i;

const UNACHIEVABLE_SLA_CONSTRAINT_PATTERN =
  /^(?:guarantee\s+|ensure\s+|must\s+have\s+)?(?:zero\s+(?:downtime|bugs?|errors?|defects?|latency)|no\s+downtime|bug-?free|completely\s+secure|100%\s+(?:uptime|bug-?free|secure))(?:\s+sla|\s+guarantee)?$/i;

const CONSTRAINT_STOPWORDS = new Set<string>([
  "the",
  "a",
  "an",
  "and",
  "or",
  "to",
  "of",
  "in",
  "on",
  "at",
  "for",
  "with",
  "by",
  "from",
  "as",
  "be",
  "is",
  "are",
  "was",
  "were",
  "must",
  "should",
  "will",
  "shall",
  "need",
  "needs",
  "required",
  "all",
  "our",
  "my",
  "your",
  "this",
  "that",
  "it",
  "only",
  "also",
  "both",
]);

function extractDateTokensNormalized(text: string): string[] {
  const matches = text.match(CALENDAR_DATE_TOKEN_PATTERN) ?? [];
  return matches.map((m) => m.toLowerCase().replace(/[,.\s]+/g, " ").trim());
}

function mentionsStaleDifferentDate(
  constraint: string,
  targetDeadline: string,
): boolean {
  if (
    !targetDeadline ||
    targetDeadline === TO_BE_CONFIRMED ||
    !hasConcreteCalendarDate(targetDeadline)
  ) {
    return false;
  }
  // Preserve legitimate content/asset/payment milestone dates (e.g. "Rohan will send photos by Feb 12, 2027")
  if (NON_DEADLINE_MILESTONE_PATTERN.test(constraint)) {
    return false;
  }
  const constraintDates = extractDateTokensNormalized(constraint);
  if (constraintDates.length === 0) {
    return false;
  }
  const activeDates = extractDateTokensNormalized(targetDeadline);
  if (activeDates.length === 0) {
    return false;
  }
  return !constraintDates.some((cd) =>
    activeDates.some((ad) => ad.includes(cd) || cd.includes(ad)),
  );
}

function extractMeaningfulConstraintTokens(text: string): Set<string> {
  const rawTokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const filtered = rawTokens.filter(
    (token) => token.length >= 2 && !CONSTRAINT_STOPWORDS.has(token),
  );
  return new Set(filtered.length > 0 ? filtered : rawTokens);
}

function isTokenSubset(
  subset: ReadonlySet<string>,
  superset: ReadonlySet<string>,
): boolean {
  if (subset.size === 0 || subset.size > superset.size) return false;
  for (const token of subset) {
    if (!superset.has(token)) return false;
  }
  return true;
}

/**
 * Invariant 2: Cleans `draftBrief.confirmedConstraints`:
 * - Purges stale deadlines that contradict a confirmed concrete `targetDeadline`
 * - Strips exclusions (`NO ...`, `Strictly no ...`, or matching `outOfScopeExclusions`)
 * - Drops redundant subsumed rows (e.g., `"Support UPI"` & `"Support COD"` when
 *   `"Must support UPI and COD"` already exists)
 */
export function cleanConfirmedConstraintsFinal(
  constraints: readonly string[],
  targetDeadline: string,
  exclusions: readonly string[],
): string[] {
  const exclusionKeys = exclusions
    .map((ex) => normalizeExclusionForDedupe(ex))
    .filter((key) => key.length >= 3);

  const filtered: string[] = [];

  for (const raw of constraints) {
    const cleaned = stripBriefLabelPrefix(raw).trim();
    if (isBlankOrSentinel(cleaned)) continue;

    // 1. Purge stale deadlines conflicting with confirmed targetDeadline
    if (mentionsStaleDifferentDate(cleaned, targetDeadline)) {
      continue;
    }

    // 2. Strip exclusions (leading "NO " / "Strictly no " / "without " OR matches Out of Scope)
    //    and unachievable absolute SLAs ("Zero downtime", "Zero bugs", "100% uptime")
    if (
      EXCLUSION_PREFIX_IN_CONSTRAINT_PATTERN.test(cleaned) ||
      UNACHIEVABLE_SLA_CONSTRAINT_PATTERN.test(cleaned)
    ) {
      continue;
    }
    const asExclusionKey = normalizeExclusionForDedupe(cleaned);
    if (
      asExclusionKey.length >= 3 &&
      exclusionKeys.some(
        (exKey) =>
          exKey === asExclusionKey ||
          isWholePhraseContained(exKey, asExclusionKey) ||
          isWholePhraseContained(asExclusionKey, exKey),
      )
    ) {
      continue;
    }

    filtered.push(cleaned);
  }

  // 3. Deduplicate exact & subsumed rows (e.g. "Support UPI" + "Support COD" subsumed by "Must support UPI and COD")
  const entries = filtered.map((text, index) => ({
    text,
    index,
    tokens: extractMeaningfulConstraintTokens(text),
  }));

  const dropped = new Set<number>();

  for (let i = 0; i < entries.length; i += 1) {
    const current = entries[i]!;
    if (dropped.has(i)) continue;

    for (let j = 0; j < entries.length; j += 1) {
      if (i === j || dropped.has(j)) continue;
      const other = entries[j]!;

      if (!isTokenSubset(current.tokens, other.tokens)) {
        continue;
      }

      if (current.tokens.size < other.tokens.size) {
        // Strictly subsumed by a richer constraint (e.g. "Support UPI" ⊂ "Must support UPI and COD")
        dropped.add(i);
        break;
      }

      // Identical meaningful token set: keep the better-formatted / slightly more descriptive entry
      const currentBetter =
        current.text.length > other.text.length ||
        (current.text.length === other.text.length &&
          (/^[A-Z]/.test(current.text) && !/^[A-Z]/.test(other.text)
            ? true
            : current.index < other.index));
      if (!currentBetter) {
        dropped.add(i);
        break;
      }
    }
  }

  return entries
    .filter((_, idx) => !dropped.has(idx))
    .map((entry) => entry.text);
}

// ---------------------------------------------------------------------------
// Invariant 3: Auto-Retire Aesthetic Smells Once Visual Direction Is Confirmed
// ---------------------------------------------------------------------------

const CONFIRMED_VISUAL_DIRECTION_PATTERN =
  /(?:(?:like|follow|similar\s+to|inspired\s+by|reference(?:\s+(?:urls?|sites?|websites?|links?))?)\s*[:\-]?\s*(?:https?:\/\/\S+|[a-z0-9-]+\.[a-z]{2,})|\b[a-z0-9-]+\.(?:com|app|io|co|in|dev|design|org|ai|net)\s+(?:dark|light|theme|typography|style|design|look|ui|layout)|\breference\s+(?:urls?|sites?|websites?|links?)|\bbrand\s+(?:kit|guidelines?|colou?rs?|palette|branding|identity|book)|\bfigma\s+(?:brand(?:\s+kit)?|file|files|designs?|ui|kit|mockups?|prototype)|\bcolou?r\s+palette|\btypography\b|\bstyle\s+guide\b|\b(?:dark|light)\s+(?:mode|theme|typography|ui|palette)|\bvisual\s+(?:style|direction|design|feel|theme)|\bdesign\s+(?:style|direction|theme|system|kit|tokens?)|\b(?:editorial|vibrant|energetic|bright|warm|dark|light|bold|neutral|minimal|minimalist|clean|monochrome|pastel|modern)\s+(?:light\s+|dark\s+|color\s+|visual\s+|energetic\s+|teal\s+)?(?:theme|palette|branding|aesthetic|look|direction)|\bpropose\s+\d+\s+visual\s+directions)/i;

const AESTHETIC_SMELL_WORDS = new Set<string>([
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
  "aesthetic",
  "sleek and modern",
  "clean and modern",
  "modern and clean",
  "modern and simple",
  "simple and modern",
]);

const AESTHETIC_SMELL_KEYWORD_PATTERN =
  /\b(?:sleek|modern|clean|simple|minimal|minimalist|luxury|elegant|high-end|eye-catching|world-class|nice|professional|premium|aesthetic|visual\s+(?:style|feel|direction)|design\s+style|look\s+and\s+feel)\b/i;

const VISUAL_STYLE_QUESTION_PATTERN =
  /\b(?:reference\s+(?:websites?|urls?|examples?)|brand\s+guidelines?|visual\s+(?:feel|style|direction|theme)|design\s+(?:style|direction|aesthetic)|aesthetic)\b/i;

function isConfirmedVisualDirectionItem(item: EvidenceItem): boolean {
  if (item.status !== "confirmed") return false;
  const combined = `${item.title} ${item.summary} ${item.sourceQuote ?? ""}`;
  return CONFIRMED_VISUAL_DIRECTION_PATTERN.test(combined);
}

function isAestheticUnclearItem(item: EvidenceItem): boolean {
  if (item.status !== "unclear") return false;
  const quoteLower = item.sourceQuote?.trim().toLowerCase() ?? "";
  if (quoteLower && AESTHETIC_SMELL_WORDS.has(quoteLower)) {
    return true;
  }
  const combined = `${item.title} ${item.summary} ${item.sourceQuote ?? ""}`;
  if (item.debtTier === 3 && AESTHETIC_SMELL_KEYWORD_PATTERN.test(combined)) {
    return true;
  }
  if (
    /\b(?:design\s+style|visual\s+style|visual\s+feel|aesthetic|look\s+and\s+feel|subjective\s+requirement)\b/i.test(
      item.title,
    ) &&
    AESTHETIC_SMELL_KEYWORD_PATTERN.test(combined)
  ) {
    return true;
  }
  return false;
}

/**
 * Invariant 3: Automatically retires older `unclear` aesthetic smells
 * (`sleek`, `modern`, `clean`, `Sleek and modern design style`) and drops
 * redundant visual-style follow-up questions once a `confirmed` visual
 * direction / brand reference exists.
 */
export function retireConfirmedAestheticSmells(
  items: readonly EvidenceItem[],
  questions: readonly ClientQuestion[],
  confirmedConstraints: readonly string[] = [],
): {
  items: EvidenceItem[];
  questions: ClientQuestion[];
  retiredIds: string[];
} {
  let maxConfirmedVisualTurn = -1;
  for (const item of items) {
    if (isConfirmedVisualDirectionItem(item)) {
      maxConfirmedVisualTurn = Math.max(
        maxConfirmedVisualTurn,
        item.turnNumber,
      );
    }
  }

  // Fallback check if Pass A placed the confirmed reference/theme in confirmedConstraints
  if (
    maxConfirmedVisualTurn === -1 &&
    confirmedConstraints.some((c) => CONFIRMED_VISUAL_DIRECTION_PATTERN.test(c))
  ) {
    maxConfirmedVisualTurn = items.reduce(
      (max, item) => Math.max(max, item.turnNumber),
      1,
    );
  }

  if (maxConfirmedVisualTurn === -1) {
    return {
      items: items.map((item) => ({ ...item })),
      questions: questions.map((q) => ({ ...q })),
      retiredIds: [],
    };
  }

  const retiredIds: string[] = [];
  const nextItems = items
    .filter((item) => {
      if (
        isAestheticUnclearItem(item) &&
        item.turnNumber <= maxConfirmedVisualTurn
      ) {
        retiredIds.push(item.id);
        return false;
      }
      return true;
    })
    .map((item) => ({ ...item }));

  const hasRemainingAestheticUnclear = nextItems.some((item) =>
    isAestheticUnclearItem(item),
  );
  const activeUnresolvedIds = new Set(
    nextItems
      .filter(
        (item) =>
          item.status === "missing" ||
          item.status === "unclear" ||
          item.status === "conflict" ||
          item.status === "unverified",
      )
      .map((item) => item.id),
  );

  const nextQuestions = questions
    .filter((q) => {
      if (
        !hasRemainingAestheticUnclear &&
        (q.id === "q-design" || VISUAL_STYLE_QUESTION_PATTERN.test(q.question))
      ) {
        return false;
      }
      if (
        q.resolvesItemIds.length > 0 &&
        !q.resolvesItemIds.some((id) => activeUnresolvedIds.has(id))
      ) {
        return false;
      }
      return true;
    })
    .map((q) => ({ ...q }));

  return {
    items: nextItems,
    questions: nextQuestions,
    retiredIds,
  };
}

// ---------------------------------------------------------------------------
// Invariant 4: Keep Deliverables Checklist Actionable
// ---------------------------------------------------------------------------

const NON_DELIVERABLE_META_TASK_PATTERN =
  /^(?:(?:confirm|define|agree\s+on|clarify|set|lock|finalize|verify|establish|align\s+on)\s+)?(?:(?:the\s+|a\s+|an\s+|explicit\s+|final\s+|approved\s+|target\s+)?(?:budget(?:\s+(?:range|constraint|cap|limit|approval))?|pricing(?:\s+range)?|project\s+cost|target\s+(?:launch\s+|delivery\s+)?(?:date|deadline|timeline)|launch\s+(?:date|deadline|timeline)|delivery\s+(?:date|deadline|timeline)|deadline|timeline|definition\s+of\s+done|acceptance\s+criteria|sign-?off\s+criteria|launch\s+criteria|handoff\s+criteria|completion\s+criteria))(?:\s+(?:with\s+client|before\s+[^:]+))?(?:\s*:.*)?$/i;

function rewriteConfirmPrefix(task: string): string {
  const trimmed = task.trim();
  if (!/^confirm\s+/i.test(trimmed)) {
    return trimmed;
  }
  const rest = trimmed.replace(/^confirm\s+/i, "").trim();
  if (!rest) return trimmed;
  if (/^who\s+supplies\b/i.test(rest)) {
    return `Assign ${rest}`;
  }
  if (/^(?:exact\s+)?(?:page\s+count|deliverable\s+scope|scope)\b/i.test(rest)) {
    return `Finalize ${rest}`;
  }
  return `Finalize ${rest}`;
}

/**
 * Invariant 4: Keeps the Deliverables Checklist actionable by excluding
 * non-deliverable meta-items (budget, timeline, definition of done) and
 * avoiding passive `"Confirm ..."` prefixes while preserving all human-added items.
 */
export function cleanDeliverablesChecklistFinal(
  checklist: readonly ChecklistItem[],
): ChecklistItem[] {
  const result: ChecklistItem[] = [];
  const indexByNormalizedTask = new Map<string, number>();

  for (const entry of checklist) {
    // Always preserve human-added checklist items verbatim
    if (entry.source === "human" || entry.id.startsWith("chk-custom-")) {
      const key = entry.task.trim().toLowerCase();
      if (!indexByNormalizedTask.has(key)) {
        indexByNormalizedTask.set(key, result.length);
        result.push({ ...entry });
      }
      continue;
    }

    const rawTask = entry.task.trim();
    if (!rawTask) continue;

    if (NON_DELIVERABLE_META_TASK_PATTERN.test(rawTask)) {
      continue;
    }

    const actionableTask = rewriteConfirmPrefix(rawTask);
    const key = actionableTask.toLowerCase();
    const existingIdx = indexByNormalizedTask.get(key);
    if (existingIdx !== undefined) {
      if (entry.done && !result[existingIdx]!.done) {
        result[existingIdx] = { ...result[existingIdx]!, done: true };
      }
      continue;
    }

    indexByNormalizedTask.set(key, result.length);
    result.push({
      ...entry,
      task: actionableTask,
    });
  }

  return result;
}

// ---------------------------------------------------------------------------
// Invariant 5: Promote Explicit Phase-1 Exclusions on Conditional Features
//              + Retire Quote-ASAP & Preserve INR Context on Budget Options
// ---------------------------------------------------------------------------

const EXPLICIT_PHASE1_EXCLUSION_PATTERN =
  /\b(?:strictly\s+not\s+in\s+(?:phase\s*1|v1)|not\s+in\s+(?:phase\s*1|v1)|exclude(?:d)?\s+from\s+(?:phase\s*1|v1)|out\s+of\s+scope\s+(?:for|in)\s+(?:phase\s*1|v1))\b/i;

const CONDITIONAL_PHASE2_SIGNAL_PATTERN =
  /\b(?:maybe|later|phase\s*2|only\s+if|if\s+we|if\s+possible|escape\s+clause|weak\s+imperative|tentative)\b/i;

function getSentenceAroundOffsets(
  text: string,
  startOffset: number,
  endOffset: number,
): string {
  const before = text.slice(0, Math.max(0, startOffset));
  const after = text.slice(Math.max(0, endOffset));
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
    nextBreaks.length > 0 ? endOffset + Math.min(...nextBreaks) : text.length;
  return text.slice(prevBreak + 1, sentenceEnd).trim();
}

function extractCleanConditionalExclusionSubject(
  item: EvidenceItem,
  enclosingSentence: string,
): string | null {
  const candidateTitle = item.title
    .replace(
      /^(?:ambiguous\s+escape\s+clause|weak\s+imperative|conditional\s+feature|optional\s+feature|future\s+feature)\s*(?:\([^)]+\))?\s*:?\s*/i,
      "",
    )
    .trim();

  if (
    candidateTitle.length >= 3 &&
    !/^(?:maybe|later|only\s+if|phase\s*2|escape\s+clause)$/i.test(candidateTitle) &&
    !isSubjectlessExclusionFragment(candidateTitle)
  ) {
    return `${candidateTitle} (Phase 2 only)`;
  }

  // Fallback: extract subject from the sentence before "later" / "in Phase 2" / "ONLY IF" / comma
  const subjectMatch = enclosingSentence.match(
    /(?:maybe\s+)?(?:add|build|include|integrate)?\s*(?:an?\s+)?([^.,;!?]+?)(?:\s+(?:later|in\s+phase\s*2|only\s+if|strictly\s+not\s+in\s+phase\s*1))/i,
  );
  const rawSubject = subjectMatch?.[1]?.trim() ?? "";
  if (rawSubject.length >= 3 && !isSubjectlessExclusionFragment(rawSubject)) {
    return `${capitalizeFirst(rawSubject)} (Phase 2 only)`;
  }
  return null;
}

/**
 * When a sentence pairs a conditional/Phase-2 feature ("maybe", "later", "Phase 2")
 * with an explicit Phase-1 exclusion ("strictly NOT in Phase 1", "not in v1",
 * "exclude from Phase 1"), promotes the item from `unclear` -> `excluded`,
 * records the clean feature subject in `outOfScopeExclusions`, and drops any
 * redundant Phase-2 inclusion question.
 */
export function promoteExplicitPhase1Exclusions(
  items: readonly EvidenceItem[],
  exclusions: readonly string[],
  questions: readonly ClientQuestion[],
  turns: readonly EvidenceTurn[] = [],
): {
  items: EvidenceItem[];
  exclusions: string[];
  questions: ClientQuestion[];
} {
  if (turns.length === 0) {
    return {
      items: items.map((i) => ({ ...i })),
      exclusions: [...exclusions],
      questions: questions.map((q) => ({ ...q })),
    };
  }

  const turnByNumber = new Map(turns.map((t) => [t.turnNumber, t.rawText]));
  const addedExclusions: string[] = [];
  const promotedIds = new Set<string>();
  const promotedSubjectTokens = new Set<string>();

  const nextItems = items.map((item) => {
    if (
      item.status !== "unclear" ||
      item.startOffset === null ||
      item.endOffset === null
    ) {
      return { ...item };
    }

    const turnText = turnByNumber.get(item.turnNumber) ?? "";
    if (!turnText) return { ...item };

    const sentence = getSentenceAroundOffsets(
      turnText,
      item.startOffset,
      item.endOffset,
    );
    if (!EXPLICIT_PHASE1_EXCLUSION_PATTERN.test(sentence)) {
      return { ...item };
    }

    const metaText = `${item.title} ${item.summary} ${item.sourceQuote ?? ""} ${sentence}`;
    if (!CONDITIONAL_PHASE2_SIGNAL_PATTERN.test(metaText)) {
      return { ...item };
    }

    promotedIds.add(item.id);
    const subject = extractCleanConditionalExclusionSubject(item, sentence);
    if (subject) {
      addedExclusions.push(subject);
      for (const token of normalizeExclusionForDedupe(subject).split(/\s+/)) {
        if (token.length >= 4) promotedSubjectTokens.add(token);
      }
    }

    return {
      ...item,
      status: "excluded" as const,
      debtTier: null,
      earsCriterion: null,
      riskReason: null,
    };
  });

  // Also drop any remaining "maybe" / escape-clause Tier-2 blocker in the SAME explicitly-excluded sentence
  const finalItems = nextItems.filter((item) => {
    if (
      item.status === "unclear" &&
      item.startOffset !== null &&
      item.endOffset !== null
    ) {
      const turnText = turnByNumber.get(item.turnNumber) ?? "";
      if (turnText) {
        const sentence = getSentenceAroundOffsets(
          turnText,
          item.startOffset,
          item.endOffset,
        );
        if (
          EXPLICIT_PHASE1_EXCLUSION_PATTERN.test(sentence) &&
          CONDITIONAL_PHASE2_SIGNAL_PATTERN.test(
            `${item.title} ${item.sourceQuote ?? ""}`,
          )
        ) {
          promotedIds.add(item.id);
          return false;
        }
      }
    }
    return true;
  });

  // Fallback sentence scan: if a turn contains an explicit Phase-1 exclusion on a conditional
  // Phase-2 feature (e.g., "Maybe add an AI voice receptionist later in Phase 2 ..., strictly NOT in Phase 1")
  // and neither items nor exclusions captured its subject, synthesize a verbatim-anchored excluded item.
  const currentBriefExclusionsText = [...exclusions, ...addedExclusions]
    .join(" ")
    .toLowerCase();

  for (const turn of turns) {
    const sentenceRegex = /[^.!?\n]+[.!?]?/g;
    for (const match of turn.rawText.matchAll(sentenceRegex)) {
      if (match.index === undefined) continue;
      const rawSentence = match[0];
      const leadingWs = rawSentence.length - rawSentence.trimStart().length;
      const trimmedSentence = rawSentence.trim();
      if (
        trimmedSentence.length < 10 ||
        !EXPLICIT_PHASE1_EXCLUSION_PATTERN.test(trimmedSentence) ||
        !CONDITIONAL_PHASE2_SIGNAL_PATTERN.test(trimmedSentence)
      ) {
        continue;
      }

      const syntheticSubject = extractCleanConditionalExclusionSubject(
        {
          id: "tmp",
          title: "Conditional feature",
          category: "feature",
          status: "unclear",
          turnNumber: turn.turnNumber,
          summary: trimmedSentence,
          sourceQuote: trimmedSentence,
          startOffset: match.index + leadingWs,
          endOffset: match.index + leadingWs + trimmedSentence.length,
          verifiedExactMatch: true,
          entailmentVerdict: "supported",
          isImplicit: false,
          riskReason: null,
          debtTier: null,
          earsCriterion: null,
        },
        trimmedSentence,
      );
      if (!syntheticSubject) continue;

      const subjectKey = normalizeExclusionForDedupe(syntheticSubject);
      if (!subjectKey || currentBriefExclusionsText.includes(subjectKey)) {
        continue;
      }

      const startOffset = match.index + leadingWs;
      const endOffset = startOffset + trimmedSentence.length;
      addedExclusions.push(syntheticSubject);
      for (const token of subjectKey.split(/\s+/)) {
        if (token.length >= 4) promotedSubjectTokens.add(token);
      }

      const hasExcludedCoveringSentence = finalItems.some(
        (i) =>
          i.status === "excluded" &&
          i.turnNumber === turn.turnNumber &&
          i.startOffset !== null &&
          i.endOffset !== null &&
          i.startOffset >= startOffset &&
          i.endOffset <= endOffset,
      );
      if (!hasExcludedCoveringSentence) {
        const synthId = `phase1-excl-${turn.turnNumber}-${startOffset}`;
        promotedIds.add(synthId);
        finalItems.push({
          id: synthId,
          title: syntheticSubject.replace(/\s*\(Phase 2 only\)$/i, ""),
          category: "scope",
          status: "excluded",
          turnNumber: turn.turnNumber,
          summary: syntheticSubject,
          sourceQuote: trimmedSentence,
          startOffset,
          endOffset,
          verifiedExactMatch: true,
          entailmentVerdict: "supported",
          isImplicit: false,
          riskReason: null,
          debtTier: null,
          earsCriterion: null,
        });
      }
    }
  }

  if (promotedIds.size === 0 && addedExclusions.length === 0) {
    return {
      items: finalItems,
      exclusions: [...exclusions],
      questions: questions.map((q) => ({ ...q })),
    };
  }

  const nextQuestions = questions
    .filter((q) => {
      if (
        q.resolvesItemIds.length > 0 &&
        q.resolvesItemIds.every((id) => promotedIds.has(id))
      ) {
        return false;
      }
      if (promotedSubjectTokens.size > 0) {
        const qWords = new Set(
          (q.question.toLowerCase().match(/\p{L}{4,}/gu) ?? []),
        );
        let overlap = 0;
        for (const token of promotedSubjectTokens) {
          if (qWords.has(token)) overlap += 1;
        }
        if (
          overlap >= Math.min(2, promotedSubjectTokens.size) &&
          /\bphase\s*2\b|\bexclude\b|\blater\b|\bseparate\b/i.test(q.question)
        ) {
          return false;
        }
      }
      return true;
    })
    .map((q) => ({ ...q }));

  return {
    items: finalItems,
    exclusions: [...exclusions, ...addedExclusions],
    questions: nextQuestions,
  };
}

const QUOTE_ASAP_CONTEXT_PATTERN =
  /\b(?:quote|estimate|proposal|pricing|price|reply|revert|respond|get\s+back)\s+(?:us\s+|me\s+)?(?:asap|soon|quickly)\b/i;

function retireQuoteAsapItems(
  items: readonly EvidenceItem[],
  turns: readonly EvidenceTurn[] = [],
): EvidenceItem[] {
  const turnByNumber = new Map(turns.map((t) => [t.turnNumber, t.rawText]));
  const hasTimelineConflict = items.some(
    (i) => i.category === "timeline" && i.status === "conflict",
  );
  const hasConfirmedCalendar =
    !hasTimelineConflict &&
    items.some(
      (i) =>
        i.category === "timeline" &&
        i.status === "confirmed" &&
        hasConcreteCalendarDate(`${i.sourceQuote ?? ""} ${i.summary}`),
    );

  return items.filter((item) => {
    if (item.status !== "unclear") return true;
    const quoteLower = item.sourceQuote?.trim().toLowerCase() ?? "";
    if (!/\basap\b/i.test(quoteLower)) return true;

    if (QUOTE_ASAP_CONTEXT_PATTERN.test(quoteLower)) {
      return false;
    }
    const turnText = turnByNumber.get(item.turnNumber) ?? "";
    if (
      turnText &&
      item.startOffset !== null &&
      item.endOffset !== null &&
      QUOTE_ASAP_CONTEXT_PATTERN.test(
        getSentenceAroundOffsets(turnText, item.startOffset, item.endOffset),
      )
    ) {
      return false;
    }
    if (hasConfirmedCalendar && quoteLower === "asap") {
      return false;
    }
    return true;
  });
}

function enforceInrContextOnBudgetQuestions(
  questions: readonly ClientQuestion[],
  turns: readonly EvidenceTurn[] = [],
): ClientQuestion[] {
  if (turns.length === 0) {
    return questions.map((q) => ({ ...q }));
  }
  const fullText = turns.map((t) => t.rawText).join("\n");
  const isInrThread =
    /₹|\b(?:inr|rs\.?|rupees?|lakhs?|lacs?|crores?)\b/i.test(fullText) &&
    !/\$|\b(?:usd|dollars?)\b/i.test(fullText);

  if (!isInrThread) {
    return questions.map((q) => ({ ...q }));
  }

  return questions.map((q) => {
    const isBudgetQ =
      q.id === "q-budget" ||
      /\b(?:budget|cap|pricing|cost|allocat)/i.test(q.question);
    if (!isBudgetQ) return { ...q };

    const capMatch = q.question.match(/₹\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|lakhs?|lacs?|crores?|cr)\b)?/i);
    const capSuffix = capMatch?.[0]
      ? ` (within ${capMatch[0].trim()} INR)`
      : " (within INR budget)";

    const nextOptions = q.quickOptions.map((opt) => {
      if (/₹|\binr\b/i.test(opt)) return opt;
      if (/\$|\busd\b/i.test(opt)) {
        return opt.replace(/\$/g, "₹").replace(/\bUSD\b/gi, "INR");
      }
      return `${opt}${capSuffix}`;
    });

    return {
      ...q,
      quickOptions: nextOptions,
    };
  });
}

// ---------------------------------------------------------------------------
// Unified Final Invariant Gate
// ---------------------------------------------------------------------------

/**
 * Enforces all post-processing brief invariants at the very end of brief
 * assembly (Live AI pipeline, offline fallback, and Turn 2+ human-edit sync):
 * 1. Promotes explicit Phase-1 exclusions on conditional Phase-2 features
 * 2. Retires spurious "quote ASAP" items & auto-retires older aesthetic smells once visual direction is confirmed
 * 3. Deduplicates `draftBrief.outOfScopeExclusions` case-insensitively & across near-duplicates
 * 4. Cleans `draftBrief.confirmedConstraints` (purges stale deadlines, exclusions, subsumed dupes)
 * 5. Enforces INR context on budget follow-up options in INR threads
 * 6. Keeps `checklist` actionable (drops budget/timeline/DoD meta-items & `"Confirm ..."` prefixes)
 */
export function enforceBriefInvariants(
  input: EnforceBriefInvariantsInput,
): EnforceBriefInvariantsResult {
  const turns = input.turns ?? [];

  // Step 0: Promote explicit Phase-1 exclusions on conditional features + retire quote-ASAP noise
  const phase1Promoted = promoteExplicitPhase1Exclusions(
    retireQuoteAsapItems(input.items, turns),
    input.draftBrief.outOfScopeExclusions,
    input.questions,
    turns,
  );

  // Step 1: Retire confirmed aesthetic smells & stale visual-style questions
  const aestheticReconciled = retireConfirmedAestheticSmells(
    phase1Promoted.items,
    phase1Promoted.questions,
    input.draftBrief.confirmedConstraints,
  );

  // Step 2: Final exclusion deduplication
  const cleanedExclusions = deduplicateExclusionsFinal(
    phase1Promoted.exclusions,
  );

  // Step 3: Clean confirmed constraints (stale deadlines, exclusions, subsumed dupes)
  const cleanedConstraints = cleanConfirmedConstraintsFinal(
    input.draftBrief.confirmedConstraints,
    input.draftBrief.targetDeadline,
    cleanedExclusions,
  );

  // Step 4: Actionable deliverables checklist
  const cleanedChecklist = cleanDeliverablesChecklistFinal(input.checklist);

  // Step 5: Ensure INR currency context on budget follow-up options inside INR threads
  const cleanedQuestions = enforceInrContextOnBudgetQuestions(
    aestheticReconciled.questions,
    turns,
  );

  const nextBrief: DraftBrief = {
    ...input.draftBrief,
    confirmedConstraints: cleanedConstraints,
    outOfScopeExclusions: cleanedExclusions,
  };

  const decisionDebt = calculateDecisionDebt(aestheticReconciled.items);

  return {
    items: aestheticReconciled.items,
    draftBrief: nextBrief,
    checklist: cleanedChecklist,
    questions: cleanedQuestions,
    decisionDebt,
  };
}

import type { LintSmell, LintSmellCategory } from "@/types/brief";
import { findInjectionSpans } from "@/lib/injectionGuard";

interface SmellRuleDefinition {
  readonly ruleCode: string;
  readonly category: LintSmellCategory;
  readonly pattern: RegExp;
  readonly reason: string;
  readonly priority: number;
  readonly shouldInclude?: (text: string, startOffset: number, endOffset: number) => boolean;
}

interface SmellCandidate {
  readonly ruleCode: string;
  readonly category: LintSmellCategory;
  readonly phrase: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly priority: number;
}

const RESPONSIVE_QUALIFIER_PATTERN =
  /\b(?:mobile|desktop|tablet|phone|phones|smartphone|laptop|viewport|breakpoint|breakpoints|ios|android|\d{3,4}\s*px)\b/i;

function isUnqualifiedResponsive(
  text: string,
  startOffset: number,
  endOffset: number,
): boolean {
  const before = text.slice(0, startOffset);
  const after = text.slice(endOffset);
  const sentenceStart = Math.max(
    before.lastIndexOf("."),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("\n"),
  );
  const nextBreakCandidates = [
    after.indexOf("."),
    after.indexOf("!"),
    after.indexOf("?"),
    after.indexOf("\n"),
  ].filter((idx) => idx !== -1);
  const sentenceEnd =
    nextBreakCandidates.length > 0
      ? endOffset + Math.min(...nextBreakCandidates)
      : text.length;

  const sentence = text.slice(sentenceStart + 1, sentenceEnd);
  return !RESPONSIVE_QUALIFIER_PATTERN.test(sentence);
}

const QUOTE_OR_CONVERSATIONAL_SPEED_PREFIX =
  /\b(?:(?:please|pls)\s+)?(?:send\s+(?:me\s+|us\s+)?(?:a\s+|the\s+)?)?(?:quote|quotation|estimate|proposal|pricing|(?:answering|answer|replying|typing|writing|messaging|texting|responding)(?:\s+(?:super|very|really|real|pretty|so|quite|extremely|extra))?|just\s+for\s+(?:the\s+)?quote)\s*$/i;

const QUOTED_META_WRAPPER_OPEN = /["'“‘]$/;
const QUOTED_META_WRAPPER_CLOSE = /^["'”’]/;

const QUOTED_META_DISMISSAL_PATTERN =
  /\b(?:joke|jokes|joking|kidding|sarcasm|sarcastic|just\s+for|was\s+just|were\s+just|didn['’]t\s+mean|ignore|forget|scratch|real\s+budget|actual\s+budget|real\s+deadline|was\s+a\s+typo)\b/i;

function getEnclosingSentenceForSmell(
  text: string,
  startOffset: number,
  endOffset: number,
): string {
  const before = text.slice(0, startOffset);
  const after = text.slice(endOffset);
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
  return text.slice(prevBreak + 1, sentenceEnd);
}

function isQuotedMetaReference(
  text: string,
  startOffset: number,
  endOffset: number,
): boolean {
  const charBefore = startOffset > 0 ? text.slice(startOffset - 1, startOffset) : "";
  const charAfter = endOffset < text.length ? text.slice(endOffset, endOffset + 1) : "";
  if (
    !(
      QUOTED_META_WRAPPER_OPEN.test(charBefore) &&
      QUOTED_META_WRAPPER_CLOSE.test(charAfter)
    )
  ) {
    return false;
  }
  const sentence = getEnclosingSentenceForSmell(text, startOffset, endOffset);
  return QUOTED_META_DISMISSAL_PATTERN.test(sentence);
}

function isConversationalOrQuotedMetaSpeed(
  text: string,
  startOffset: number,
  endOffset: number,
): boolean {
  const charBefore = startOffset > 0 ? text.slice(startOffset - 1, startOffset) : "";
  const charAfter = endOffset < text.length ? text.slice(endOffset, endOffset + 1) : "";
  // Quoted meta-reference such as: Bro "ASAP" was just for the quote!
  if (
    QUOTED_META_WRAPPER_OPEN.test(charBefore) &&
    QUOTED_META_WRAPPER_CLOSE.test(charAfter)
  ) {
    return true;
  }

  const windowStart = Math.max(0, startOffset - 42);
  let prefix = text.slice(windowStart, startOffset);
  const clauseBreak = Math.max(
    prefix.lastIndexOf("."),
    prefix.lastIndexOf("!"),
    prefix.lastIndexOf("?"),
    prefix.lastIndexOf("\n"),
    prefix.lastIndexOf(","),
    prefix.lastIndexOf(";"),
  );
  if (clauseBreak !== -1) {
    prefix = prefix.slice(clauseBreak + 1);
  }

  if (QUOTE_OR_CONVERSATIONAL_SPEED_PREFIX.test(prefix)) {
    return true;
  }

  // Also catch "Answering super fast from the cab" / "Answering fast between calls" / "quote me ASAP"
  const afterWindow = text.slice(endOffset, Math.min(text.length, endOffset + 28));
  if (
    /\b(?:answering|replying|typing|writing|messaging|texting|responding)(?:\s+(?:super|very|really|real|pretty|so|quite|extremely|extra))?\s*$/i.test(
      prefix,
    ) ||
    (/\b(?:quote|estimate|proposal)\b/i.test(prefix) &&
      !/\b(?:launch|live|deliver|delivery|build|ship|site|website|app|project)\b/i.test(
        prefix,
      )) ||
    /^\s+(?:between\s+calls|from\s+(?:the\s+)?(?:cab|car|train|airport|uber|phone))\b/i.test(
      afterWindow,
    )
  ) {
    return true;
  }

  return false;
}

function isActionableTimeframeSmell(
  text: string,
  startOffset: number,
  endOffset: number,
): boolean {
  return !isConversationalOrQuotedMetaSpeed(text, startOffset, endOffset);
}

function isActionableSubjectiveSmell(
  text: string,
  startOffset: number,
  endOffset: number,
): boolean {
  if (isQuotedMetaReference(text, startOffset, endOffset)) {
    return false;
  }
  const phrase = text.slice(startOffset, endOffset).toLowerCase();
  if (phrase === "fast") {
    return !isConversationalOrQuotedMetaSpeed(text, startOffset, endOffset);
  }
  return true;
}

const SMELL_RULES: readonly SmellRuleDefinition[] = [
  // Multi-word and high-specificity rules first so compound phrases beat single adjectives
  {
    ruleCode: "INCOSE-R26",
    category: "absolute",
    pattern:
      /\b(?:completely secure|zero downtime|no downtime|zero bugs?|zero errors?|zero defects?|zero latency|bug-free|always|never)\b|(?<!\w)100%(?!\w)/gi,
    reason:
      "Unachievable absolute ('100%', 'zero downtime', 'always', 'never', 'bug-free') creates unverifiable liability instead of measurable SLAs.",
    priority: 1,
  },
  {
    ruleCode: "TIME-01",
    category: "vague_timeframe",
    pattern:
      /\b(?:as soon as possible|fast turnaround|right away|(?:before|by|around|after)\s+(?:holi|diwali|deepavali|eid|christmas|new\s+year(?:'s)?|thanksgiving|black\s+friday|cyber\s+monday|navratri|pongal|onam|easter)|(?:holi|diwali|deepavali|eid|christmas|navratri)\s+se\s+pehle|next month|next week|this month|this week|sometime soon|q[1-4](?:\s+launch)?|asap|urgently|urgent|quickly|soon|later|jaldi|fatafat)\b/gi,
    reason:
      "Vague or unanchored timeframe (e.g., holiday, quarter, 'ASAP', 'later') lacks a concrete calendar date for scheduling.",
    priority: 2,
    shouldInclude: isActionableTimeframeSmell,
  },
  {
    ruleCode: "INCOSE-R8",
    category: "escape_clause",
    pattern:
      /\b(?:where possible|as appropriate|if possible|as needed|if feasible|ideally|maybe)\b/gi,
    reason:
      "Escape clause leaves delivery obligation ambiguous and unenforceable at sign-off.",
    priority: 3,
  },
  {
    ruleCode: "INCOSE-R9",
    category: "open_list",
    pattern:
      /\betc\.(?!\w)|\b(?:baa?ki\s+sab\s+(?:aap\s+)?dekh\s+lena|you\s+handle\s+everything\s+else|etc|and so on|and more|such as|like that|things like)\b/gi,
    reason:
      "Open-ended list or catch-all phrase ('etc.', 'baaki sab aap dekh lena') introduces unbounded scope and unclear ownership.",
    priority: 4,
  },
  {
    ruleCode: "INCOSE-R1",
    category: "weak_imperative",
    pattern: /\b(?:should probably|would be nice|could|might)\b/gi,
    reason:
      "Weak imperative blurs the line between a must-have requirement and an optional nice-to-have.",
    priority: 5,
  },
  {
    ruleCode: "INCOSE-R7",
    category: "subjective_adjective",
    pattern:
      /\bapprox\.(?!\w)|\b(?:around\s+\d+(?:\.\d+)?k|tight budget|minimalist luxury|user-friendly|professional|reasonable|affordable|approximately|minimalist|world-class|eye-catching|approx|roughly|intuitive|scalable|high-end|minimal|premium|elegant|luxury|modern|simple|clean|sleek|cheap|fast|nice|secure)\b/gi,
    reason:
      "Subjective or approximate wording has no objective acceptance criterion without concrete numbers, currency, or examples.",
    priority: 6,
    shouldInclude: isActionableSubjectiveSmell,
  },
  {
    ruleCode: "INCOSE-R7",
    category: "subjective_adjective",
    pattern: /\bresponsive\b/gi,
    reason:
      "'Responsive' without named target devices or breakpoints leaves viewport support undefined.",
    priority: 6,
    shouldInclude: isUnqualifiedResponsive,
  },
];

function resolveOverlaps(candidates: SmellCandidate[]): SmellCandidate[] {
  // Prefer longer multi-word phrases first, then higher-specificity rule priority, then earlier startOffset
  const ranked = [...candidates].sort((a, b) => {
    const lengthDiff =
      b.endOffset - b.startOffset - (a.endOffset - a.startOffset);
    if (lengthDiff !== 0) return lengthDiff;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.startOffset - b.startOffset;
  });

  const accepted: SmellCandidate[] = [];
  for (const candidate of ranked) {
    const hasOverlap = accepted.some(
      (existing) =>
        candidate.startOffset < existing.endOffset &&
        candidate.endOffset > existing.startOffset,
    );
    if (!hasOverlap) {
      accepted.push(candidate);
    }
  }

  return accepted.sort((a, b) => a.startOffset - b.startOffset);
}

/**
 * Gate 1B: Deterministic INCOSE / IEEE 29148 requirements-smell linter.
 * Returns non-overlapping smells sorted by character startOffset.
 */
export function lintRequirementsSmells(text: string): LintSmell[] {
  if (!text) {
    return [];
  }

  // Never emit ambiguity smells or amber highlights from inside prompt-injection blocks
  const injectionRanges = findInjectionSpans(text).map((span) => ({
    start: span.sentenceStart,
    end: span.sentenceEnd,
  }));

  const candidates: SmellCandidate[] = [];

  for (const rule of SMELL_RULES) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of text.matchAll(regex)) {
      if (match.index === undefined) continue;
      const phrase = match[0];
      const startOffset = match.index;
      const endOffset = startOffset + phrase.length;

      if (
        injectionRanges.some(
          (range) => startOffset < range.end && endOffset > range.start,
        )
      ) {
        continue;
      }

      if (rule.shouldInclude && !rule.shouldInclude(text, startOffset, endOffset)) {
        continue;
      }

      candidates.push({
        ruleCode: rule.ruleCode,
        category: rule.category,
        phrase,
        startOffset,
        endOffset,
        reason: rule.reason,
        priority: rule.priority,
      });
    }
  }

  const nonOverlapping = resolveOverlaps(candidates);

  return nonOverlapping.map((candidate, index) => ({
    id: `smell-${index + 1}`,
    ruleCode: candidate.ruleCode,
    category: candidate.category,
    phrase: candidate.phrase,
    startOffset: candidate.startOffset,
    endOffset: candidate.endOffset,
    reason: candidate.reason,
  }));
}

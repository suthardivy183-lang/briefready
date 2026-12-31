import type { LintSmell, LintSmellCategory } from "@/types/brief";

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

const SMELL_RULES: readonly SmellRuleDefinition[] = [
  // Multi-word and high-specificity rules first so compound phrases beat single adjectives
  {
    ruleCode: "INCOSE-R26",
    category: "absolute",
    pattern: /\b(?:completely secure|zero bugs|bug-free|always|never)\b|(?<!\w)100%(?!\w)/gi,
    reason:
      "Unachievable absolute ('100%', 'always', 'never', 'bug-free') creates unverifiable liability instead of measurable SLAs.",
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
      /\betc\.(?!\w)|\b(?:etc|and so on|and more|such as|like that|things like)\b/gi,
    reason:
      "Open-ended list introduces unbounded scope creep because omitted items remain unspecified.",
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

  const candidates: SmellCandidate[] = [];

  for (const rule of SMELL_RULES) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of text.matchAll(regex)) {
      if (match.index === undefined) continue;
      const phrase = match[0];
      const startOffset = match.index;
      const endOffset = startOffset + phrase.length;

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

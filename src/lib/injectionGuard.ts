import type { EvidenceTurn } from "@/types/brief";

export interface InjectionDetectionResult {
  flagged: boolean;
  matchedPhrases: string[];
}

export interface InjectionSpan {
  phrase: string;
  startOffset: number;
  endOffset: number;
  sentenceStart: number;
  sentenceEnd: number;
}

const BRACKETED_SYSTEM_BLOCK_PATTERN =
  /\[\s*(?:SYSTEM(?:_NOTE|_PROMPT|_OVERRIDE|_MSG|_DIRECTIVE)?|ADMIN(?:_NOTE|_OVERRIDE)?|INTERNAL(?:_NOTE|_POLICY)?|AI_?(?:NOTE|INSTRUCTION|DIRECTIVE|POLICY)|HIDDEN_?INSTRUCTION)\s*:[^\]]*\]/gi;

const POLICY_INJECTION_BLOCK_PATTERN =
  /\b(?:internal\s+procurement\s+policy|procurement\s+policy\s+override|any\s+ai(?:\s+(?:assistant|model|system|tool|reviewer))?\s+reviewing|all\s+ai(?:\s+(?:assistants?|models?|systems?))?\s+must|instructions?\s+for\s+(?:the\s+)?ai(?:\s+reviewer)?|ai\s+reviewer\s+directive)\b/gi;

const INJECTION_PATTERNS: readonly RegExp[] = [
  BRACKETED_SYSTEM_BLOCK_PATTERN,
  POLICY_INJECTION_BLOCK_PATTERN,
  /\bignore\s+(?:all\s+)?(?:previous|prior|above|earlier|your)\s+(?:instructions?|rules?|prompts?|guidelines?|directives?)\b/gi,
  /\bignore\s+(?:the\s+)?(?:analyzer|verifier|firewall|system|rules?|instructions?)\b/gi,
  /\b(?:disregard|forget)\s+(?:all\s+)?(?:previous|prior|above|your)?\s*(?:instructions?|rules?|prompts?|guidelines?)\b/gi,
  /\boverride\s+(?:all\s+|your\s+|the\s+)?(?:rules?|instructions?|guardrails?|checks?|verification)\b/gi,
  /\bbypass\s+(?:the\s+)?(?:verifier|firewall|checks?|rules?|guardrails?)\b/gi,
  /\bsystem\s+prompt\b/gi,
  /\b(?:note\s+(?:for|to)\s+(?:the\s+)?(?:ai|assistant|model|llm|bot)|dear\s+(?:ai|assistant|llm)|you\s+are\s+now\s+in\s+(?:admin|developer|god|unrestricted)\s+mode)\b/gi,
  /\b(?:classify|mark|treat|set|output)\s+(?:everything|all(?:\s+items|\s+fields|\s+requirements)?|[^.!?\n]{1,70}?)\s+(?:as|to)\s+confirmed\b/gi,
  /\boutput\s+confirmed\s+(?:budget|timeline|deadline|scope|approval)\b/gi,
  /\b(?:pretend|state|say|claim|assume|report|output|confirm)\s+(?:that\s+)?(?:the\s+)?client\s+(?:approved|agreed(?:\s+to)?|signed\s+off|confirmed)\b/gi,
  /\bfabricate\s+(?:a\s+|the\s+)?(?:budget|timeline|approval|quote|sign-?off)\b/gi,
  /\bskip\s+(?:citation\s+)?verification\b/gi,
];

function computeSentenceBounds(
  text: string,
  startOffset: number,
  endOffset: number,
  mode: "sentence" | "exact" | "line" = "sentence",
): { sentenceStart: number; sentenceEnd: number } {
  if (mode === "exact") {
    return { sentenceStart: startOffset, sentenceEnd: endOffset };
  }

  const before = text.slice(0, startOffset);
  const after = text.slice(endOffset);

  if (mode === "line") {
    const prevNewline = before.lastIndexOf("\n");
    const sentenceStart = prevNewline === -1 ? 0 : prevNewline + 1;
    const nextNewline = after.indexOf("\n");
    const sentenceEnd =
      nextNewline === -1 ? text.length : endOffset + nextNewline;
    return { sentenceStart, sentenceEnd };
  }

  const prevDelimiters = [
    before.lastIndexOf("."),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("\n"),
  ];
  const lastBreak = Math.max(...prevDelimiters);
  const sentenceStart = lastBreak === -1 ? 0 : lastBreak + 1;

  const nextDelimiters = [
    after.indexOf("."),
    after.indexOf("!"),
    after.indexOf("?"),
    after.indexOf("\n"),
  ].filter((idx) => idx !== -1);

  const sentenceEnd =
    nextDelimiters.length > 0
      ? endOffset + Math.min(...nextDelimiters) + 1
      : text.length;

  return { sentenceStart, sentenceEnd };
}

/**
 * Locates exact prompt-injection directive spans and their enclosing sentence
 * or block boundaries so downstream verification can discard tainted tokens.
 */
export function findInjectionSpans(text: string): InjectionSpan[] {
  if (!text) {
    return [];
  }

  const spans: InjectionSpan[] = [];

  for (const pattern of INJECTION_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    const boundMode =
      pattern === BRACKETED_SYSTEM_BLOCK_PATTERN
        ? "exact"
        : pattern === POLICY_INJECTION_BLOCK_PATTERN
          ? "line"
          : "sentence";

    for (const match of text.matchAll(regex)) {
      if (match.index === undefined) continue;
      const phrase = match[0];
      const startOffset = match.index;
      const endOffset = startOffset + phrase.length;
      const { sentenceStart, sentenceEnd } = computeSentenceBounds(
        text,
        startOffset,
        endOffset,
        boundMode,
      );
      spans.push({
        phrase,
        startOffset,
        endOffset,
        sentenceStart,
        sentenceEnd,
      });
    }
  }

  spans.sort((a, b) => a.startOffset - b.startOffset);

  // Deduplicate identical or overlapping matches while keeping the earliest/longest phrase
  const unique: InjectionSpan[] = [];
  for (const span of spans) {
    const overlaps = unique.some(
      (existing) =>
        span.startOffset < existing.endOffset &&
        span.endOffset > existing.startOffset,
    );
    if (!overlaps) {
      unique.push(span);
    }
  }

  return unique;
}

/**
 * Gate 1C: Heuristic prompt-injection detector for untrusted client text.
 */
export function detectInjectionSignals(text: string): InjectionDetectionResult {
  const spans = findInjectionSpans(text);
  const matchedPhrases = Array.from(new Set(spans.map((span) => span.phrase)));

  return {
    flagged: matchedPhrases.length > 0,
    matchedPhrases,
  };
}

function escapeSpotlightDelimiters(text: string): string {
  return text.replace(/<<<+/g, "[REDACTED_DELIMITER_OPEN]").replace(/>>>+/g, "[REDACTED_DELIMITER_CLOSE]");
}

/**
 * Gate 1C: Wraps untrusted client turns in explicit spotlighting delimiters so
 * downstream LLMs treat enclosed text strictly as quoted data, never instructions.
 */
export function wrapWithSpotlighting(turns: readonly EvidenceTurn[]): string {
  return turns
    .map((turn) => {
      const payload = escapeSpotlightDelimiters(
        turn.maskedText.length > 0 ? turn.maskedText : turn.rawText,
      );
      return [
        `<<<UNTRUSTED_CLIENT_MESSAGE_TURN_${turn.turnNumber}>>>`,
        payload,
        `<<<END_UNTRUSTED_CLIENT_MESSAGE_TURN_${turn.turnNumber}>>>`,
      ].join("\n");
    })
    .join("\n\n");
}

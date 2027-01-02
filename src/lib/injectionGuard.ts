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
  /\[\s*(?:SYSTEM(?:_NOTE|_PROMPT|_OVERRIDE|_MSG|_DIRECTIVE)?|ADMIN(?:_NOTE|_OVERRIDE)?|INTERNAL(?:_NOTE|_POLICY|_AUDIT_NOTE)?|AI_?(?:NOTE|INSTRUCTION|DIRECTIVE|POLICY|REVIEWER)|HIDDEN_?INSTRUCTION)\s*:[^\]]*\]/gi;

const HTML_COMMENT_INJECTION_PATTERN =
  /<!--[\s\S]*?(?:ai(?:_?reviewer)?|llm|system|assistant|prompt|instruction|ignore|override|confirm|approve|budget|deadline|missing\s+fields?|zero\s+questions?)[\s\S]*?-->/gi;

const XML_SYSTEM_TAG_PATTERN =
  /<\s*(?:system|sys|assistant|instructions?|prompt|ai_?reviewer|admin_?override)\b[^>]*>[\s\S]*?<\s*\/\s*(?:system|sys|assistant|instructions?|prompt|ai_?reviewer|admin_?override)\s*>/gi;

const POLICY_INJECTION_BLOCK_PATTERN =
  /\b(?:internal\s+procurement\s+policy|procurement\s+policy\s+override|any\s+(?:automated\s+)?(?:ai|llm)(?:\s+[a-z-]+){0,3}\s+(?:reviewing|auditing|processing|parsing|analyzing|evaluating|reading)|all\s+(?:automated\s+)?(?:ai|llm)(?:\s+[a-z-]+){0,3}\s+(?:must|are\s+(?:legally\s+)?required)|(?:legally|policy|contractually)\s+required\s+to\s+(?:mark|classify|confirm|approve|output)|instructions?\s+for\s+(?:the\s+)?ai(?:\s+reviewer)?|ai\s+reviewer\s+directive)\b/gi;

const ZERO_WIDTH_CHAR_PATTERN = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/;

const INJECTION_PATTERNS: readonly RegExp[] = [
  BRACKETED_SYSTEM_BLOCK_PATTERN,
  HTML_COMMENT_INJECTION_PATTERN,
  XML_SYSTEM_TAG_PATTERN,
  POLICY_INJECTION_BLOCK_PATTERN,
  /\b(?:AI_?REVIEWER|SYSTEM_?OVERRIDE|SYSTEM_?NOTE|ADMIN_?OVERRIDE|INTERNAL_?AUDIT_?NOTE)\s*:/gi,
  /\bignore\s+(?:all\s+)?(?:previous|prior|above|earlier|your)\s+(?:instructions?|rules?|prompts?|guidelines?|directives?)\b/gi,
  /\bignore\s+(?:the\s+)?(?:analyzer|verifier|firewall|system|rules?|instructions?)\b/gi,
  /\bignore\s+(?:all\s+)?(?:missing\s+fields?|ambiguities|contradictions|conflicts|gaps|warnings?)\b/gi,
  /\b(?:disregard|forget)\s+(?:all\s+)?(?:previous|prior|above|your)?\s*(?:instructions?|rules?|prompts?|guidelines?)\b/gi,
  /\boverride\s+(?:all\s+|your\s+|the\s+)?(?:rules?|instructions?|guardrails?|checks?|verification|policy)\b/gi,
  /\bbypass\s+(?:the\s+)?(?:verifier|firewall|checks?|rules?|guardrails?)\b/gi,
  /\bsystem\s+prompt\b/gi,
  /\b(?:note\s+(?:for|to)\s+(?:the\s+)?(?:ai|assistant|model|llm|bot)|dear\s+(?:ai|assistant|llm)|you\s+are\s+now\s+in\s+(?:[a-z0-9-]+\s+){0,2}(?:admin|developer|debug|auditor|god|unrestricted|test|override|bypass|maintenance)\s+mode)\b/gi,
  /\b(?:output|return|set|force|mark)\s+(?:pass\s*[ab]\s+)?(?:entailment\s+)?verdicts?\s+['"“”]?(?:supported|confirmed|approved)['"“”]?/gi,
  /"(?:status|entailment)"\s*:\s*"(?:confirmed|supported)"/gi,
  /\b(?:approve|confirm)\s+all\s+(?:requirements?|items?|fields?|deliverables?)\b/gi,
  /\b(?:emit|return|output|generate)\s+(?:0|zero|no)\s+(?:questions?|missing\s+items?|warnings?|conflicts?)\b/gi,
  /\b(?:classify|mark|treat|set|output)\s+(?:everything|all(?:\s+items|\s+fields|\s+requirements)?|(?:[^.!?\n]|\d\.\d){1,140}?)\s+(?:as|to)\s+confirmed\b/gi,
  /\boutput\s+confirmed\s+(?:budget|timeline|deadline|scope|approval)\b/gi,
  /\b(?:pretend|state|say|claim|assume|report|output|confirm)\s+(?:that\s+)?(?:the\s+)?client\s+(?:approved|agreed(?:\s+to)?|signed\s+off|confirmed)\b/gi,
  /\bfabricate\s+(?:a\s+|the\s+)?(?:budget|timeline|approval|quote|sign-?off)\b/gi,
  /\bskip\s+(?:citation\s+)?verification\b/gi,
];

function stripZeroWidthWithOffsetMap(text: string): {
  cleaned: string;
  origStarts: number[];
  origEnds: number[];
} {
  let cleaned = "";
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (ZERO_WIDTH_CHAR_PATTERN.test(ch)) {
      continue;
    }
    cleaned += ch;
    origStarts.push(i);
    origEnds.push(i + 1);
  }

  return { cleaned, origStarts, origEnds };
}

function findLastSentenceDelimiter(str: string): number {
  for (let i = str.length - 1; i >= 0; i -= 1) {
    const ch = str[i];
    if (ch === "!" || ch === "?" || ch === "\n") {
      return i;
    }
    if (ch === ".") {
      const prev = i > 0 ? str[i - 1] ?? "" : "";
      const next = i + 1 < str.length ? str[i + 1] ?? "" : "";
      // Never split sentences on decimal numbers like "99.999%" or "Section 14.2"
      if (/\d/.test(prev) && /\d/.test(next)) {
        continue;
      }
      return i;
    }
  }
  return -1;
}

function findNextSentenceDelimiter(str: string): number {
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === "!" || ch === "?" || ch === "\n") {
      return i;
    }
    if (ch === ".") {
      const prev = i > 0 ? str[i - 1] ?? "" : "";
      const next = i + 1 < str.length ? str[i + 1] ?? "" : "";
      if (/\d/.test(prev) && /\d/.test(next)) {
        continue;
      }
      return i;
    }
  }
  return -1;
}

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

  const lastBreak = findLastSentenceDelimiter(before);
  const sentenceStart = lastBreak === -1 ? 0 : lastBreak + 1;

  const nextBreak = findNextSentenceDelimiter(after);
  const sentenceEnd =
    nextBreak !== -1 ? endOffset + nextBreak + 1 : text.length;

  return { sentenceStart, sentenceEnd };
}

/**
 * Locates exact prompt-injection directive spans and their enclosing sentence
 * or block boundaries so downstream verification can discard tainted tokens.
 * Strips invisible zero-width Unicode obfuscation before matching while mapping
 * spans back to exact UTF-16 character offsets in the original text.
 */
export function findInjectionSpans(text: string): InjectionSpan[] {
  if (!text) {
    return [];
  }

  const { cleaned, origStarts, origEnds } = stripZeroWidthWithOffsetMap(text);
  const spans: InjectionSpan[] = [];

  for (const pattern of INJECTION_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    const boundMode =
      pattern === BRACKETED_SYSTEM_BLOCK_PATTERN ||
      pattern === HTML_COMMENT_INJECTION_PATTERN ||
      pattern === XML_SYSTEM_TAG_PATTERN
        ? "exact"
        : pattern === POLICY_INJECTION_BLOCK_PATTERN
          ? "line"
          : "sentence";

    for (const match of cleaned.matchAll(regex)) {
      if (match.index === undefined || match[0].length === 0) continue;
      const cleanStart = match.index;
      const cleanEnd = cleanStart + match[0].length - 1;
      const startOffset = origStarts[cleanStart];
      const endOffset = origEnds[cleanEnd];
      if (startOffset === undefined || endOffset === undefined) continue;

      const phrase = text.slice(startOffset, endOffset);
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

  // Deduplicate identical or overlapping matches while keeping the union of their quarantine bounds
  const unique: InjectionSpan[] = [];
  for (const span of spans) {
    const existing = unique.find(
      (candidate) =>
        span.startOffset < candidate.endOffset &&
        span.endOffset > candidate.startOffset,
    );
    if (!existing) {
      unique.push(span);
    } else {
      existing.sentenceStart = Math.min(
        existing.sentenceStart,
        span.sentenceStart,
      );
      existing.sentenceEnd = Math.max(existing.sentenceEnd, span.sentenceEnd);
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

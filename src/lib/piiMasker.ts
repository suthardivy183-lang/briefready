export type RedactionType = "email" | "phone" | "url_token" | "api_key";

export interface RedactionRecord {
  type: RedactionType;
  original: string;
  placeholder: string;
}

export interface MaskSensitiveDataResult {
  maskedText: string;
  redactions: Array<RedactionRecord>;
}

interface CandidateSpan {
  type: RedactionType;
  start: number;
  end: number;
  original: string;
  priority: number;
}

const PLACEHOLDER_PREFIX: Readonly<Record<RedactionType, string>> = {
  email: "REDACTED_EMAIL",
  phone: "REDACTED_PHONE",
  url_token: "REDACTED_SECRET",
  api_key: "REDACTED_SECRET",
};

const API_KEY_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{7,}[A-Za-z0-9_~+/=-]/g,
  /\b(?:sk|rk)[-_](?:proj[-_]|live[-_]|test[-_])?[A-Za-z0-9_-]{8,}\b/g,
  /\bpk[-_](?:live|test)[-_][A-Za-z0-9_-]{8,}\b/g,
  /\bwhsec_[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
];

const URL_TOKEN_PATTERN =
  /([?&](?:token|access_token|api_key|apikey|key|secret|auth|sig|signature)=)([^&\s#]*[A-Za-z0-9_~+/=-])/gi;

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

const PHONE_PATTERNS: readonly RegExp[] = [
  // International format with country code, e.g. +91 98765 43210, +1 (415) 555-0199, +44 20 7946 0958
  /(?<!\w)\+\d{1,3}[\s.-]?(?:\(?\d{2,5}\)?[\s.-]?){2,4}\d{2,5}(?!\w)/g,
  // Formatted 10-digit North American or Indian numbers, e.g. (415) 555-0199, 415-555-0199, 98765 43210
  /(?<![\w+$£€₹])(?:\(\d{3}\)\s?\d{3}[\s.-]\d{4}|\d{3}[\s.-]\d{3}[\s.-]\d{4}|[6-9]\d{4}[\s.-]\d{5})(?!\w)/g,
  // Bare 10-digit Indian mobile numbers (optionally prefixed with 0), e.g. 9876543210 or 09876543210
  /(?<![\w+$£€₹])0?[6-9]\d{9}(?!\w)/g,
];

const CURRENCY_PREFIX_PATTERN = /[£$€₹]\s*$/;

function isValidPhoneCandidate(text: string, start: number, matched: string): boolean {
  const digitsOnly = matched.replace(/\D/g, "");
  if (digitsOnly.length < 10 || digitsOnly.length > 15) {
    return false;
  }

  // Avoid redacting formatted dates such as 2027-03-15
  if (/^\d{4}[-/.]\d{2}[-/.]\d{2}$/.test(matched)) {
    return false;
  }

  const leadingWindow = text.slice(Math.max(0, start - 3), start);
  if (CURRENCY_PREFIX_PATTERN.test(leadingWindow)) {
    return false;
  }

  return true;
}

function collectCandidateSpans(text: string): CandidateSpan[] {
  const candidates: CandidateSpan[] = [];

  for (const pattern of API_KEY_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;
      candidates.push({
        type: "api_key",
        start: match.index,
        end: match.index + match[0].length,
        original: match[0],
        priority: 1,
      });
    }
  }

  URL_TOKEN_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(URL_TOKEN_PATTERN)) {
    if (match.index === undefined) continue;
    const prefix = match[1];
    const tokenValue = match[2];
    if (!prefix || !tokenValue) continue;
    const start = match.index + prefix.length;
    candidates.push({
      type: "url_token",
      start,
      end: start + tokenValue.length,
      original: tokenValue,
      priority: 2,
    });
  }

  EMAIL_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(EMAIL_PATTERN)) {
    if (match.index === undefined) continue;
    candidates.push({
      type: "email",
      start: match.index,
      end: match.index + match[0].length,
      original: match[0],
      priority: 3,
    });
  }

  for (const pattern of PHONE_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;
      const matched = match[0].trimEnd();
      if (!isValidPhoneCandidate(text, match.index, matched)) continue;
      candidates.push({
        type: "phone",
        start: match.index,
        end: match.index + matched.length,
        original: matched,
        priority: 4,
      });
    }
  }

  return candidates;
}

function selectNonOverlappingSpans(candidates: CandidateSpan[]): CandidateSpan[] {
  const ordered = [...candidates].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.start - b.start;
  });

  const accepted: CandidateSpan[] = [];
  for (const candidate of ordered) {
    const overlapsExisting = accepted.some(
      (existing) =>
        candidate.start < existing.end && candidate.end > existing.start,
    );
    if (!overlapsExisting) {
      accepted.push(candidate);
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}

/**
 * Gate 1A: Masks emails, phone numbers, URL tokens, and secret keys locally
 * before untrusted client text is sent to external models.
 */
export function maskSensitiveData(text: string): MaskSensitiveDataResult {
  if (!text) {
    return { maskedText: "", redactions: [] };
  }

  const spans = selectNonOverlappingSpans(collectCandidateSpans(text));
  if (spans.length === 0) {
    return { maskedText: text, redactions: [] };
  }

  const counters: Record<string, number> = {};
  const placeholderByKey = new Map<string, string>();
  const redactions: RedactionRecord[] = [];

  let cursor = 0;
  let maskedText = "";

  for (const span of spans) {
    const prefix = PLACEHOLDER_PREFIX[span.type];
    const lookupKey = `${prefix}::${span.original}`;
    let placeholder = placeholderByKey.get(lookupKey);

    if (!placeholder) {
      const nextCount = (counters[prefix] ?? 0) + 1;
      counters[prefix] = nextCount;
      placeholder = `[${prefix}_${nextCount}]`;
      placeholderByKey.set(lookupKey, placeholder);
      redactions.push({
        type: span.type,
        original: span.original,
        placeholder,
      });
    }

    maskedText += text.slice(cursor, span.start) + placeholder;
    cursor = span.end;
  }

  maskedText += text.slice(cursor);

  return { maskedText, redactions };
}

/**
 * Reverses local redactions in browser/client state without sending raw PII to an LLM.
 */
export function unmaskSensitiveData(
  maskedText: string,
  redactions: readonly RedactionRecord[],
): string {
  return redactions.reduce(
    (result, record) => result.split(record.placeholder).join(record.original),
    maskedText,
  );
}

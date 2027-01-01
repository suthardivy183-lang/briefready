import { z } from "zod";
import { QuestionTierSchema, type ClientQuestion } from "@/types/brief";

export const ShareableQuestionSchema = z.object({
  id: z.string().min(1),
  tier: QuestionTierSchema,
  question: z.string().min(1),
  quickOptions: z.array(z.string().min(1)).min(2).max(4),
  whyItMatters: z.string().min(1),
});

export const ShareableMicroCardPayloadSchema = z.object({
  v: z.literal(1),
  projectLabel: z.string().max(120).optional(),
  questions: z.array(ShareableQuestionSchema).min(1).max(5),
});

export type ShareableMicroCardPayload = z.infer<
  typeof ShareableMicroCardPayloadSchema
>;

export interface BuildShareableReplyUrlOptions {
  /**
   * Optional upper bound on full URL length (e.g. `1850` so QR codes stay crisp,
   * fast-scanning, and well below the Version 40 ECC M 2,331-byte ceiling).
   */
  maxUrlLength?: number;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }

  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");

  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(padded, "base64"));
  }

  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function truncateClean(value: string, maxLen: number): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length <= maxLen) return trimmed;
  if (maxLen <= 1) return trimmed.slice(0, maxLen);
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function sanitizeQuestionForSharing(
  q: ClientQuestion,
  idx: number,
  limits?: {
    questionMax: number;
    optionMax: number;
    whyMax: number;
    maxOptions: number;
    compactWhy?: string;
  },
): ShareableMicroCardPayload["questions"][number] {
  const cleanedOptions = q.quickOptions
    .map((opt) =>
      limits ? truncateClean(opt, limits.optionMax) : opt.trim(),
    )
    .filter((opt) => opt.length > 0)
    .slice(0, limits?.maxOptions ?? 4);

  while (cleanedOptions.length < 2) {
    cleanedOptions.push(
      cleanedOptions.length === 0
        ? "Confirm exact details"
        : "Discuss on a quick call",
    );
  }

  const rawQuestion = q.question.trim() || `Decision ${idx + 1}?`;
  const rawWhy = q.whyItMatters.trim() || "Clarifies Phase 1 scope.";

  return {
    id: (q.id.trim() || `q-${idx + 1}`).slice(0, 24),
    tier: q.tier,
    question: limits
      ? truncateClean(rawQuestion, limits.questionMax)
      : rawQuestion,
    quickOptions: cleanedOptions,
    whyItMatters: limits?.compactWhy
      ? limits.compactWhy
      : limits
        ? truncateClean(rawWhy, limits.whyMax)
        : rawWhy,
  };
}

function encodeValidatedPayload(payload: ShareableMicroCardPayload): string {
  const validated = ShareableMicroCardPayloadSchema.parse(payload);
  const json = JSON.stringify(validated);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

/**
 * Encodes 1–5 clarification questions into a UTF-8 safe base64url string for
 * zero-DB URL fragment sharing (`#q=...` is never transmitted over HTTP).
 */
export function encodeMicroCardPayload(
  questions: readonly ClientQuestion[],
  projectLabel?: string,
): string {
  const normalized: ShareableMicroCardPayload = {
    v: 1,
    ...(projectLabel && projectLabel.trim().length > 0
      ? { projectLabel: projectLabel.trim().slice(0, 120) }
      : {}),
    questions: questions
      .slice(0, 5)
      .map((q, idx) => sanitizeQuestionForSharing(q, idx)),
  };

  return encodeValidatedPayload(normalized);
}

/**
 * Decodes and strictly validates a `#q=...` URL fragment, full `/reply#q=...`
 * URL, or raw base64url token.
 */
export function decodeMicroCardPayload(
  hashOrToken: string,
): ShareableMicroCardPayload | null {
  try {
    let cleaned = hashOrToken.trim();
    const hashIdx = cleaned.indexOf("#");
    if (hashIdx !== -1) {
      cleaned = cleaned.slice(hashIdx + 1);
    }
    cleaned = cleaned.replace(/^#/, "");
    const token = cleaned.startsWith("q=") ? cleaned.slice(2) : cleaned;
    if (!token || token.length > 16_000) {
      return null;
    }

    const bytes = base64UrlToBytes(token);
    const json = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(json);
    const validated = ShareableMicroCardPayloadSchema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

/**
 * Builds a zero-DB shareable client URL using a `#q=` hash fragment so question
 * data stays strictly client-side and never appears in server logs.
 * When `options.maxUrlLength` is provided, progressively trims verbose metadata
 * so the resulting URL always fits cleanly inside a crisp, scannable QR code.
 */
export function buildShareableReplyUrl(
  origin: string,
  questions: readonly ClientQuestion[],
  projectLabel?: string,
  options?: BuildShareableReplyUrlOptions,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const prefix = `${cleanOrigin}/reply#q=`;

  const fullUrl = `${prefix}${encodeMicroCardPayload(questions, projectLabel)}`;
  const maxLen = options?.maxUrlLength;
  if (!maxLen || fullUrl.length <= maxLen) {
    return fullUrl;
  }

  // Progressive compaction tiers keeping the exact v1 JSON contract intact
  const budgets: ReadonlyArray<{
    includeLabel: boolean;
    questionMax: number;
    optionMax: number;
    whyMax: number;
    maxOptions: number;
    compactWhy?: string;
  }> = [
    {
      includeLabel: false,
      questionMax: 120,
      optionMax: 68,
      whyMax: 52,
      maxOptions: 4,
    },
    {
      includeLabel: false,
      questionMax: 105,
      optionMax: 54,
      whyMax: 24,
      maxOptions: 4,
      compactWhy: "Locks scope.",
    },
    {
      includeLabel: false,
      questionMax: 90,
      optionMax: 44,
      whyMax: 16,
      maxOptions: 3,
      compactWhy: "Scope",
    },
    {
      includeLabel: false,
      questionMax: 72,
      optionMax: 36,
      whyMax: 16,
      maxOptions: 3,
      compactWhy: "Scope",
    },
    {
      includeLabel: false,
      questionMax: 60,
      optionMax: 30,
      whyMax: 8,
      maxOptions: 2,
      compactWhy: "Scope",
    },
  ];

  let bestUrl = fullUrl;
  for (const budget of budgets) {
    const candidatePayload: ShareableMicroCardPayload = {
      v: 1,
      ...(budget.includeLabel && projectLabel?.trim()
        ? { projectLabel: truncateClean(projectLabel, 60) }
        : {}),
      questions: questions
        .slice(0, 5)
        .map((q, idx) => sanitizeQuestionForSharing(q, idx, budget)),
    };
    const candidateUrl = `${prefix}${encodeValidatedPayload(candidatePayload)}`;
    bestUrl = candidateUrl;
    if (candidateUrl.length <= maxLen) {
      return candidateUrl;
    }
  }

  return bestUrl;
}

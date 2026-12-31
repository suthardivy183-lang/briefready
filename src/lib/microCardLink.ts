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
    questions: questions.slice(0, 5).map((q) => ({
      id: q.id,
      tier: q.tier,
      question: q.question,
      quickOptions: q.quickOptions.slice(0, 4),
      whyItMatters: q.whyItMatters,
    })),
  };

  const validated = ShareableMicroCardPayloadSchema.parse(normalized);
  const json = JSON.stringify(validated);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

/**
 * Decodes and strictly validates a `#q=...` URL fragment or raw base64url token.
 */
export function decodeMicroCardPayload(
  hashOrToken: string,
): ShareableMicroCardPayload | null {
  try {
    const cleaned = hashOrToken.trim().replace(/^#/, "");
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
 */
export function buildShareableReplyUrl(
  origin: string,
  questions: readonly ClientQuestion[],
  projectLabel?: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const encoded = encodeMicroCardPayload(questions, projectLabel);
  return `${cleanOrigin}/reply#q=${encoded}`;
}

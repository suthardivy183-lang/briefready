import { GoogleGenAI } from "@google/genai";

export const DEFAULT_EXTRACT_MODEL = "gemini-2.5-flash";
export const DEFAULT_VERIFY_MODEL = "gemini-2.5-flash-lite";

export function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

export function getExtractModel(): string {
  return process.env.GEMINI_EXTRACT_MODEL?.trim() || DEFAULT_EXTRACT_MODEL;
}

export function getVerifyModel(): string {
  return process.env.GEMINI_VERIFY_MODEL?.trim() || DEFAULT_VERIFY_MODEL;
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({ apiKey });
}

export function isTransientGeminiError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as {
    status?: unknown;
    code?: unknown;
    name?: unknown;
    message?: unknown;
  };

  if (candidate.name === "AbortError") {
    return true;
  }

  const numericStatus =
    typeof candidate.status === "number"
      ? candidate.status
      : typeof candidate.code === "number"
        ? candidate.code
        : null;

  if (
    numericStatus !== null &&
    (numericStatus === 429 || (numericStatus >= 500 && numericStatus < 600))
  ) {
    return true;
  }

  const message =
    typeof candidate.message === "string" ? candidate.message.toUpperCase() : "";

  return (
    message.includes("429") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("RATE LIMIT") ||
    message.includes("UNAVAILABLE") ||
    message.includes("DEADLINE_EXCEEDED") ||
    message.includes("INTERNAL") ||
    message.includes("TIMEOUT") ||
    message.includes("ABORT") ||
    message.includes("500") ||
    message.includes("502") ||
    message.includes("503") ||
    message.includes("504") ||
    message.includes("ECONNRESET") ||
    message.includes("ETIMEDOUT")
  );
}

export interface RetryOptions {
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Executes a Gemini API call with an AbortSignal timeout and bounded retries
 * strictly on transient 5xx / 429 / timeout failures.
 */
export async function callWithTimeoutAndRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const { timeoutMs, maxRetries, retryDelayMs = 600 } = options;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Gemini request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    try {
      return await operation(controller.signal);
    } catch (error) {
      lastError = error;
      const canRetry = attempt < maxRetries && isTransientGeminiError(error);
      if (!canRetry) {
        throw error;
      }
      if (retryDelayMs > 0) {
        await delay(retryDelayMs * (attempt + 1));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}

import { GoogleGenAI } from "@google/genai";

export const DEFAULT_EXTRACT_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_VERIFY_MODEL = "gemini-3.5-flash-lite";
export const FALLBACK_LIVE_MODEL = "gemini-3.5-flash-lite";
export const SECONDARY_LIVE_MODEL = "gemini-3.1-flash-lite";

const MODEL_COOLDOWN_MS = 20_000;
const modelCooldownUntil = new Map<string, number>();

export function getFailoverLiveModel(primaryModel: string): string {
  return primaryModel === FALLBACK_LIVE_MODEL
    ? SECONDARY_LIVE_MODEL
    : FALLBACK_LIVE_MODEL;
}

export function markModelCooldown(
  model: string,
  durationMs = MODEL_COOLDOWN_MS,
): void {
  modelCooldownUntil.set(model, Date.now() + durationMs);
}

export function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (until === undefined) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

/**
 * Selects the active live model: if the preferred model recently hit 429/503/404
 * and is within its 60s cooldown window while its failover model is healthy,
 * route directly to the failover model to avoid 15-30s retry latency spikes.
 */
export function selectActiveLiveModel(
  preferredModel: string,
  useCircuitBreaker = true,
): string {
  if (!useCircuitBreaker) {
    return preferredModel;
  }
  if (isModelInCooldown(preferredModel)) {
    const failover = getFailoverLiveModel(preferredModel);
    if (!isModelInCooldown(failover)) {
      return failover;
    }
  }
  return preferredModel;
}

export function isQuotaOrNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  const numericStatus =
    typeof candidate.status === "number"
      ? candidate.status
      : typeof candidate.code === "number"
        ? candidate.code
        : null;
  if (numericStatus === 404 || numericStatus === 429) {
    return true;
  }
  const message =
    typeof candidate.message === "string" ? candidate.message.toUpperCase() : "";
  return (
    message.includes("429") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("RATE LIMIT") ||
    message.includes("404") ||
    message.includes("NOT_FOUND")
  );
}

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

export function isModelUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as {
    status?: unknown;
    code?: unknown;
    message?: unknown;
  };
  const numericStatus =
    typeof candidate.status === "number"
      ? candidate.status
      : typeof candidate.code === "number"
        ? candidate.code
        : null;
  if (numericStatus === 404 || numericStatus === 503 || numericStatus === 429) {
    return true;
  }

  const message =
    typeof candidate.message === "string" ? candidate.message.toUpperCase() : "";
  return (
    message.includes("NOT_FOUND") ||
    message.includes("NO LONGER AVAILABLE") ||
    message.includes("UNAVAILABLE") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("RATE LIMIT") ||
    message.includes("429") ||
    message.includes("503") ||
    message.includes("404")
  );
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

export function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced && fenced[1] ? fenced[1].trim() : trimmed;
}

export function isRetryableOutputError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as { name?: unknown; message?: unknown };
  if (candidate.name === "SyntaxError" || candidate.name === "ZodError") {
    return true;
  }

  const message =
    typeof candidate.message === "string" ? candidate.message.toLowerCase() : "";
  return (
    message.includes("empty json response") ||
    message.includes("unexpected end of json") ||
    message.includes("unterminated string in json") ||
    message.includes("expected property name")
  );
}

function parseRetryDelayHintMs(error: unknown): number | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  const message =
    typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message
      : "";
  const match = message.match(/retry\s*(?:in|after|delay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s\b/i);
  if (!match?.[1]) {
    return null;
  }
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  return Math.min(Math.ceil(seconds * 1000), 8_000);
}

export interface RetryOptions {
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs?: number;
  /**
   * When true (set when a healthy secondary live model is available to take over),
   * immediately abort retries on HTTP 429 / 404 so execution fails over in <1s
   * instead of spending 10-15s hammering a rate-limited model.
   */
  fastFailOnQuota?: boolean;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Executes a Gemini API call with an AbortSignal timeout and bounded exponential-backoff
 * retries strictly on transient 5xx / 429 / timeout / malformed-JSON LLM hiccups.
 */
export async function callWithTimeoutAndRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const {
    timeoutMs,
    maxRetries,
    retryDelayMs = 1_200,
    fastFailOnQuota = false,
  } = options;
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
      if (fastFailOnQuota && isQuotaOrNotFoundError(error)) {
        throw error;
      }
      const canRetry =
        attempt < maxRetries &&
        (isTransientGeminiError(error) || isRetryableOutputError(error));
      if (!canRetry) {
        throw error;
      }
      if (retryDelayMs > 0) {
        const expDelay = retryDelayMs * Math.pow(2, attempt);
        const hintDelay = parseRetryDelayHintMs(error) ?? 0;
        const jitterMs = Math.floor(Math.random() * 250);
        const waitMs = Math.min(Math.max(expDelay, hintDelay) + jitterMs, 8_000);
        await delay(waitMs);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}

import { NextResponse } from "next/server";
import {
  executeAnalyzePipeline,
  validateAnalyzeRequest,
} from "@/lib/ai/analyzePipeline";
import {
  analyzeRateLimiter,
  buildRateLimitHeaders,
  extractClientIp,
} from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const MAX_RAW_BODY_BYTES = 131_072; // 128 KB cap (covers multi-turn history safely while blocking abuse)

/**
 * Stateless POST /api/analyze endpoint.
 * Zero database persistence, zero raw-body logging, sliding-window rate
 * limiting, and strict raw payload byte-size cap by design.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const clientIp = extractClientIp(request);
  const rateDecision = analyzeRateLimiter.check(clientIp);
  const rateHeaders = buildRateLimitHeaders(rateDecision);

  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error:
          "Too many analysis requests from your connection. Please wait a few seconds and try again.",
      },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          ...rateHeaders,
        },
      },
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_RAW_BODY_BYTES) {
      return NextResponse.json(
        { error: "Request payload exceeds the 128 KB size limit." },
        {
          status: 413,
          headers: {
            "Cache-Control": "no-store, max-age=0",
            ...rateHeaders,
          },
        },
      );
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json(
      { error: "Unable to read request body." },
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          ...rateHeaders,
        },
      },
    );
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_RAW_BODY_BYTES) {
    return NextResponse.json(
      { error: "Request payload exceeds the 128 KB size limit." },
      {
        status: 413,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          ...rateHeaders,
        },
      },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          ...rateHeaders,
        },
      },
    );
  }

  const validation = validateAnalyzeRequest(rawBody);
  if (!validation.ok) {
    return NextResponse.json(
      {
        error: validation.error,
        ...(validation.details ? { details: validation.details } : {}),
      },
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          ...rateHeaders,
        },
      },
    );
  }

  try {
    const result = await executeAnalyzePipeline(validation.data);
    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        ...rateHeaders,
      },
    });
  } catch {
    return NextResponse.json(
      {
        error:
          "BriefReady encountered an unexpected error while analyzing this message. Please try again.",
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          ...rateHeaders,
        },
      },
    );
  }
}

import { NextResponse } from "next/server";
import {
  executeAnalyzePipeline,
  validateAnalyzeRequest,
} from "@/lib/ai/analyzePipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Stateless POST /api/analyze endpoint.
 * Zero database persistence and zero raw-body logging by design.
 */
export async function POST(request: Request): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const validation = validateAnalyzeRequest(rawBody);
  if (!validation.ok) {
    return NextResponse.json(
      {
        error: validation.error,
        ...(validation.details ? { details: validation.details } : {}),
      },
      { status: 400 },
    );
  }

  const result = await executeAnalyzePipeline(validation.data);
  return NextResponse.json(result, {
    status: 200,
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}

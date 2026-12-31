import { NextResponse } from "next/server";
import { getGeminiApiKey } from "@/lib/ai/geminiClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const aiConfigured = Boolean(getGeminiApiKey());
  return NextResponse.json(
    {
      ok: true,
      service: "briefready",
      mode: aiConfigured ? "live_ai" : "deterministic_fallback",
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}

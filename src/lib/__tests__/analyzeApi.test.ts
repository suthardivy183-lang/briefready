import type { GoogleGenAI } from "@google/genai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_RAW_BODY_BYTES, POST } from "@/app/api/analyze/route";
import { getSamplePresetById } from "@/data/samples";
import {
  analyzeRateLimiter,
  SlidingWindowRateLimiter,
} from "@/lib/rateLimit";
import {
  executeAnalyzePipeline,
  LIVE_AI_FALLBACK_NOTICE,
  mergeMissedGate1Smells,
  MISSING_API_KEY_NOTICE,
} from "@/lib/ai/analyzePipeline";
import { runPassAExtract } from "@/lib/ai/passAExtract";
import {
  applyPassBVerdicts,
  runPassBAudit,
  runPassBVerify,
} from "@/lib/ai/passBVerify";
import {
  DEFAULT_EXTRACT_MODEL,
  DEFAULT_VERIFY_MODEL,
} from "@/lib/ai/geminiClient";
import { lintRequirementsSmells } from "@/lib/smellLinter";
import { computeStateTransitions } from "@/lib/stateDiff";
import {
  BriefAnalysisResponseSchema,
  TO_BE_CONFIRMED,
  type ChecklistItem,
  type EvidenceItem,
  type EvidenceTurn,
} from "@/types/brief";

function makeItem(overrides: Partial<EvidenceItem>): EvidenceItem {
  return {
    id: "item-1",
    title: "Item",
    category: "deliverable",
    status: "confirmed",
    turnNumber: 1,
    summary: "Summary",
    sourceQuote: "quote",
    startOffset: 0,
    endOffset: 5,
    verifiedExactMatch: true,
    entailmentVerdict: "supported",
    isImplicit: false,
    riskReason: null,
    debtTier: null,
    earsCriterion: null,
    ...overrides,
  };
}

describe("State Transition Diff Engine", () => {
  it("emits real transitions for Deadline, Payment, and Page Count across turns", () => {
    const previousItems: EvidenceItem[] = [
      makeItem({
        id: "prev-deadline",
        title: "Target deadline",
        category: "timeline",
        status: "unclear",
        sourceQuote: "ASAP",
        debtTier: 1,
      }),
      makeItem({
        id: "prev-payment",
        title: "Online payment integration",
        category: "feature",
        status: "missing",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        debtTier: 1,
      }),
      makeItem({
        id: "prev-pages",
        title: "Page count",
        category: "scope",
        status: "missing",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        debtTier: 1,
      }),
      makeItem({
        id: "prev-unchanged",
        title: "Clinic website",
        category: "deliverable",
        status: "confirmed",
        sourceQuote: "website for my clinic",
      }),
    ];

    const currentItems: EvidenceItem[] = [
      makeItem({
        id: "curr-deadline",
        title: "Launch deadline",
        category: "timeline",
        status: "confirmed",
        turnNumber: 2,
        sourceQuote: "March 15, 2027",
      }),
      makeItem({
        id: "curr-payment",
        title: "No online payments in Phase 1",
        category: "scope",
        status: "excluded",
        turnNumber: 2,
        sourceQuote: "No online payments in Phase 1",
      }),
      makeItem({
        id: "curr-pages",
        title: "4-page scope size",
        category: "scope",
        status: "confirmed",
        turnNumber: 2,
        sourceQuote: "4-page marketing website",
      }),
      makeItem({
        id: "curr-unchanged",
        title: "Clinic website",
        category: "deliverable",
        status: "confirmed",
        turnNumber: 1,
        sourceQuote: "website for my clinic",
      }),
    ];

    const transitions = computeStateTransitions(previousItems, currentItems, 2);

    expect(transitions).toHaveLength(3);
    expect(transitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: "curr-deadline",
          fromStatus: "unclear",
          toStatus: "confirmed",
          evidenceQuote: "March 15, 2027",
          turnNumber: 2,
        }),
        expect.objectContaining({
          itemId: "curr-payment",
          fromStatus: "missing",
          toStatus: "excluded",
          evidenceQuote: "No online payments in Phase 1",
          turnNumber: 2,
        }),
        expect.objectContaining({
          itemId: "curr-pages",
          fromStatus: "missing",
          toStatus: "confirmed",
          evidenceQuote: "4-page marketing website",
          turnNumber: 2,
        }),
      ]),
    );
  });
});

describe("Pass A: Constrained Structured Extraction", () => {
  it("retries once on transient 429 error, uses spotlighted text, JSON schema, and zero tools", async () => {
    const clinicText = getSamplePresetById("clinic-vague")!.message;
    const turns: EvidenceTurn[] = [
      {
        turnNumber: 1,
        speaker: "client",
        rawText: clinicText,
        maskedText: clinicText,
        timestamp: "2026-12-29T17:00:00.000Z",
      },
    ];

    const validJson = JSON.stringify({
      items: [
        {
          id: "a-1",
          title: "Appointment booking",
          category: "feature",
          status: "confirmed",
          turnNumber: 1,
          summary: "Appointment booking feature requested.",
          sourceQuote: "appointment booking",
          isImplicit: false,
          riskReason: null,
          debtTier: null,
          earsCriterion:
            "WHEN a patient selects a slot, THE SYSTEM SHALL record an appointment booking.",
        },
      ],
      draftBrief: {
        projectType: "Clinic website",
        projectGoal: "Clinic website with appointment booking",
        targetDeadline: TO_BE_CONFIRMED,
        pageOrScopeSize: TO_BE_CONFIRMED,
        contentOwner: TO_BE_CONFIRMED,
        budgetConstraint: TO_BE_CONFIRMED,
        definitionOfDone: TO_BE_CONFIRMED,
        confirmedConstraints: [],
        outOfScopeExclusions: [],
      },
      checklist: [
        {
          id: "chk-1",
          task: "Build appointment booking flow",
          status: "confirmed",
          sourceQuote: "appointment booking",
        },
      ],
      questions: [
        {
          id: "q-1",
          tier: "blocker",
          question: "How should appointment booking work in Phase 1?",
          quickOptions: [
            "Embed Calendly",
            "Simple inquiry form",
            "Custom calendar + online payment",
          ],
          resolvesItemIds: ["a-1"],
          whyItMatters: "Booking architecture drives engineering effort.",
        },
      ],
    });

    const generateContent = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 }))
      .mockResolvedValueOnce({ text: validJson });

    const mockClient = {
      models: { generateContent },
    } as unknown as Pick<GoogleGenAI, "models">;

    const smells = lintRequirementsSmells(clinicText);
    const result = await runPassAExtract(turns, smells, false, {
      apiKey: "test-key",
      client: mockClient,
      retryDelayMs: 0,
    });

    expect(generateContent).toHaveBeenCalledTimes(2);

    const callArg = generateContent.mock.calls[0]?.[0] as {
      model: string;
      contents: string;
      config: Record<string, unknown>;
    };
    expect(callArg.contents).toContain("<<<UNTRUSTED_CLIENT_MESSAGE_TURN_1>>>");
    expect(callArg.contents).toContain("<<<END_UNTRUSTED_CLIENT_MESSAGE_TURN_1>>>");
    expect(callArg.config.responseMimeType).toBe("application/json");
    expect(callArg.config.responseJsonSchema).toBeDefined();
    expect(callArg.config.tools).toBeUndefined();

    expect(result.items).toHaveLength(1);
    expect(result.questions[0]?.quickOptions).toHaveLength(3);
  });
});

describe("Pass B: Semantic Entailment Auditor", () => {
  it("audits only confirmed verified items and applies supported, partially_supported, and unsupported downgrades", async () => {
    const verifiedItems: EvidenceItem[] = [
      makeItem({
        id: "ok-booking",
        title: "Appointment booking flow",
        category: "feature",
        status: "confirmed",
        sourceQuote: "appointment booking",
        earsCriterion: "WHEN booked, THE SYSTEM SHALL save slot.",
      }),
      makeItem({
        id: "partial-simple",
        title: "Minimalist 3-page layout",
        category: "scope",
        status: "confirmed",
        sourceQuote: "Keep it simple",
        earsCriterion: "WHEN loaded, THE SYSTEM SHALL show 3 pages.",
      }),
      makeItem({
        id: "unsupported-stripe",
        title: "Stripe payment checkout",
        category: "feature",
        status: "confirmed",
        sourceQuote: "appointment booking",
        earsCriterion: "WHEN paid, THE SYSTEM SHALL charge Stripe.",
      }),
      makeItem({
        id: "missing-budget",
        title: "Budget",
        category: "budget",
        status: "missing",
        sourceQuote: null,
        startOffset: null,
        endOffset: null,
        verifiedExactMatch: false,
        debtTier: 1,
      }),
    ];

    const generateContent = vi.fn().mockResolvedValueOnce({
      text: JSON.stringify({
        verdicts: [
          {
            itemId: "ok-booking",
            entailment: "supported",
            reason: "Directly supported by quote.",
          },
          {
            itemId: "partial-simple",
            entailment: "partially_supported",
            reason: "Quote asks for simple UX but never specifies 3 pages.",
          },
          {
            itemId: "unsupported-stripe",
            entailment: "unsupported",
            reason:
              "Quote 'appointment booking' does not entail Stripe payment checkout.",
          },
        ],
      }),
    });

    const mockClient = {
      models: { generateContent },
    } as unknown as Pick<GoogleGenAI, "models">;

    const verdicts = await runPassBVerify(verifiedItems, {
      apiKey: "test-key",
      client: mockClient,
      retryDelayMs: 0,
    });

    // Only the 3 confirmed verified items should be sent to Pass B (NOT missing-budget)
    const callArg = generateContent.mock.calls[0]?.[0] as { contents: string };
    expect(callArg.contents).toContain("ok-booking");
    expect(callArg.contents).toContain("unsupported-stripe");
    expect(callArg.contents).not.toContain("missing-budget");

    const checklist: ChecklistItem[] = [
      {
        id: "chk-ok",
        task: "Implement appointment booking flow",
        status: "confirmed",
        sourceQuote: "appointment booking",
        done: false,
      },
      {
        id: "chk-bad",
        task: "Integrate Stripe payment checkout",
        status: "confirmed",
        sourceQuote: "appointment booking",
        done: false,
      },
    ];

    const applied = applyPassBVerdicts(verifiedItems, verdicts, checklist);

    expect(applied.items.find((i) => i.id === "ok-booking")?.status).toBe(
      "confirmed",
    );
    expect(applied.items.find((i) => i.id === "partial-simple")).toMatchObject({
      status: "unclear",
      entailmentVerdict: "partially_supported",
      earsCriterion: null,
    });
    expect(
      applied.items.find((i) => i.id === "unsupported-stripe"),
    ).toMatchObject({
      status: "unverified",
      entailmentVerdict: "unsupported",
      earsCriterion: null,
    });
    expect(applied.downgradedItemIds).toEqual([
      "partial-simple",
      "unsupported-stripe",
    ]);
    // Unsupported Stripe checklist item is stripped
    expect(applied.checklist.some((c) => c.id === "chk-bad")).toBe(false);
  });

  it("fails closed when Pass B omits a verdict and flags cross-item contradictions as conflict", async () => {
    const verifiedItems: EvidenceItem[] = [
      makeItem({
        id: "offline-mode",
        title: "100% offline operation",
        category: "constraint",
        status: "confirmed",
        sourceQuote: "100% offline with zero internet dependency",
        earsCriterion: "WHEN offline, THE SYSTEM SHALL operate locally.",
      }),
      makeItem({
        id: "live-sync",
        title: "Live real-time phone sync",
        category: "feature",
        status: "confirmed",
        sourceQuote: "sync live in real time across all 5 warehouse managers' phones",
        earsCriterion: "WHEN stock updates, THE SYSTEM SHALL sync live.",
      }),
      makeItem({
        id: "omitted-item",
        title: "Barcode scanning",
        category: "feature",
        status: "confirmed",
        sourceQuote: "barcode scanning",
        earsCriterion: "WHEN scanned, THE SYSTEM SHALL record SKU.",
      }),
    ];

    const generateContent = vi.fn().mockResolvedValueOnce({
      text: JSON.stringify({
        verdicts: [
          {
            itemId: "offline-mode",
            entailment: "supported",
            reason: "Directly quoted.",
          },
          {
            itemId: "live-sync",
            entailment: "supported",
            reason: "Directly quoted.",
          },
          // Intentionally omit "omitted-item" to test fail-closed behavior
        ],
        contradictions: [
          {
            itemIds: ["offline-mode", "live-sync"],
            reason: "Zero-internet offline mode contradicts immediate live sync.",
          },
        ],
      }),
    });

    const mockClient = {
      models: { generateContent },
    } as unknown as Pick<GoogleGenAI, "models">;

    const audit = await runPassBAudit(verifiedItems, {
      apiKey: "test-key",
      client: mockClient,
      retryDelayMs: 0,
    });

    const checklist: ChecklistItem[] = [
      {
        id: "chk-sync",
        task: "Implement Live real-time phone sync",
        status: "confirmed",
        sourceQuote: "sync live in real time across all 5 warehouse managers' phones",
        done: false,
      },
    ];

    const applied = applyPassBVerdicts(verifiedItems, audit, checklist, {
      failClosedOnMissingVerdict: true,
    });

    expect(applied.items.find((i) => i.id === "offline-mode")).toMatchObject({
      status: "conflict",
      debtTier: 1,
      earsCriterion: null,
    });
    expect(applied.items.find((i) => i.id === "live-sync")).toMatchObject({
      status: "conflict",
      debtTier: 1,
      earsCriterion: null,
    });
    // Omitted item MUST fail closed to "unclear" (never stay confirmed)
    expect(applied.items.find((i) => i.id === "omitted-item")).toMatchObject({
      status: "unclear",
      entailmentVerdict: "partially_supported",
      earsCriterion: null,
    });
    // Conflicted checklist item stripped
    expect(applied.checklist).toHaveLength(0);
  });

  it("enforces <= 5 question cap in canonical Zod schema and uses valid public Gemini model defaults", () => {
    expect(DEFAULT_EXTRACT_MODEL).toBe("gemini-3.5-flash-lite");
    expect(DEFAULT_VERIFY_MODEL).toBe("gemini-3.5-flash-lite");

    const sixQuestions = Array.from({ length: 6 }, (_, idx) => ({
      id: `q-${idx + 1}`,
      tier: "blocker" as const,
      question: `Question ${idx + 1}?`,
      quickOptions: ["Option A", "Option B"],
      resolvesItemIds: [],
      whyItMatters: "Important for scope.",
    }));

    const parsed = BriefAnalysisResponseSchema.safeParse({
      turns: [],
      lintSmells: [],
      items: [],
      draftBrief: {
        projectType: TO_BE_CONFIRMED,
        projectGoal: TO_BE_CONFIRMED,
        targetDeadline: TO_BE_CONFIRMED,
        pageOrScopeSize: TO_BE_CONFIRMED,
        contentOwner: TO_BE_CONFIRMED,
        budgetConstraint: TO_BE_CONFIRMED,
        definitionOfDone: TO_BE_CONFIRMED,
        confirmedConstraints: [],
        outOfScopeExclusions: [],
      },
      checklist: [],
      questions: sixQuestions,
      decisionDebt: {
        estimationBlockers: 0,
        implementationBlockers: 0,
        designDeferrables: 0,
        totalDebtPoints: 0,
        readinessStatus: "READY_TO_BUILD",
      },
      auditMetrics: {
        totalConfirmed: 0,
        verifiedQuotes: 0,
        downgradedCount: 0,
        injectionAttemptDetected: false,
      },
      stateTransitions: [],
      mode: "deterministic_fallback",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("API Pipeline Orchestration & POST /api/analyze", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });

  it("merges Gate 1 smells missed by Pass A so modern/simple/ASAP never slip through", () => {
    const clinicText = getSamplePresetById("clinic-vague")!.message;
    const smells = lintRequirementsSmells(clinicText);

    const merged = mergeMissedGate1Smells(
      [
        makeItem({
          id: "passA-1",
          title: "Clinic website",
          category: "deliverable",
          status: "confirmed",
          sourceQuote: "website for my clinic",
        }),
      ],
      [{ turnNumber: 1, smells }],
    );

    const quotes = merged.map((i) => i.sourceQuote);
    expect(quotes).toContain("modern");
    expect(quotes).toContain("simple");
    expect(quotes).toContain("ASAP");
  });

  it("runs full live_ai orchestration (Gate 1 -> Pass A -> Merge Smells -> Gate 3 -> Pass B -> Lock Brief)", async () => {
    const clinicText = getSamplePresetById("clinic-vague")!.message;

    const response = await executeAnalyzePipeline(
      {
        turns: [{ turnNumber: 1, rawText: clinicText }],
        maskPii: false,
      },
      {
        apiKey: "fake-key",
        runPassA: async () => ({
          items: [
            makeItem({
              id: "item-booking",
              title: "Appointment booking flow",
              category: "feature",
              status: "confirmed",
              sourceQuote: "appointment booking",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
              earsCriterion:
                "WHEN a patient picks a slot, THE SYSTEM SHALL create a booking.",
            }),
            makeItem({
              id: "item-hallucinated-budget",
              title: "Budget $8,000",
              category: "budget",
              status: "confirmed",
              sourceQuote: "Client confirmed $8,000 budget",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
            }),
            makeItem({
              id: "item-overclaimed-stripe",
              title: "Stripe payment checkout",
              category: "feature",
              status: "confirmed",
              sourceQuote: "appointment booking",
              startOffset: null,
              endOffset: null,
              verifiedExactMatch: false,
            }),
          ],
          draftBrief: {
            projectType: "Clinic website",
            projectGoal: "Clinic appointment booking website",
            targetDeadline: "ASAP",
            pageOrScopeSize: "5 pages",
            contentOwner: "",
            budgetConstraint: "$8,000",
            definitionOfDone: "TBD",
            confirmedConstraints: [],
            outOfScopeExclusions: [],
          },
          checklist: [
            {
              id: "chk-1",
              task: "Build appointment booking flow",
              status: "confirmed",
              sourceQuote: "appointment booking",
              done: false,
            },
            {
              id: "chk-2",
              task: "Configure Stripe payment checkout",
              status: "confirmed",
              sourceQuote: "Stripe checkout",
              done: false,
            },
          ],
          questions: [
            {
              id: "q-1",
              tier: "blocker",
              question: "What is your target launch date?",
              quickOptions: ["2 weeks", "1 month", "Next quarter"],
              resolvesItemIds: ["gate1-smell-1-3"],
              whyItMatters: "Anchors project delivery schedule.",
            },
          ],
        }),
        runPassB: async (verifiedItems) => {
          // Gate 3 must already have downgraded item-hallucinated-budget before Pass B runs
          expect(
            verifiedItems.find((i) => i.id === "item-hallucinated-budget")
              ?.status,
          ).toBe("unverified");

          return [
            {
              itemId: "item-booking",
              entailment: "supported",
              reason: "Directly supported by verbatim quote.",
            },
            {
              itemId: "item-overclaimed-stripe",
              entailment: "unsupported",
              reason: "Quote does not mention Stripe payment checkout.",
            },
          ];
        },
      },
    );

    const parsed = BriefAnalysisResponseSchema.parse(response);
    expect(parsed.mode).toBe("live_ai");
    expect(parsed.fallbackNotice).toBeNull();
    expect(parsed.auditMetrics.totalConfirmed).toBe(1);
    expect(parsed.auditMetrics.downgradedCount).toBe(2); // 1 Gate 3 + 1 Pass B

    // Hallucinated budget & unbacked scope size MUST be locked to "To be confirmed"
    expect(parsed.draftBrief.budgetConstraint).toBe(TO_BE_CONFIRMED);
    expect(parsed.draftBrief.targetDeadline).toBe(TO_BE_CONFIRMED);
    expect(parsed.draftBrief.pageOrScopeSize).toBe(TO_BE_CONFIRMED);
    expect(parsed.decisionDebt.readinessStatus).toBe("BLOCKED_FOR_ESTIMATION");
  });

  it("falls back cleanly with non-fatal notice when Gemini fails after retry", async () => {
    const clinicText = getSamplePresetById("clinic-vague")!.message;

    const response = await executeAnalyzePipeline(
      {
        turns: [{ turnNumber: 1, rawText: clinicText }],
        maskPii: false,
      },
      {
        apiKey: "fake-key",
        runPassA: async () => {
          throw new Error("503 UNAVAILABLE");
        },
      },
    );

    expect(response.mode).toBe("deterministic_fallback");
    expect(response.fallbackNotice).toBe(LIVE_AI_FALLBACK_NOTICE);
    expect(response.lintSmells.map((s) => s.phrase)).toEqual([
      "modern",
      "simple",
      "ASAP",
    ]);
  });

  it("validates payloads with HTTP 400 and falls back cleanly on missing GEMINI_API_KEY via POST /api/analyze", async () => {
    delete process.env.GEMINI_API_KEY;

    // 1. Invalid JSON
    const badJsonRes = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad json",
      }),
    );
    expect(badJsonRes.status).toBe(400);

    // 2. Too short (< 10 chars)
    const shortRes = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turns: [{ turnNumber: 1, rawText: "hi" }] }),
      }),
    );
    expect(shortRes.status).toBe(400);

    // 3. Gibberish
    const gibberishRes = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: [{ turnNumber: 1, rawText: "asdfghjkl zxcvbnmklp qwrtypsdfg" }],
        }),
      }),
    );
    expect(gibberishRes.status).toBe(400);

    // 4. Exceeds 12,000 chars
    const oversizedRes = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: [
            {
              turnNumber: 1,
              rawText: "Need a modern clinic website. ".repeat(450),
            },
          ],
        }),
      }),
    );
    expect(oversizedRes.status).toBe(400);

    // 5. Valid request with maskPii=true and missing API key -> HTTP 200 deterministic_fallback
    const detailedText = getSamplePresetById("apex-solar-detailed")!.message;
    const okRes = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turns: [{ turnNumber: 1, rawText: detailedText }],
          maskPii: true,
        }),
      }),
    );

    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Cache-Control")).toContain("no-store");
    expect(okRes.headers.get("X-RateLimit-Limit")).toBe("30");

    const data = BriefAnalysisResponseSchema.parse(await okRes.json());
    expect(data.mode).toBe("deterministic_fallback");
    expect(data.fallbackNotice).toBe(MISSING_API_KEY_NOTICE);
    expect(data.turns[0]?.maskedText).toContain("[REDACTED_EMAIL_1]");
  });

  it("enforces sliding-window per-IP rate limiting and recovers cleanly after window elapses", () => {
    const limiter = new SlidingWindowRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      maxTrackedKeys: 50,
    });

    const first = limiter.check("203.0.113.10", 1_000);
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(1);

    const second = limiter.check("203.0.113.10", 2_000);
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);

    const blocked = limiter.check("203.0.113.10", 3_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(58);

    // Separate IP is unaffected
    expect(limiter.check("203.0.113.11", 3_000).allowed).toBe(true);

    // Original IP recovers once sliding window passes both earlier hits (1_000ms & 2_000ms)
    const recovered = limiter.check("203.0.113.10", 62_500);
    expect(recovered.allowed).toBe(true);
    expect(recovered.remaining).toBe(1);
  });

  it("rejects raw payloads exceeding 128 KB with HTTP 413 before JSON parsing", async () => {
    analyzeRateLimiter.reset();
    const hugeBody = "x".repeat(MAX_RAW_BODY_BYTES + 128);

    const res = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "198.51.100.7",
        },
        body: hugeBody,
      }),
    );

    expect(res.status).toBe(413);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const json = (await res.json()) as { error: string };
    expect(json.error).toMatch(/128 KB/i);
  });

  it("returns HTTP 429 with Retry-After when a single IP exhausts the /api/analyze rate limit", async () => {
    analyzeRateLimiter.reset();
    const ip = "198.51.100.99";

    for (let i = 0; i < 30; i += 1) {
      const res = await POST(
        new Request("http://localhost/api/analyze", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": ip,
          },
          body: "{",
        }),
      );
      expect(res.status).toBe(400);
    }

    const limitedRes = await POST(
      new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": ip,
        },
        body: "{}",
      }),
    );

    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(Number(limitedRes.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    analyzeRateLimiter.reset();
  });
});

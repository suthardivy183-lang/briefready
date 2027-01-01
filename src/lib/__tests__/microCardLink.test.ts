import { describe, expect, it } from "vitest";
import { encode as encodeQr } from "uqr";
import {
  buildShareableReplyUrl,
  decodeMicroCardPayload,
  encodeMicroCardPayload,
} from "@/lib/microCardLink";
import type { ClientQuestion } from "@/types/brief";

const SAMPLE_QUESTIONS: ClientQuestion[] = [
  {
    id: "q-scope",
    tier: "blocker",
    question: "How many pages should be included in Phase 1?",
    quickOptions: ["Single landing page (1 page)", "3–5 core pages"],
    resolvesItemIds: ["item-scope"],
    whyItMatters: "Locked page count enables fixed pricing.",
  },
  {
    id: "q-budget",
    tier: "blocker",
    question: "What budget range is approved — ₹ or £?",
    quickOptions: ["₹45,000 – ₹80,000", "£2,500 – £5,000"],
    resolvesItemIds: ["item-budget"],
    whyItMatters: "Budget guides build vs. embed architecture.",
  },
];

describe("Zero-DB Shareable Client Micro-Card Link (microCardLink)", () => {
  it("round-trips UTF-8 questions via URL fragment (#q=) so payloads never hit server logs", () => {
    const url = buildShareableReplyUrl(
      "https://briefready-hazel-sigma.vercel.app/",
      SAMPLE_QUESTIONS,
      "Clinic Website",
    );

    expect(url).toContain("https://briefready-hazel-sigma.vercel.app/reply#q=");
    expect(url).not.toContain("?q=");

    const hash = url.slice(url.indexOf("#"));
    const decoded = decodeMicroCardPayload(hash);

    expect(decoded).not.toBeNull();
    expect(decoded?.projectLabel).toBe("Clinic Website");
    expect(decoded?.questions).toHaveLength(2);
    expect(decoded?.questions[1]?.question).toContain("₹ or £");
    expect(decoded?.questions[1]?.quickOptions[0]).toBe("₹45,000 – ₹80,000");
  });

  it("caps encoded questions at 5 and safely rejects malformed or empty tokens", () => {
    const sevenQuestions: ClientQuestion[] = Array.from(
      { length: 7 },
      (_, idx) => ({
        id: `q-${idx + 1}`,
        tier: "blocker",
        question: `Decision ${idx + 1}?`,
        quickOptions: ["Option A", "Option B"],
        resolvesItemIds: [],
        whyItMatters: "Matters for quoting.",
      }),
    );

    const token = encodeMicroCardPayload(sevenQuestions);
    const decoded = decodeMicroCardPayload(`#q=${token}`);
    expect(decoded?.questions).toHaveLength(5);

    expect(decodeMicroCardPayload("")).toBeNull();
    expect(decodeMicroCardPayload("#q=not-valid-base64!!!")).toBeNull();
    expect(decodeMicroCardPayload("#q=e30")).toBeNull();
  });

  it("compacts 5 verbose live questions to fit cleanly inside a scannable ECC M QR code without throwing", () => {
    const verboseQuestions: ClientQuestion[] = Array.from(
      { length: 5 },
      (_, idx) => ({
        id: `q-verbose-${idx + 1}`,
        tier: idx < 3 ? "blocker" : "important",
        question: `Detailed clarification question ${idx + 1}: what exact architecture, milestone boundaries, integrations, and approval gates should we lock for Phase 1?`,
        quickOptions: [
          "Full custom enterprise architecture with multi-role approvals and audit logging",
          "Lean Phase 1 MVP with core workflows and phased Phase 2 enhancements",
          "Standard integrated workflow using third-party SaaS embeds and webhooks",
          "Defer detailed integration architecture until discovery sprint sign-off",
        ],
        resolvesItemIds: [`item-${idx + 1}`],
        whyItMatters:
          "Explicitly locking this decision prevents multi-week scope creep, misquoted effort, and handoff disputes during implementation.",
      }),
    );

    const qrUrl = buildShareableReplyUrl(
      "https://briefready-hazel-sigma.vercel.app",
      verboseQuestions,
      "Enterprise Dealer Portal",
      { maxUrlLength: 1850 },
    );

    expect(qrUrl.length).toBeLessThanOrEqual(1850);
    // Must encode cleanly in uqr at ECC M without throwing "Data too long"
    const matrix = encodeQr(qrUrl, { ecc: "M", border: 2 });
    expect(matrix.size).toBeGreaterThan(20);

    // Must decode cleanly from either full URL or hash fragment
    const decodedFromFullUrl = decodeMicroCardPayload(qrUrl);
    expect(decodedFromFullUrl).not.toBeNull();
    expect(decodedFromFullUrl?.questions).toHaveLength(5);
  });

  it("defensively sanitizes incomplete questions so Share Link and QR Code never throw", () => {
    const incompleteQuestion: ClientQuestion = {
      id: "",
      tier: "important",
      question: "Confirm asset handoff?",
      quickOptions: ["Only one option", "   "],
      resolvesItemIds: [],
      whyItMatters: "",
    };

    const url = buildShareableReplyUrl("http://localhost:3000", [
      incompleteQuestion,
    ]);
    const decoded = decodeMicroCardPayload(url);
    expect(decoded).not.toBeNull();
    expect(decoded?.questions[0]?.quickOptions.length).toBeGreaterThanOrEqual(2);
    expect(decoded?.questions[0]?.whyItMatters.length).toBeGreaterThan(0);
  });
});

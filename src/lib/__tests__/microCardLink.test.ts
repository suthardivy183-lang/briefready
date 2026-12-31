import { describe, expect, it } from "vitest";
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
});

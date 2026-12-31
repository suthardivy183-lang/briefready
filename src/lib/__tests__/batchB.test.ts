import { describe, expect, it } from "vitest";
import { encode as encodeQr } from "uqr";
import { getSamplePresetById } from "@/data/samples";
import {
  buildSavedBriefEntry,
  deriveBriefTitle,
  MAX_BRIEF_HISTORY_ENTRIES,
  upsertHistoryEntry,
} from "@/hooks/useBriefHistory";
import { EMPTY_BRIEF_SESSION } from "@/hooks/useBriefPersistence";
import {
  buildAuditCertificate,
  formatAuditCertificateJson,
} from "@/lib/auditProof";
import {
  buildShareableBriefUrl,
  buildSignOffReceiptText,
  computeScopeFingerprint,
  decodeBriefSignOffPayload,
  encodeBriefSignOffPayload,
  MAX_BRIEF_SIGNOFF_TOKEN_LENGTH,
} from "@/lib/briefSignOffLink";
import { runDeterministicFallback } from "@/lib/deterministicFallback";

describe("Batch B: Telemetry, Audit Proof, Client Sign-Off, QR & Local History", () => {
  it("populates pipelineTelemetry and generates a privacy-safe verifiable Audit Proof JSON certificate", () => {
    const rawWithPii =
      "Build a 4-page clinic website for Dr. Rao. Email dr.rao@clinic.in or call +91 98765 43210. Stripe key sk_live_998877665544332211.";
    const analysis = runDeterministicFallback({
      turns: [{ turnNumber: 1, rawText: rawWithPii }],
      maskPii: true,
    });

    expect(analysis.pipelineTelemetry).toBeDefined();
    expect(analysis.pipelineTelemetry!.gate1Ms).toBeGreaterThanOrEqual(0);
    expect(analysis.pipelineTelemetry!.gate3Ms).toBeGreaterThanOrEqual(0);
    expect(analysis.pipelineTelemetry!.totalMs).toBeGreaterThanOrEqual(0);
    expect(analysis.pipelineTelemetry!.extractModel).toBe(
      "deterministic_offline",
    );

    const cert = buildAuditCertificate(analysis);
    expect(cert.schemaVersion).toBe("1.0");
    expect(cert.maskedPrivacyActive).toBe(true);
    expect(cert.turnsCount).toBe(1);
    expect(cert.verifiedEvidence.length).toBe(analysis.items.length);

    const json = formatAuditCertificateJson(analysis);
    expect(json).not.toContain("dr.rao@clinic.in");
    expect(json).not.toContain("98765 43210");
    expect(json).not.toContain("sk_live_998877665544332211");
  });

  it("round-trips zero-DB #b= Client Sign-Off links with deterministic BR-XXXXXXXX fingerprints and receipt text", () => {
    const detailed = getSamplePresetById("apex-solar-detailed")!.message;
    const analysis = runDeterministicFallback(detailed);

    const token = encodeBriefSignOffPayload({
      draftBrief: analysis.draftBrief,
      decisionDebt: analysis.decisionDebt,
      checklist: analysis.checklist,
      items: analysis.items,
    });
    const decoded = decodeBriefSignOffPayload(`#b=${token}`);

    expect(decoded).not.toBeNull();
    expect(decoded!.draftBrief.projectType).toBe(
      analysis.draftBrief.projectType,
    );
    expect(decoded!.draftBrief.outOfScopeExclusions).toEqual(
      analysis.draftBrief.outOfScopeExclusions,
    );

    const fp1 = computeScopeFingerprint(decoded!);
    const fp2 = computeScopeFingerprint(decoded!);
    expect(fp1).toMatch(/^BR-[0-9A-F]{8}$/);
    expect(fp1).toBe(fp2);

    // Changing scope or exclusions must alter the scope fingerprint
    const mutated = {
      ...decoded!,
      draftBrief: {
        ...decoded!.draftBrief,
        outOfScopeExclusions: [
          ...decoded!.draftBrief.outOfScopeExclusions,
          "No mobile app",
        ],
      },
    };
    expect(computeScopeFingerprint(mutated)).not.toBe(fp1);

    const receipt = buildSignOffReceiptText(
      decoded!,
      "Priya Nair (Marketing Lead)",
      "2027-01-01T12:00:00.000Z",
    );
    expect(receipt).toContain(fp1);
    expect(receipt).toContain("Priya Nair (Marketing Lead)");
    expect(receipt).toContain(decoded!.draftBrief.projectType);
  });

  it("rejects malformed or oversized #b= sign-off tokens and fits URLs safely into scannable uqr QR codes", () => {
    expect(decodeBriefSignOffPayload("")).toBeNull();
    expect(decodeBriefSignOffPayload("#b=not-valid-json-token")).toBeNull();
    expect(
      decodeBriefSignOffPayload("a".repeat(MAX_BRIEF_SIGNOFF_TOKEN_LENGTH + 10)),
    ).toBeNull();

    const dense = getSamplePresetById("apex-solar-detailed")!.message;
    const analysis = runDeterministicFallback(dense);
    const qrSafeUrl = buildShareableBriefUrl(
      "https://briefready-hazel-sigma.vercel.app",
      {
        draftBrief: analysis.draftBrief,
        decisionDebt: analysis.decisionDebt,
        checklist: analysis.checklist,
        items: analysis.items,
      },
      { maxUrlLength: 2_250 },
    );

    expect(qrSafeUrl.startsWith("https://briefready-hazel-sigma.vercel.app/brief#b=")).toBe(
      true,
    );
    expect(qrSafeUrl.length).toBeLessThanOrEqual(2_250);

    // Confirm uqr encodes the URL cleanly without throwing "Data too long"
    const qr = encodeQr(qrSafeUrl, { ecc: "M", border: 2 });
    expect(qr.size).toBeGreaterThan(20);
  });

  it("deduplicates, orders newest-first, and caps local multi-brief history at 8 entries", () => {
    const clinicMsg = getSamplePresetById("clinic-vague")!.message;
    const clinicAnalysis = runDeterministicFallback(clinicMsg);

    const makeSession = (label: string) => ({
      ...EMPTY_BRIEF_SESSION,
      message: label,
      analysis: {
        ...clinicAnalysis,
        draftBrief: {
          ...clinicAnalysis.draftBrief,
          projectType: label,
        },
      },
    });

    expect(deriveBriefTitle(makeSession("Clinic Booking Site"))).toBe(
      "Clinic Booking Site",
    );

    let history = [] as ReturnType<typeof upsertHistoryEntry>;
    for (let i = 1; i <= MAX_BRIEF_HISTORY_ENTRIES + 3; i += 1) {
      const entry = buildSavedBriefEntry(
        `brief-${i}`,
        makeSession(`Project #${i}`),
        `2027-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
      )!;
      history = upsertHistoryEntry(history, entry);
    }

    expect(history).toHaveLength(MAX_BRIEF_HISTORY_ENTRIES);
    expect(history[0]?.id).toBe(`brief-${MAX_BRIEF_HISTORY_ENTRIES + 3}`);

    // Updating an existing brief moves it to the top without creating a duplicate
    const updatedExisting = buildSavedBriefEntry(
      "brief-6",
      makeSession("Project #6 — Updated Turn 2"),
      "2027-01-01T01:00:00.000Z",
    )!;
    history = upsertHistoryEntry(history, updatedExisting);
    expect(history).toHaveLength(MAX_BRIEF_HISTORY_ENTRIES);
    expect(history[0]?.id).toBe("brief-6");
    expect(history[0]?.title).toBe("Project #6 — Updated Turn 2");
    expect(history.filter((e) => e.id === "brief-6")).toHaveLength(1);
  });
});

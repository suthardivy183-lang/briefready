import type {
  AnalysisMode,
  AuditMetrics,
  BriefAnalysisResponse,
  DebtTier,
  DecisionDebt,
  EntailmentVerdict,
  ItemCategory,
  ItemStatus,
  PipelineTelemetry,
} from "@/types/brief";

export interface AuditEvidenceRecord {
  id: string;
  title: string;
  category: ItemCategory;
  status: ItemStatus;
  turnNumber: number;
  verifiedExactMatch: boolean;
  entailmentVerdict: EntailmentVerdict;
  offsets: [number, number] | null;
  sourceQuote: string | null;
  debtTier: DebtTier | null;
}

export interface AuditCertificate {
  schemaVersion: "1.0";
  generatedAt: string;
  service: "BriefReady Assumption Firewall";
  mode: AnalysisMode;
  models: {
    extractModel: string;
    verifyModel: string;
  };
  pipelineTelemetry: PipelineTelemetry | null;
  auditMetrics: AuditMetrics;
  decisionDebt: DecisionDebt;
  turnsCount: number;
  maskedPrivacyActive: boolean;
  verifiedEvidence: AuditEvidenceRecord[];
}

function detectMaskedPrivacyActive(analysis: BriefAnalysisResponse): boolean {
  const turnMasked = analysis.turns.some(
    (turn) =>
      turn.maskedText !== turn.rawText ||
      turn.rawText.includes("[REDACTED_") ||
      turn.maskedText.includes("[REDACTED_"),
  );
  if (turnMasked) {
    return true;
  }

  return analysis.items.some(
    (item) =>
      item.sourceQuote !== null && item.sourceQuote.includes("[REDACTED_"),
  );
}

/**
 * Pure, deterministic Audit Proof Certificate builder.
 * References ONLY the already-masked `analysis.turns` metadata and `analysis.items`
 * evidence records — never raw unmasked client messages.
 */
export function buildAuditCertificate(
  analysis: BriefAnalysisResponse,
  generatedAt?: string | Date,
): AuditCertificate {
  const resolvedGeneratedAt =
    generatedAt instanceof Date
      ? generatedAt.toISOString()
      : typeof generatedAt === "string" && generatedAt.trim().length > 0
        ? generatedAt
        : (analysis.turns[analysis.turns.length - 1]?.timestamp ??
          new Date(0).toISOString());

  const defaultModel =
    analysis.mode === "deterministic_fallback"
      ? "deterministic_offline"
      : "unknown";

  const models = {
    extractModel: analysis.pipelineTelemetry?.extractModel ?? defaultModel,
    verifyModel: analysis.pipelineTelemetry?.verifyModel ?? defaultModel,
  };

  return {
    schemaVersion: "1.0",
    generatedAt: resolvedGeneratedAt,
    service: "BriefReady Assumption Firewall",
    mode: analysis.mode,
    models,
    pipelineTelemetry: analysis.pipelineTelemetry
      ? { ...analysis.pipelineTelemetry }
      : null,
    auditMetrics: { ...analysis.auditMetrics },
    decisionDebt: { ...analysis.decisionDebt },
    turnsCount: analysis.turns.length,
    maskedPrivacyActive: detectMaskedPrivacyActive(analysis),
    verifiedEvidence: analysis.items.map((item) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      status: item.status,
      turnNumber: item.turnNumber,
      verifiedExactMatch: item.verifiedExactMatch,
      entailmentVerdict: item.entailmentVerdict,
      offsets:
        item.startOffset !== null && item.endOffset !== null
          ? [item.startOffset, item.endOffset]
          : null,
      sourceQuote: item.sourceQuote,
      debtTier: item.debtTier,
    })),
  };
}

/**
 * Formats a deterministic, human-readable JSON Audit Proof Certificate.
 */
export function formatAuditCertificateJson(
  analysis: BriefAnalysisResponse,
  generatedAt?: string | Date,
): string {
  return JSON.stringify(buildAuditCertificate(analysis, generatedAt), null, 2);
}

/**
 * Triggers a pure client-side JSON file download of the Audit Proof Certificate.
 */
export function downloadAuditCertificate(
  analysis: BriefAnalysisResponse,
): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  const certificate = buildAuditCertificate(analysis);
  const json = JSON.stringify(certificate, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const dateStamp = certificate.generatedAt.slice(0, 10).replace(/[^0-9-]/g, "");
  const filename = dateStamp
    ? `briefready-audit-proof-${dateStamp}.json`
    : "briefready-audit-proof.json";

  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

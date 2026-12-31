import { z } from "zod";
import {
  ChecklistItemStatusSchema,
  DraftBriefSchema,
  ReadinessStatusSchema,
  TO_BE_CONFIRMED,
  type ChecklistItemStatus,
  type DecisionDebt,
  type DraftBrief,
  type EvidenceItem,
  type ReadinessStatus,
} from "@/types/brief";

export const MAX_BRIEF_SIGNOFF_TOKEN_LENGTH = 24_000 as const;
export const MAX_SHAREABLE_CHECKLIST_ITEMS = 20 as const;
export const MAX_SHAREABLE_CONFIRMED_QUOTES = 20 as const;
const MAX_SHAREABLE_LIST_ITEMS = 20 as const;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export const ShareableChecklistItemSchema = z.object({
  task: z.string().min(1).max(320),
  status: ChecklistItemStatusSchema,
  sourceQuote: z.string().max(400).nullable(),
});
export type ShareableChecklistItem = z.infer<
  typeof ShareableChecklistItemSchema
>;

export const ShareableConfirmedQuoteSchema = z.object({
  title: z.string().min(1).max(180),
  category: z.string().min(1).max(40),
  sourceQuote: z.string().min(1).max(420),
});
export type ShareableConfirmedQuote = z.infer<
  typeof ShareableConfirmedQuoteSchema
>;

export const ShareableDecisionDebtSchema = z.object({
  estimationBlockers: z.number().int().nonnegative(),
  implementationBlockers: z.number().int().nonnegative(),
  designDeferrables: z.number().int().nonnegative(),
  totalDebtPoints: z.number().int().nonnegative(),
});
export type ShareableDecisionDebt = z.infer<typeof ShareableDecisionDebtSchema>;

export const ShareableBriefPayloadSchema = z.object({
  v: z.literal(1),
  generatedAt: z.string().min(1).max(64),
  draftBrief: DraftBriefSchema,
  readinessStatus: ReadinessStatusSchema,
  decisionDebt: ShareableDecisionDebtSchema,
  checklist: z
    .array(ShareableChecklistItemSchema)
    .max(MAX_SHAREABLE_CHECKLIST_ITEMS),
  confirmedQuotes: z
    .array(ShareableConfirmedQuoteSchema)
    .max(MAX_SHAREABLE_CONFIRMED_QUOTES),
});
export type ShareableBriefPayload = z.infer<typeof ShareableBriefPayloadSchema>;

export interface EncodeBriefSignOffChecklistLike {
  task: string;
  status: ChecklistItemStatus;
  sourceQuote: string | null;
}

export interface EncodeBriefSignOffInput {
  v?: 1;
  generatedAt?: string | Date;
  draftBrief: DraftBrief;
  readinessStatus?: ReadinessStatus;
  decisionDebt:
    | ShareableDecisionDebt
    | (ShareableDecisionDebt & { readinessStatus: ReadinessStatus })
    | DecisionDebt;
  checklist: readonly EncodeBriefSignOffChecklistLike[];
  items?: readonly EvidenceItem[];
  confirmedQuotes?: readonly ShareableConfirmedQuote[];
}

export interface BuildShareableBriefUrlOptions {
  /**
   * Optional upper bound on full URL length (e.g. `2250` for Version 40 QR
   * codes at ECC M). When omitted, no compaction is applied.
   */
  maxUrlLength?: number;
}

const SCALAR_BRIEF_KEYS = [
  "projectType",
  "projectGoal",
  "targetDeadline",
  "pageOrScopeSize",
  "contentOwner",
  "budgetConstraint",
  "definitionOfDone",
] as const;

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }

  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");

  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(padded, "base64"));
  }

  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function truncateClean(value: string, maxLen: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  if (maxLen <= 1) return trimmed.slice(0, maxLen);
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function normalizeScalarField(value: string, maxLen = 600): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? truncateClean(trimmed, maxLen) : TO_BE_CONFIRMED;
}

function normalizeTextForHash(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function inferReadinessStatus(
  input: EncodeBriefSignOffInput,
): ReadinessStatus {
  if (input.readinessStatus) {
    return input.readinessStatus;
  }
  if (
    "readinessStatus" in input.decisionDebt &&
    input.decisionDebt.readinessStatus
  ) {
    return input.decisionDebt.readinessStatus;
  }
  if (input.decisionDebt.estimationBlockers > 0) {
    return "BLOCKED_FOR_ESTIMATION";
  }
  if (input.decisionDebt.implementationBlockers > 0) {
    return "READY_FOR_INDICATIVE_ESTIMATE";
  }
  return "READY_TO_BUILD";
}

function extractConfirmedQuotes(
  input: EncodeBriefSignOffInput,
): ShareableConfirmedQuote[] {
  if (input.confirmedQuotes) {
    const seen = new Set<string>();
    const results: ShareableConfirmedQuote[] = [];
    for (const entry of input.confirmedQuotes) {
      const title = truncateClean(entry.title, 180);
      const category = truncateClean(entry.category, 40);
      const sourceQuote = truncateClean(entry.sourceQuote, 420);
      if (!title || !category || !sourceQuote) continue;
      const dedupeKey = `${normalizeTextForHash(title)}|${normalizeTextForHash(sourceQuote)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      results.push({ title, category, sourceQuote });
      if (results.length >= MAX_SHAREABLE_CONFIRMED_QUOTES) break;
    }
    return results;
  }

  if (!input.items) {
    return [];
  }

  const prioritized = [...input.items]
    .filter(
      (item) =>
        item.status === "confirmed" &&
        item.sourceQuote !== null &&
        item.sourceQuote.trim().length > 0,
    )
    .sort((a, b) => Number(b.verifiedExactMatch) - Number(a.verifiedExactMatch));

  const seen = new Set<string>();
  const results: ShareableConfirmedQuote[] = [];
  for (const item of prioritized) {
    const title = truncateClean(item.title, 180);
    const category = truncateClean(item.category, 40);
    const sourceQuote = truncateClean(item.sourceQuote ?? "", 420);
    if (!title || !category || !sourceQuote) continue;
    const dedupeKey = `${normalizeTextForHash(title)}|${normalizeTextForHash(sourceQuote)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push({ title, category, sourceQuote });
    if (results.length >= MAX_SHAREABLE_CONFIRMED_QUOTES) break;
  }

  return results;
}

/**
 * Normalizes workspace or payload inputs into a validated, URL-bounded
 * `ShareableBriefPayload`.
 */
export function normalizeBriefSignOffPayload(
  input: EncodeBriefSignOffInput,
): ShareableBriefPayload {
  const generatedAt =
    input.generatedAt instanceof Date
      ? input.generatedAt.toISOString()
      : typeof input.generatedAt === "string" &&
          input.generatedAt.trim().length > 0
        ? truncateClean(input.generatedAt, 64)
        : new Date().toISOString();

  const normalizedDraftBrief: DraftBrief = {
    projectType: normalizeScalarField(input.draftBrief.projectType),
    projectGoal: normalizeScalarField(input.draftBrief.projectGoal),
    targetDeadline: normalizeScalarField(input.draftBrief.targetDeadline),
    pageOrScopeSize: normalizeScalarField(input.draftBrief.pageOrScopeSize),
    contentOwner: normalizeScalarField(input.draftBrief.contentOwner),
    budgetConstraint: normalizeScalarField(input.draftBrief.budgetConstraint),
    definitionOfDone: normalizeScalarField(input.draftBrief.definitionOfDone),
    confirmedConstraints: input.draftBrief.confirmedConstraints
      .map((entry) => truncateClean(entry, 240))
      .filter((entry) => entry.length > 0)
      .slice(0, MAX_SHAREABLE_LIST_ITEMS),
    outOfScopeExclusions: input.draftBrief.outOfScopeExclusions
      .map((entry) => truncateClean(entry, 240))
      .filter((entry) => entry.length > 0)
      .slice(0, MAX_SHAREABLE_LIST_ITEMS),
  };

  const normalizedChecklist: ShareableChecklistItem[] = [];
  for (const entry of input.checklist) {
    const task = truncateClean(entry.task, 320);
    if (!task) continue;
    const rawQuote = entry.sourceQuote?.trim() ?? "";
    normalizedChecklist.push({
      task,
      status: entry.status === "confirmed" ? "confirmed" : "tbc",
      sourceQuote: rawQuote.length > 0 ? truncateClean(rawQuote, 400) : null,
    });
    if (normalizedChecklist.length >= MAX_SHAREABLE_CHECKLIST_ITEMS) break;
  }

  const normalized: ShareableBriefPayload = {
    v: 1,
    generatedAt,
    draftBrief: normalizedDraftBrief,
    readinessStatus: inferReadinessStatus(input),
    decisionDebt: {
      estimationBlockers: Math.max(
        0,
        Math.trunc(input.decisionDebt.estimationBlockers),
      ),
      implementationBlockers: Math.max(
        0,
        Math.trunc(input.decisionDebt.implementationBlockers),
      ),
      designDeferrables: Math.max(
        0,
        Math.trunc(input.decisionDebt.designDeferrables),
      ),
      totalDebtPoints: Math.max(
        0,
        Math.trunc(input.decisionDebt.totalDebtPoints),
      ),
    },
    checklist: normalizedChecklist,
    confirmedQuotes: extractConfirmedQuotes(input),
  };

  return ShareableBriefPayloadSchema.parse(normalized);
}

/**
 * Pure deterministic 8-char uppercase hex FNV-1a scope fingerprint (`BR-XXXXXXXX`)
 * derived from the normalized brief fields, constraints, out-of-scope exclusions,
 * and confirmed checklist tasks so freelancer and client share a verifiable scope ID.
 */
export function computeScopeFingerprint(
  payload: ShareableBriefPayload,
): string {
  const fields = SCALAR_BRIEF_KEYS.map((key) => {
    const raw = payload.draftBrief[key].trim();
    return normalizeTextForHash(raw.length > 0 ? raw : TO_BE_CONFIRMED);
  });

  const constraints = payload.draftBrief.confirmedConstraints
    .map(normalizeTextForHash)
    .filter((entry) => entry.length > 0)
    .sort();

  const exclusions = payload.draftBrief.outOfScopeExclusions
    .map(normalizeTextForHash)
    .filter((entry) => entry.length > 0)
    .sort();

  const confirmedChecklist = payload.checklist
    .filter((entry) => entry.status === "confirmed")
    .map((entry) => normalizeTextForHash(entry.task))
    .filter((entry) => entry.length > 0)
    .sort();

  const canonical = JSON.stringify({
    fields,
    constraints,
    exclusions,
    confirmedChecklist,
  });

  const bytes = new TextEncoder().encode(canonical);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }

  const hex = (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return `BR-${hex}`;
}

function encodeValidatedPayload(payload: ShareableBriefPayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

/**
 * Encodes a verified project brief snapshot into a UTF-8 safe base64url string
 * for zero-DB URL hash fragment sharing (`#b=...`).
 */
export function encodeBriefSignOffPayload(
  input: EncodeBriefSignOffInput,
): string {
  const validated = normalizeBriefSignOffPayload(input);
  return encodeValidatedPayload(validated);
}

/**
 * Decodes and strictly validates a `#b=...` URL fragment or raw base64url token.
 * Rejects tokens longer than 24,000 characters or failing schema validation.
 */
export function decodeBriefSignOffPayload(
  hashOrToken: string,
): ShareableBriefPayload | null {
  try {
    const cleaned = hashOrToken.trim().replace(/^#/, "");
    const token = cleaned.startsWith("b=") ? cleaned.slice(2) : cleaned;
    if (
      !token ||
      token.length > MAX_BRIEF_SIGNOFF_TOKEN_LENGTH ||
      !BASE64URL_PATTERN.test(token)
    ) {
      return null;
    }

    const bytes = base64UrlToBytes(token);
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed: unknown = JSON.parse(json);
    const validated = ShareableBriefPayloadSchema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

function compactPayloadToFitUrl(
  basePrefix: string,
  payload: ShareableBriefPayload,
  maxUrlLength: number,
): string {
  const tryEncode = (candidate: ShareableBriefPayload): string =>
    `${basePrefix}${encodeValidatedPayload(ShareableBriefPayloadSchema.parse(candidate))}`;

  let candidate = payload;
  let url = tryEncode(candidate);
  if (url.length <= maxUrlLength) {
    return url;
  }

  // Step 1: Trim long quote excerpts while preserving all brief fields, checklist tasks, and scope fingerprint.
  candidate = {
    ...candidate,
    checklist: candidate.checklist.map((entry) => ({
      ...entry,
      sourceQuote: entry.sourceQuote
        ? truncateClean(entry.sourceQuote, 120)
        : null,
    })),
    confirmedQuotes: candidate.confirmedQuotes.slice(0, 12).map((q) => ({
      ...q,
      title: truncateClean(q.title, 80),
      sourceQuote: truncateClean(q.sourceQuote, 120),
    })),
  };
  url = tryEncode(candidate);
  if (url.length <= maxUrlLength) {
    return url;
  }

  // Step 2: Drop checklist inline quotes (appendix still carries verbatim quotes) and narrow appendix.
  for (const quoteLimit of [8, 4, 2, 0]) {
    candidate = {
      ...candidate,
      checklist: candidate.checklist.map((entry) => ({
        ...entry,
        sourceQuote: null,
      })),
      confirmedQuotes: candidate.confirmedQuotes
        .slice(0, quoteLimit)
        .map((q) => ({
          ...q,
          title: truncateClean(q.title, 64),
          sourceQuote: truncateClean(q.sourceQuote, 96),
        })),
    };
    url = tryEncode(candidate);
    if (url.length <= maxUrlLength) {
      return url;
    }
  }

  // Step 2b: Drop TBC checklist items before touching confirmed items (preserves Scope Fingerprint!).
  const confirmedOnlyChecklist = candidate.checklist.filter(
    (entry) => entry.status === "confirmed",
  );
  if (confirmedOnlyChecklist.length < candidate.checklist.length) {
    candidate = {
      ...candidate,
      checklist: confirmedOnlyChecklist,
      confirmedQuotes: [],
    };
    url = tryEncode(candidate);
    if (url.length <= maxUrlLength) {
      return url;
    }
  }

  // Step 3: Last resort for unusually massive briefs — trim scalar/list budgets until guaranteed QR-safe.
  const fallbackBudgets: ReadonlyArray<{
    scalarLimit: number;
    checklistLimit: number;
    taskLimit: number;
    listLimit: number;
  }> = [
    { scalarLimit: 180, checklistLimit: 12, taskLimit: 88, listLimit: 8 },
    { scalarLimit: 130, checklistLimit: 8, taskLimit: 76, listLimit: 6 },
    { scalarLimit: 96, checklistLimit: 5, taskLimit: 64, listLimit: 4 },
    { scalarLimit: 72, checklistLimit: 3, taskLimit: 56, listLimit: 3 },
  ];

  for (const budget of fallbackBudgets) {
    const trimmedBrief: DraftBrief = {
      projectType: normalizeScalarField(
        candidate.draftBrief.projectType,
        budget.scalarLimit,
      ),
      projectGoal: normalizeScalarField(
        candidate.draftBrief.projectGoal,
        budget.scalarLimit,
      ),
      targetDeadline: normalizeScalarField(
        candidate.draftBrief.targetDeadline,
        budget.scalarLimit,
      ),
      pageOrScopeSize: normalizeScalarField(
        candidate.draftBrief.pageOrScopeSize,
        budget.scalarLimit,
      ),
      contentOwner: normalizeScalarField(
        candidate.draftBrief.contentOwner,
        budget.scalarLimit,
      ),
      budgetConstraint: normalizeScalarField(
        candidate.draftBrief.budgetConstraint,
        budget.scalarLimit,
      ),
      definitionOfDone: normalizeScalarField(
        candidate.draftBrief.definitionOfDone,
        budget.scalarLimit,
      ),
      confirmedConstraints: candidate.draftBrief.confirmedConstraints
        .slice(0, budget.listLimit)
        .map((c) => truncateClean(c, 80)),
      outOfScopeExclusions: candidate.draftBrief.outOfScopeExclusions
        .slice(0, budget.listLimit)
        .map((e) => truncateClean(e, 80)),
    };

    candidate = {
      ...candidate,
      draftBrief: trimmedBrief,
      checklist: candidate.checklist
        .slice(0, budget.checklistLimit)
        .map((entry) => ({
          task: truncateClean(entry.task, budget.taskLimit),
          status: entry.status,
          sourceQuote: null,
        })),
      confirmedQuotes: [],
    };
    url = tryEncode(candidate);
    if (url.length <= maxUrlLength) {
      return url;
    }
  }

  return url;
}

/**
 * Builds a zero-DB shareable client sign-off URL using a `#b=` hash fragment
 * so project scope stays strictly client-side and never appears in server logs.
 */
export function buildShareableBriefUrl(
  origin: string,
  input: EncodeBriefSignOffInput,
  options?: BuildShareableBriefUrlOptions,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const validated = normalizeBriefSignOffPayload(input);
  const basePrefix = `${cleanOrigin}/brief#b=`;

  if (options?.maxUrlLength && options.maxUrlLength > basePrefix.length) {
    return compactPayloadToFitUrl(basePrefix, validated, options.maxUrlLength);
  }

  return `${basePrefix}${encodeValidatedPayload(validated)}`;
}

function formatReceiptDate(approvedAtIso?: string): string {
  const raw = approvedAtIso?.trim();
  const parsed = raw ? new Date(raw) : new Date();
  if (Number.isNaN(parsed.getTime())) {
    return raw || new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
  }
  return `${parsed.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

/**
 * Builds a crisp, verifiable WhatsApp/Email scope confirmation receipt stamped
 * with the deterministic BriefReady Scope Fingerprint (`BR-XXXXXXXX`).
 */
export function buildSignOffReceiptText(
  payload: ShareableBriefPayload,
  clientName: string,
  approvedAtIso?: string,
): string {
  const fingerprint = computeScopeFingerprint(payload);
  const projectLabel =
    payload.draftBrief.projectType.trim().length > 0
      ? payload.draftBrief.projectType.trim()
      : TO_BE_CONFIRMED;
  const approver = clientName.trim().length > 0 ? clientName.trim() : "Client";

  const confirmedDeliverablesCount = payload.checklist.filter(
    (entry) => entry.status === "confirmed",
  ).length;
  const exclusionsCount = payload.draftBrief.outOfScopeExclusions.length;

  let tbcScalarCount = 0;
  for (const key of SCALAR_BRIEF_KEYS) {
    const val = payload.draftBrief[key].trim();
    if (val.length === 0 || val === TO_BE_CONFIRMED) {
      tbcScalarCount += 1;
    }
  }
  const tbcChecklistCount = payload.checklist.filter(
    (entry) => entry.status === "tbc",
  ).length;
  const openTbcCount = tbcScalarCount + tbcChecklistCount;

  const formattedDate = formatReceiptDate(approvedAtIso);

  return [
    `Confirmed BriefReady Scope [${fingerprint}]`,
    `Project: ${projectLabel}`,
    `Approved by: ${approver}`,
    `Confirmed deliverables: ${confirmedDeliverablesCount} · Out-of-scope exclusions acknowledged: ${exclusionsCount}`,
    `Open TBC items noted: ${openTbcCount}`,
    `Date: ${formattedDate}`,
  ].join("\n");
}

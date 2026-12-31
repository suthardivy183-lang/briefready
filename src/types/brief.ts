import { z } from "zod";

export const TO_BE_CONFIRMED = "To be confirmed" as const;
export const MIN_TOTAL_MESSAGE_CHARS = 10 as const;
export const MAX_TOTAL_MESSAGE_CHARS = 12_000 as const;

export const ItemStatusSchema = z.enum([
  "confirmed",
  "unclear",
  "missing",
  "conflict",
  "excluded",
  "unverified",
]);
export type ItemStatus = z.infer<typeof ItemStatusSchema>;

export const ItemCategorySchema = z.enum([
  "deliverable",
  "feature",
  "constraint",
  "timeline",
  "responsibility",
  "scope",
  "budget",
  "acceptance",
]);
export type ItemCategory = z.infer<typeof ItemCategorySchema>;

/**
 * Decision-debt priority tiers:
 * - 1: Estimation Blocker (weight 3)
 * - 2: Implementation Blocker (weight 2)
 * - 3: Design Deferrable (weight 1)
 */
export const DebtTierSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type DebtTier = z.infer<typeof DebtTierSchema>;

export const DEBT_TIER_WEIGHTS: Readonly<Record<DebtTier, number>> = {
  1: 3,
  2: 2,
  3: 1,
};

export const DEBT_TIER_LABELS: Readonly<Record<DebtTier, string>> = {
  1: "Estimation Blocker",
  2: "Implementation Blocker",
  3: "Design Deferrable",
};

export const EvidenceTurnSchema = z.object({
  turnNumber: z.number().int().positive(),
  speaker: z.literal("client"),
  rawText: z.string().min(1),
  maskedText: z.string(),
  timestamp: z.string().min(1),
});
export type EvidenceTurn = z.infer<typeof EvidenceTurnSchema>;

export const LintSmellCategorySchema = z.enum([
  "subjective_adjective",
  "vague_timeframe",
  "escape_clause",
  "open_list",
  "weak_imperative",
  "absolute",
]);
export type LintSmellCategory = z.infer<typeof LintSmellCategorySchema>;

export const LintSmellSchema = z
  .object({
    id: z.string().min(1),
    ruleCode: z.string().min(1),
    category: LintSmellCategorySchema,
    phrase: z.string().min(1),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().nonnegative(),
    reason: z.string().min(1),
  })
  .refine((smell) => smell.endOffset >= smell.startOffset, {
    message: "endOffset must be greater than or equal to startOffset",
    path: ["endOffset"],
  });
export type LintSmell = z.infer<typeof LintSmellSchema>;

export const EntailmentVerdictSchema = z.enum([
  "supported",
  "partially_supported",
  "unsupported",
  "not_applicable",
]);
export type EntailmentVerdict = z.infer<typeof EntailmentVerdictSchema>;

export const EvidenceItemSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    category: ItemCategorySchema,
    status: ItemStatusSchema,
    turnNumber: z.number().int().nonnegative(),
    summary: z.string().min(1),
    sourceQuote: z.string().nullable(),
    startOffset: z.number().int().nonnegative().nullable(),
    endOffset: z.number().int().nonnegative().nullable(),
    verifiedExactMatch: z.boolean(),
    entailmentVerdict: EntailmentVerdictSchema,
    isImplicit: z.boolean(),
    riskReason: z.string().nullable(),
    debtTier: DebtTierSchema.nullable(),
    /** Optional testable EARS acceptance statement: "WHEN ..., THE SYSTEM SHALL ..." */
    earsCriterion: z.string().nullable(),
  })
  .refine(
    (item) =>
      item.startOffset === null ||
      item.endOffset === null ||
      item.endOffset >= item.startOffset,
    {
      message: "endOffset must be greater than or equal to startOffset",
      path: ["endOffset"],
    },
  );
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

export const DraftBriefSchema = z.object({
  projectType: z.string(),
  projectGoal: z.string(),
  targetDeadline: z.string(),
  pageOrScopeSize: z.string(),
  contentOwner: z.string(),
  budgetConstraint: z.string(),
  definitionOfDone: z.string(),
  confirmedConstraints: z.array(z.string()),
  outOfScopeExclusions: z.array(z.string()),
});
export type DraftBrief = z.infer<typeof DraftBriefSchema>;

export const ChecklistItemStatusSchema = z.enum(["confirmed", "tbc"]);
export type ChecklistItemStatus = z.infer<typeof ChecklistItemStatusSchema>;

export const ChecklistItemSourceSchema = z.enum(["extracted", "human"]);
export type ChecklistItemSource = z.infer<typeof ChecklistItemSourceSchema>;

export const ChecklistItemSchema = z.object({
  id: z.string().min(1),
  task: z.string().min(1),
  status: ChecklistItemStatusSchema,
  sourceQuote: z.string().nullable(),
  done: z.boolean(),
  source: ChecklistItemSourceSchema.optional(),
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const QuestionTierSchema = z.enum(["blocker", "important", "design"]);
export type QuestionTier = z.infer<typeof QuestionTierSchema>;

export const ClientQuestionSchema = z.object({
  id: z.string().min(1),
  tier: QuestionTierSchema,
  question: z.string().min(1),
  quickOptions: z.array(z.string().min(1)).min(2).max(4),
  resolvesItemIds: z.array(z.string().min(1)),
  whyItMatters: z.string().min(1),
});
export type ClientQuestion = z.infer<typeof ClientQuestionSchema>;

export const StateTransitionChangeTypeSchema = z.enum([
  "status_change",
  "value_updated",
]);
export type StateTransitionChangeType = z.infer<
  typeof StateTransitionChangeTypeSchema
>;

export const StateTransitionSchema = z.object({
  itemId: z.string().min(1),
  title: z.string().min(1),
  fromStatus: ItemStatusSchema,
  toStatus: ItemStatusSchema,
  evidenceQuote: z.string(),
  turnNumber: z.number().int().positive(),
  changeType: StateTransitionChangeTypeSchema.optional(),
  fromValue: z.string().optional(),
  toValue: z.string().optional(),
});
export type StateTransition = z.infer<typeof StateTransitionSchema>;

export const ReadinessStatusSchema = z.enum([
  "BLOCKED_FOR_ESTIMATION",
  "READY_FOR_INDICATIVE_ESTIMATE",
  "READY_TO_BUILD",
]);
export type ReadinessStatus = z.infer<typeof ReadinessStatusSchema>;

export const DecisionDebtSchema = z.object({
  estimationBlockers: z.number().int().nonnegative(),
  implementationBlockers: z.number().int().nonnegative(),
  designDeferrables: z.number().int().nonnegative(),
  totalDebtPoints: z.number().int().nonnegative(),
  readinessStatus: ReadinessStatusSchema,
});
export type DecisionDebt = z.infer<typeof DecisionDebtSchema>;

export const AuditMetricsSchema = z.object({
  totalConfirmed: z.number().int().nonnegative(),
  verifiedQuotes: z.number().int().nonnegative(),
  downgradedCount: z.number().int().nonnegative(),
  injectionAttemptDetected: z.boolean(),
});
export type AuditMetrics = z.infer<typeof AuditMetricsSchema>;

export const AnalysisModeSchema = z.enum([
  "live_ai",
  "deterministic_fallback",
]);
export type AnalysisMode = z.infer<typeof AnalysisModeSchema>;

export const PipelineTelemetrySchema = z.object({
  gate1Ms: z.number().nonnegative(),
  passAMs: z.number().nonnegative(),
  gate3Ms: z.number().nonnegative(),
  passBMs: z.number().nonnegative(),
  totalMs: z.number().nonnegative(),
  extractModel: z.string().min(1),
  verifyModel: z.string().min(1),
});
export type PipelineTelemetry = z.infer<typeof PipelineTelemetrySchema>;

export const BriefAnalysisResponseSchema = z.object({
  turns: z.array(EvidenceTurnSchema),
  lintSmells: z.array(LintSmellSchema),
  items: z.array(EvidenceItemSchema),
  draftBrief: DraftBriefSchema,
  checklist: z.array(ChecklistItemSchema),
  questions: z.array(ClientQuestionSchema).max(5),
  decisionDebt: DecisionDebtSchema,
  auditMetrics: AuditMetricsSchema,
  stateTransitions: z.array(StateTransitionSchema),
  mode: AnalysisModeSchema,
  fallbackNotice: z.string().nullable().optional(),
  pipelineTelemetry: PipelineTelemetrySchema.optional(),
});
export type BriefAnalysisResponse = z.infer<typeof BriefAnalysisResponseSchema>;

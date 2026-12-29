import {
  DEBT_TIER_WEIGHTS,
  type DebtTier,
  type DecisionDebt,
  type EvidenceItem,
  type ItemCategory,
  type ItemStatus,
  type ReadinessStatus,
} from "@/types/brief";

export const OPEN_DEBT_STATUSES: ReadonlySet<ItemStatus> = new Set<ItemStatus>([
  "missing",
  "unclear",
  "conflict",
  "unverified",
]);

/**
 * Fallback tier assignment when an unresolved item lacks an explicit debtTier.
 * - Tier 1 (Estimation Blocker): budget, timeline, scope, deliverable
 * - Tier 2 (Implementation Blocker): feature, constraint, responsibility, acceptance
 */
export function inferDefaultDebtTier(category: ItemCategory): DebtTier {
  switch (category) {
    case "budget":
    case "timeline":
    case "scope":
    case "deliverable":
      return 1;
    case "feature":
    case "constraint":
    case "responsibility":
    case "acceptance":
      return 2;
  }
}

/**
 * Gate 3: Calculates weighted decision debt and project estimation readiness
 * strictly from unresolved evidence items.
 */
export function calculateDecisionDebt(
  items: readonly EvidenceItem[],
): DecisionDebt {
  let estimationBlockers = 0;
  let implementationBlockers = 0;
  let designDeferrables = 0;

  for (const item of items) {
    if (!OPEN_DEBT_STATUSES.has(item.status)) {
      continue;
    }

    const tier: DebtTier = item.debtTier ?? inferDefaultDebtTier(item.category);
    if (tier === 1) {
      estimationBlockers += 1;
    } else if (tier === 2) {
      implementationBlockers += 1;
    } else {
      designDeferrables += 1;
    }
  }

  const totalDebtPoints =
    estimationBlockers * DEBT_TIER_WEIGHTS[1] +
    implementationBlockers * DEBT_TIER_WEIGHTS[2] +
    designDeferrables * DEBT_TIER_WEIGHTS[3];

  let readinessStatus: ReadinessStatus;
  if (estimationBlockers > 0) {
    readinessStatus = "BLOCKED_FOR_ESTIMATION";
  } else if (implementationBlockers > 0) {
    readinessStatus = "READY_FOR_INDICATIVE_ESTIMATE";
  } else {
    readinessStatus = "READY_TO_BUILD";
  }

  return {
    estimationBlockers,
    implementationBlockers,
    designDeferrables,
    totalDebtPoints,
    readinessStatus,
  };
}

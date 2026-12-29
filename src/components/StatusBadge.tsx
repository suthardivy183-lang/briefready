import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  HelpCircle,
  ShieldAlert,
  ShieldOff,
  type LucideIcon,
} from "lucide-react";
import type { DebtTier, ItemCategory, ItemStatus } from "@/types/brief";

interface StatusVisualConfig {
  label: string;
  icon: LucideIcon;
  badgeClass: string;
  strikethrough?: boolean;
}

export const STATUS_VISUAL_CONFIG: Readonly<
  Record<ItemStatus, StatusVisualConfig>
> = {
  confirmed: {
    label: "Confirmed",
    icon: CheckCircle2,
    badgeClass: "status-badge status-badge-confirmed",
  },
  unclear: {
    label: "Unclear",
    icon: AlertTriangle,
    badgeClass: "status-badge status-badge-unclear",
  },
  missing: {
    label: "Missing",
    icon: HelpCircle,
    badgeClass: "status-badge status-badge-missing",
  },
  conflict: {
    label: "Conflict",
    icon: ShieldAlert,
    badgeClass: "status-badge status-badge-conflict",
  },
  excluded: {
    label: "Excluded",
    icon: Ban,
    badgeClass: "status-badge status-badge-excluded",
    strikethrough: true,
  },
  unverified: {
    label: "Unverified",
    icon: ShieldOff,
    badgeClass: "status-badge status-badge-unverified",
  },
};

export const CATEGORY_LABELS: Readonly<Record<ItemCategory, string>> = {
  deliverable: "Deliverable",
  feature: "Feature",
  constraint: "Constraint",
  timeline: "Timeline",
  responsibility: "Responsibility",
  scope: "Scope",
  budget: "Budget",
  acceptance: "Acceptance",
};

interface StatusBadgeProps {
  status: ItemStatus;
  labelOverride?: string;
  className?: string;
}

export function StatusBadge({
  status,
  labelOverride,
  className = "",
}: StatusBadgeProps) {
  const config = STATUS_VISUAL_CONFIG[status];
  const Icon = config.icon;
  const label = labelOverride ?? config.label;

  return (
    <span className={`${config.badgeClass} ${className}`.trim()}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span
        className={
          config.strikethrough ? "status-badge-excluded-label" : undefined
        }
      >
        {label}
      </span>
    </span>
  );
}

interface DebtTierBadgeProps {
  tier: DebtTier;
}

const DEBT_TIER_CONFIG: Readonly<
  Record<DebtTier, { label: string; className: string }>
> = {
  1: {
    label: "Tier 1 · Blocks Estimation",
    className:
      "border-conflict-border bg-conflict-bg text-conflict-text",
  },
  2: {
    label: "Tier 2 · Blocks Build",
    className:
      "border-unclear-border bg-unclear-bg text-unclear-text",
  },
  3: {
    label: "Tier 3 · Design Deferrable",
    className:
      "border-border-strong bg-surface-subtle text-ink-secondary",
  },
};

export function DebtTierBadge({ tier }: DebtTierBadgeProps) {
  const config = DEBT_TIER_CONFIG[tier];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${config.className}`}
    >
      {config.label}
    </span>
  );
}

interface CategoryTagProps {
  category: ItemCategory;
}

export function CategoryTag({ category }: CategoryTagProps) {
  return (
    <span className="inline-flex items-center rounded-md border border-border-subtle bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
      {CATEGORY_LABELS[category]}
    </span>
  );
}

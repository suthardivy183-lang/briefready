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
  lampClass: string;
  strikethrough?: boolean;
}

export const STATUS_VISUAL_CONFIG: Readonly<
  Record<ItemStatus, StatusVisualConfig>
> = {
  confirmed: {
    label: "Confirmed",
    icon: CheckCircle2,
    badgeClass: "status-badge status-badge-confirmed",
    lampClass:
      "status-lamp bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.75)]",
  },
  unclear: {
    label: "Unclear",
    icon: AlertTriangle,
    badgeClass: "status-badge status-badge-unclear",
    lampClass:
      "status-lamp status-lamp-pulse bg-amber-500 text-amber-500/60 shadow-[0_0_5px_rgba(245,158,11,0.55)]",
  },
  missing: {
    label: "Missing",
    icon: HelpCircle,
    badgeClass: "status-badge status-badge-missing",
    lampClass: "status-lamp border border-rose-500 bg-rose-100/90",
  },
  conflict: {
    label: "Conflict",
    icon: ShieldAlert,
    badgeClass: "status-badge status-badge-conflict",
    lampClass:
      "status-lamp status-lamp-pulse bg-red-600 text-red-500/65 shadow-[0_0_6px_rgba(220,38,38,0.65)]",
  },
  excluded: {
    label: "Excluded",
    icon: Ban,
    badgeClass: "status-badge status-badge-excluded",
    lampClass: "status-lamp bg-indigo-500/85",
    strikethrough: true,
  },
  unverified: {
    label: "Unverified",
    icon: ShieldOff,
    badgeClass: "status-badge status-badge-unverified",
    lampClass: "status-lamp bg-zinc-400",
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
      <span className={config.lampClass} aria-hidden="true" />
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
      "border-conflict-border bg-conflict-bg/90 text-conflict-text shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]",
  },
  2: {
    label: "Tier 2 · Blocks Build",
    className:
      "border-unclear-border bg-unclear-bg/90 text-unclear-text shadow-[inset_0_1px_0_rgba(255,255,255,0.78)]",
  },
  3: {
    label: "Tier 3 · Design Deferrable",
    className:
      "border-border-strong bg-surface-subtle/90 text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.82)]",
  },
};

export function DebtTierBadge({ tier }: DebtTierBadgeProps) {
  const config = DEBT_TIER_CONFIG[tier];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium backdrop-blur-xs ${config.className}`}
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
    <span className="inline-flex items-center rounded-md border border-border-subtle bg-white/75 px-2 py-0.5 font-mono text-[11px] font-medium text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] backdrop-blur-xs">
      {CATEGORY_LABELS[category]}
    </span>
  );
}

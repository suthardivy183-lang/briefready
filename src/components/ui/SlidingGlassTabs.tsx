"use client";

import * as React from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";

export type SlidingGlassTabBadgeTone =
  | "neutral"
  | "emerald"
  | "amber"
  | "crimson";

export interface SlidingGlassTabItem<T extends string = string> {
  id: T;
  label: string;
  prefix?: string;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  badgeTone?: SlidingGlassTabBadgeTone;
}

export type SlidingGlassTabsVariant = "dock" | "pill" | "compact";

export interface SlidingGlassTabsProps<T extends string> {
  items: ReadonlyArray<SlidingGlassTabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
  ariaLabel: string;
  variant?: SlidingGlassTabsVariant;
  className?: string;
}

const INDICATOR_SPRING = {
  type: "spring" as const,
  stiffness: 460,
  damping: 34,
};

const CONTAINER_CLASSES: Readonly<Record<SlidingGlassTabsVariant, string>> = {
  dock: [
    "inline-flex items-center gap-1 rounded-2xl border border-obsidian/10 bg-white/74 p-1.5 backdrop-blur-xl",
    "shadow-[0_1px_2px_rgba(20,21,23,0.05),0_12px_30px_-16px_rgba(20,21,23,0.18),inset_0_1px_0_rgba(255,255,255,0.92)]",
  ].join(" "),
  pill: [
    "inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-subtle/85 p-1 backdrop-blur-md",
    "shadow-[inset_0_1px_2px_rgba(20,21,23,0.05)]",
  ].join(" "),
  compact: [
    "inline-flex flex-wrap items-center gap-0.5 rounded-xl border border-border-subtle bg-surface-subtle/80 p-1 backdrop-blur-sm",
    "shadow-[inset_0_1px_2px_rgba(20,21,23,0.04)]",
  ].join(" "),
};

const TAB_SIZE_CLASSES: Readonly<Record<SlidingGlassTabsVariant, string>> = {
  dock: "rounded-xl px-3.5 py-2 text-[13px] font-medium",
  pill: "rounded-full px-3.5 py-1.5 text-xs font-medium",
  compact: "rounded-lg px-2.5 py-1 text-xs font-medium",
};

function getBadgeClasses(
  tone: SlidingGlassTabBadgeTone,
  onDarkIndicator: boolean,
): string {
  if (onDarkIndicator) {
    switch (tone) {
      case "emerald":
        return "border-emerald-400/35 bg-emerald-400/20 text-emerald-200";
      case "amber":
        return "border-amber-300/35 bg-amber-400/20 text-amber-200";
      case "crimson":
        return "border-red-400/40 bg-red-500/25 text-red-200";
      case "neutral":
      default:
        return "border-white/20 bg-white/14 text-white/90";
    }
  }

  switch (tone) {
    case "emerald":
      return "border-confirmed-border bg-confirmed-bg text-confirmed-text";
    case "amber":
      return "border-unclear-border bg-unclear-bg text-unclear-text";
    case "crimson":
      return "border-conflict-border bg-conflict-bg text-conflict-text";
    case "neutral":
    default:
      return "border-border-subtle bg-surface text-ink-secondary";
  }
}

export function SlidingGlassTabs<T extends string>({
  items,
  value,
  onChange,
  layoutId,
  ariaLabel,
  variant = "dock",
  className,
}: SlidingGlassTabsProps<T>) {
  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const isDock = variant === "dock";

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    if (items.length === 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % items.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }

    if (nextIndex === null) return;

    const nextItem = items[nextIndex];
    if (!nextItem) return;

    event.preventDefault();
    onChange(nextItem.id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      className={cn(CONTAINER_CLASSES[variant], className)}
    >
      {items.map((item, index) => {
        const isSelected = item.id === value;
        const badgeTone = item.badgeTone ?? "neutral";
        const onDarkIndicator = isDock && isSelected;

        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "relative isolate inline-flex cursor-pointer select-none items-center gap-1.5 whitespace-nowrap transition-colors duration-200",
              TAB_SIZE_CLASSES[variant],
              isSelected
                ? isDock
                  ? "text-white"
                  : "text-ink-primary"
                : "text-ink-secondary hover:text-ink-primary",
            )}
          >
            {isSelected ? (
              <motion.span
                layoutId={layoutId}
                transition={INDICATOR_SPRING}
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]",
                  isDock
                    ? [
                        "border border-white/16 bg-gradient-to-b from-[#262A31]/94 via-[#15171B]/96 to-[#0E1013]/98",
                        "shadow-[0_2px_6px_rgba(20,21,23,0.24),0_8px_18px_-8px_rgba(20,21,23,0.55),inset_0_1px_0.5px_rgba(255,255,255,0.28)]",
                      ].join(" ")
                    : [
                        "border border-obsidian/10 bg-gradient-to-b from-white/98 via-white/90 to-[#F6F3EB]/92",
                        "shadow-[0_1px_2px_rgba(20,21,23,0.08),0_4px_12px_-6px_rgba(20,21,23,0.16),inset_0_1px_1px_rgba(255,255,255,1)]",
                      ].join(" "),
                )}
              >
                <span
                  className={cn(
                    "pointer-events-none absolute inset-x-[12%] top-0 h-px bg-gradient-to-r",
                    isDock
                      ? "from-transparent via-white/45 to-transparent"
                      : "from-transparent via-white to-transparent",
                  )}
                />
              </motion.span>
            ) : null}

            {item.prefix ? (
              <span
                className={cn(
                  "font-mono text-[10px] font-semibold tracking-wider",
                  onDarkIndicator ? "text-white/60" : "text-ink-muted",
                )}
              >
                {item.prefix}
              </span>
            ) : null}

            {item.icon ? (
              <span
                className={cn(
                  "inline-flex shrink-0 items-center",
                  onDarkIndicator
                    ? "text-emerald-300"
                    : isSelected
                      ? "text-ink-primary"
                      : "text-ink-muted",
                )}
                aria-hidden="true"
              >
                {item.icon}
              </span>
            ) : null}

            <span>{item.label}</span>

            {item.badge !== undefined && item.badge !== null ? (
              <span
                className={cn(
                  "inline-flex min-w-[1.25rem] items-center justify-center rounded-full border px-1.5 py-px font-mono text-[10px] font-semibold leading-4 tabular-nums transition-colors duration-200",
                  getBadgeClasses(badgeTone, onDarkIndicator),
                )}
              >
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

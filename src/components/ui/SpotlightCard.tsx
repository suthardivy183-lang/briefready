"use client";

import * as React from "react";
import { cn } from "@/lib/cn";

export type SpotlightCardAccent =
  | "neutral"
  | "emerald"
  | "amber"
  | "rose"
  | "crimson"
  | "indigo";

export interface SpotlightCardProps
  extends Omit<React.HTMLAttributes<HTMLElement>, "as"> {
  children: React.ReactNode;
  className?: string;
  accent?: SpotlightCardAccent;
  interactive?: boolean;
  elevated?: boolean;
  borderBeam?: boolean;
  as?: "div" | "article" | "section";
}

interface AccentVisualSpec {
  border: string;
  interactiveBorder: string;
  spotlight: string;
  topHairline: string;
  beamColor: string;
}

const ACCENT_SPECS: Readonly<Record<SpotlightCardAccent, AccentVisualSpec>> = {
  neutral: {
    border: "border-border-subtle",
    interactiveBorder: "hover:border-border-strong",
    spotlight:
      "radial-gradient(340px circle at var(--spot-x, 50%) var(--spot-y, 0%), rgba(20, 21, 23, 0.048), rgba(180, 83, 9, 0.02) 42%, transparent 70%)",
    topHairline: "from-transparent via-white/95 to-transparent",
    beamColor: "rgba(20, 21, 23, 0.22)",
  },
  emerald: {
    border: "border-confirmed-border/80",
    interactiveBorder: "hover:border-emerald-400/70",
    spotlight:
      "radial-gradient(340px circle at var(--spot-x, 50%) var(--spot-y, 0%), rgba(4, 120, 87, 0.1), rgba(16, 185, 129, 0.03) 45%, transparent 70%)",
    topHairline: "from-transparent via-emerald-200/80 to-transparent",
    beamColor: "rgba(4, 120, 87, 0.45)",
  },
  amber: {
    border: "border-unclear-border/85",
    interactiveBorder: "hover:border-amber-400/80",
    spotlight:
      "radial-gradient(340px circle at var(--spot-x, 50%) var(--spot-y, 0%), rgba(180, 83, 9, 0.1), rgba(245, 158, 11, 0.035) 45%, transparent 70%)",
    topHairline: "from-transparent via-amber-200/85 to-transparent",
    beamColor: "rgba(180, 83, 9, 0.45)",
  },
  rose: {
    border: "border-missing-border/80",
    interactiveBorder: "hover:border-rose-400/75",
    spotlight:
      "radial-gradient(340px circle at var(--spot-x, 50%) var(--spot-y, 0%), rgba(190, 18, 60, 0.088), rgba(244, 63, 94, 0.03) 45%, transparent 70%)",
    topHairline: "from-transparent via-rose-200/80 to-transparent",
    beamColor: "rgba(190, 18, 60, 0.4)",
  },
  crimson: {
    border: "border-conflict-border/90",
    interactiveBorder: "hover:border-red-400/80",
    spotlight:
      "radial-gradient(340px circle at var(--spot-x, 50%) var(--spot-y, 0%), rgba(220, 38, 38, 0.095), rgba(239, 68, 68, 0.03) 45%, transparent 70%)",
    topHairline: "from-transparent via-red-200/80 to-transparent",
    beamColor: "rgba(220, 38, 38, 0.45)",
  },
  indigo: {
    border: "border-excluded-border/85",
    interactiveBorder: "hover:border-indigo-400/75",
    spotlight:
      "radial-gradient(340px circle at var(--spot-x, 50%) var(--spot-y, 0%), rgba(67, 56, 202, 0.09), rgba(99, 102, 241, 0.03) 45%, transparent 70%)",
    topHairline: "from-transparent via-indigo-200/80 to-transparent",
    beamColor: "rgba(67, 56, 202, 0.42)",
  },
};

export function SpotlightCard({
  children,
  className,
  accent = "neutral",
  interactive = false,
  elevated = false,
  borderBeam = false,
  as = "div",
  onPointerMove,
  onPointerLeave,
  ...rest
}: SpotlightCardProps) {
  const Tag = as;
  const spec = ACCENT_SPECS[accent];

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    event.currentTarget.style.setProperty("--spot-x", `${x.toFixed(1)}px`);
    event.currentTarget.style.setProperty("--spot-y", `${y.toFixed(1)}px`);
    event.currentTarget.style.setProperty("--spot-opacity", "1");
    onPointerMove?.(event);
  };

  const handlePointerLeave = (event: React.PointerEvent<HTMLElement>) => {
    event.currentTarget.style.setProperty("--spot-opacity", "0");
    onPointerLeave?.(event);
  };

  return (
    <Tag
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={cn(
        "relative isolate overflow-hidden rounded-2xl border backdrop-blur-md transition-[transform,border-color,box-shadow,background-color] duration-300",
        elevated
          ? "bg-white/92 shadow-[0_1px_2px_rgba(20,21,23,0.04),0_18px_44px_-22px_rgba(20,21,23,0.16),inset_0_1px_0_rgba(255,255,255,0.96)]"
          : "bg-white/86 shadow-[0_1px_2px_rgba(20,21,23,0.03),0_10px_28px_-18px_rgba(20,21,23,0.1),inset_0_1px_0_rgba(255,255,255,0.9)]",
        spec.border,
        interactive && [
          "cursor-pointer hover:-translate-y-0.5 hover:bg-white/95",
          spec.interactiveBorder,
          elevated
            ? "hover:shadow-[0_2px_6px_rgba(20,21,23,0.06),0_22px_48px_-20px_rgba(20,21,23,0.2),inset_0_1px_0_rgba(255,255,255,1)]"
            : "hover:shadow-[0_2px_6px_rgba(20,21,23,0.05),0_16px_34px_-18px_rgba(20,21,23,0.14),inset_0_1px_0_rgba(255,255,255,1)]",
        ],
        className,
      )}
      {...rest}
    >
      {/* Pointer-following optical spotlight wash (behind children via isolate + -z-10) */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] transition-opacity duration-300"
        style={{
          opacity: "var(--spot-opacity, 0)",
          background: spec.spotlight,
        }}
      />

      {/* Top specular glass hairline */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-4 top-0 z-20 h-px bg-gradient-to-r",
          spec.topHairline,
        )}
      />

      {/* Optional subtle animated perimeter light beam */}
      {borderBeam ? (
        <span
          aria-hidden="true"
          className="border-beam pointer-events-none absolute inset-0 z-20 rounded-[inherit]"
          style={
            {
              "--beam-color": spec.beamColor,
            } as React.CSSProperties
          }
        />
      ) : null}

      {children}
    </Tag>
  );
}

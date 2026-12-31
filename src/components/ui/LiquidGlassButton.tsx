"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";

export const LIQUID_GLASS_FILTER_ID = "briefready-liquid-glass" as const;

export function LiquidGlassSvgDefs() {
  return (
    <svg
      className="pointer-events-none fixed h-0 w-0 overflow-hidden"
      aria-hidden="true"
    >
      <defs>
        <filter
          id={LIQUID_GLASS_FILTER_ID}
          x="-10%"
          y="-10%"
          width="120%"
          height="120%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.018 0.018"
            numOctaves="2"
            seed="3"
            result="noise"
          />
          <feGaussianBlur
            in="noise"
            stdDeviation="1.2"
            result="softNoise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="softNoise"
            scale="7"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}

export type LiquidGlassButtonVariant =
  | "obsidian"
  | "glass"
  | "emerald"
  | "crimson"
  | "amber"
  | "ghost";

export type LiquidGlassButtonSize = "xs" | "sm" | "md" | "lg" | "xl";

type NativeButtonProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  | "onAnimationStart"
  | "onAnimationEnd"
  | "onAnimationIteration"
  | "onDrag"
  | "onDragStart"
  | "onDragEnd"
  | "onDragOver"
  | "onDragEnter"
  | "onDragLeave"
  | "onDrop"
>;

export interface LiquidGlassButtonProps extends NativeButtonProps {
  variant?: LiquidGlassButtonVariant;
  size?: LiquidGlassButtonSize;
  iconLeft?: React.ReactNode;
  iconRight?: React.ReactNode;
  loading?: boolean;
  active?: boolean;
  fullWidth?: boolean;
}

interface VariantVisualSpec {
  root: string;
  activeRoot: string;
  tintLayer: string;
  topCaustic: string;
  bottomBounce: string;
  specularGradient: string;
  chromaticRim: string;
  showGlassLayers: "always" | "hover-or-active";
}

const VARIANT_SPECS: Readonly<
  Record<LiquidGlassButtonVariant, VariantVisualSpec>
> = {
  obsidian: {
    root: [
      "border border-white/16 text-white",
      "shadow-[0_1px_1px_rgba(0,0,0,0.28),0_10px_24px_-10px_rgba(20,21,23,0.62),inset_0_1px_0.5px_rgba(255,255,255,0.28),inset_0_-1px_1px_rgba(0,0,0,0.45)]",
      "hover:border-white/28 hover:shadow-[0_2px_4px_rgba(0,0,0,0.28),0_14px_30px_-10px_rgba(20,21,23,0.72),inset_0_1px_1px_rgba(255,255,255,0.38),inset_0_-1px_1px_rgba(0,0,0,0.45)]",
    ].join(" "),
    activeRoot:
      "ring-2 ring-obsidian/25 ring-offset-2 ring-offset-canvas border-white/30",
    tintLayer:
      "bg-gradient-to-b from-[#262A31]/90 via-[#15171B]/95 to-[#0D0F12]/97",
    topCaustic: "from-transparent via-white/50 to-transparent",
    bottomBounce: "from-transparent via-emerald-300/20 to-transparent",
    specularGradient:
      "radial-gradient(125px circle at var(--lg-x, 50%) var(--lg-y, 50%), rgba(255, 255, 255, 0.24), rgba(209, 250, 229, 0.08) 42%, transparent 72%)",
    chromaticRim:
      "bg-[linear-gradient(135deg,rgba(255,255,255,0.24)_0%,rgba(52,211,153,0.1)_48%,rgba(255,255,255,0.16)_100%)]",
    showGlassLayers: "always",
  },
  glass: {
    root: [
      "border border-obsidian/12 text-ink-primary",
      "shadow-[0_1px_2px_rgba(20,21,23,0.06),0_8px_22px_-12px_rgba(20,21,23,0.2),inset_0_1px_1px_rgba(255,255,255,0.95),inset_0_-1px_1px_rgba(20,21,23,0.05)]",
      "hover:border-obsidian/22 hover:shadow-[0_2px_4px_rgba(20,21,23,0.08),0_12px_26px_-12px_rgba(20,21,23,0.24),inset_0_1px_1.5px_rgba(255,255,255,1),inset_0_-1px_1px_rgba(20,21,23,0.06)]",
    ].join(" "),
    activeRoot:
      "border-obsidian/30 shadow-[0_2px_6px_rgba(20,21,23,0.1),inset_0_1px_1.5px_rgba(255,255,255,1)]",
    tintLayer:
      "bg-gradient-to-b from-white/82 via-white/64 to-[#F1EEE5]/74 group-hover:from-white/92 group-hover:via-white/76 group-hover:to-[#F6F3EB]/82",
    topCaustic: "from-transparent via-white/95 to-transparent",
    bottomBounce: "from-transparent via-white/55 to-transparent",
    specularGradient:
      "radial-gradient(125px circle at var(--lg-x, 50%) var(--lg-y, 50%), rgba(255, 255, 255, 0.78), rgba(4, 120, 87, 0.07) 44%, transparent 74%)",
    chromaticRim:
      "bg-[linear-gradient(135deg,rgba(255,255,255,0.85)_0%,rgba(4,120,87,0.09)_50%,rgba(180,83,9,0.08)_100%)]",
    showGlassLayers: "always",
  },
  emerald: {
    root: [
      "border border-emerald-300/35 text-white",
      "shadow-[0_1px_2px_rgba(4,120,87,0.24),0_10px_24px_-10px_rgba(4,120,87,0.52),inset_0_1px_1px_rgba(255,255,255,0.4),inset_0_-1px_1px_rgba(2,44,34,0.35)]",
      "hover:border-emerald-200/50 hover:shadow-[0_2px_4px_rgba(4,120,87,0.28),0_14px_30px_-10px_rgba(4,120,87,0.6),inset_0_1px_1.5px_rgba(255,255,255,0.52),inset_0_-1px_1px_rgba(2,44,34,0.35)]",
    ].join(" "),
    activeRoot: "ring-2 ring-emerald-700/25 ring-offset-2 ring-offset-canvas",
    tintLayer:
      "bg-gradient-to-b from-[#059669]/92 via-[#047857]/95 to-[#065F46]/97",
    topCaustic: "from-transparent via-emerald-100/80 to-transparent",
    bottomBounce: "from-transparent via-emerald-200/35 to-transparent",
    specularGradient:
      "radial-gradient(125px circle at var(--lg-x, 50%) var(--lg-y, 50%), rgba(236, 253, 245, 0.34), rgba(167, 243, 208, 0.12) 45%, transparent 72%)",
    chromaticRim:
      "bg-[linear-gradient(135deg,rgba(255,255,255,0.34)_0%,rgba(167,243,208,0.2)_50%,rgba(255,255,255,0.14)_100%)]",
    showGlassLayers: "always",
  },
  crimson: {
    root: [
      "border border-red-300/35 text-white",
      "shadow-[0_1px_2px_rgba(185,28,28,0.24),0_10px_24px_-10px_rgba(185,28,28,0.5),inset_0_1px_1px_rgba(255,255,255,0.38),inset_0_-1px_1px_rgba(69,10,10,0.35)]",
      "hover:border-red-200/50 hover:shadow-[0_2px_4px_rgba(185,28,28,0.28),0_14px_30px_-10px_rgba(185,28,28,0.58),inset_0_1px_1.5px_rgba(255,255,255,0.48),inset_0_-1px_1px_rgba(69,10,10,0.35)]",
    ].join(" "),
    activeRoot: "ring-2 ring-red-600/25 ring-offset-2 ring-offset-canvas",
    tintLayer:
      "bg-gradient-to-b from-[#DC2626]/92 via-[#B91C1C]/95 to-[#991B1B]/97",
    topCaustic: "from-transparent via-red-100/80 to-transparent",
    bottomBounce: "from-transparent via-red-200/30 to-transparent",
    specularGradient:
      "radial-gradient(125px circle at var(--lg-x, 50%) var(--lg-y, 50%), rgba(254, 242, 242, 0.32), rgba(254, 202, 202, 0.12) 45%, transparent 72%)",
    chromaticRim:
      "bg-[linear-gradient(135deg,rgba(255,255,255,0.32)_0%,rgba(254,202,202,0.18)_50%,rgba(255,255,255,0.14)_100%)]",
    showGlassLayers: "always",
  },
  amber: {
    root: [
      "border border-amber-500/35 text-[#78350F]",
      "shadow-[0_1px_2px_rgba(180,83,9,0.1),0_8px_22px_-12px_rgba(180,83,9,0.28),inset_0_1px_1px_rgba(255,255,255,0.92),inset_0_-1px_1px_rgba(180,83,9,0.12)]",
      "hover:border-amber-600/45 hover:shadow-[0_2px_4px_rgba(180,83,9,0.14),0_12px_26px_-12px_rgba(180,83,9,0.34),inset_0_1px_1.5px_rgba(255,255,255,0.98),inset_0_-1px_1px_rgba(180,83,9,0.14)]",
    ].join(" "),
    activeRoot: "ring-2 ring-amber-600/25 ring-offset-2 ring-offset-canvas",
    tintLayer:
      "bg-gradient-to-b from-[#FFFBEB]/92 via-[#FEF3C7]/84 to-[#FDE68A]/74 group-hover:from-[#FFFDF4]/96 group-hover:via-[#FEF3C7]/90",
    topCaustic: "from-transparent via-white/95 to-transparent",
    bottomBounce: "from-transparent via-amber-200/65 to-transparent",
    specularGradient:
      "radial-gradient(125px circle at var(--lg-x, 50%) var(--lg-y, 50%), rgba(255, 255, 255, 0.78), rgba(245, 158, 11, 0.16) 46%, transparent 74%)",
    chromaticRim:
      "bg-[linear-gradient(135deg,rgba(255,255,255,0.85)_0%,rgba(245,158,11,0.22)_50%,rgba(255,255,255,0.6)_100%)]",
    showGlassLayers: "always",
  },
  ghost: {
    root: [
      "border border-transparent text-ink-secondary",
      "hover:border-obsidian/10 hover:text-ink-primary",
      "hover:shadow-[0_1px_2px_rgba(20,21,23,0.05),0_8px_20px_-12px_rgba(20,21,23,0.16),inset_0_1px_1px_rgba(255,255,255,0.85)]",
    ].join(" "),
    activeRoot:
      "border-obsidian/12 text-ink-primary shadow-[0_1px_2px_rgba(20,21,23,0.06),inset_0_1px_1px_rgba(255,255,255,0.92)]",
    tintLayer:
      "bg-gradient-to-b from-white/80 via-white/62 to-[#F1EEE5]/72",
    topCaustic: "from-transparent via-white/90 to-transparent",
    bottomBounce: "from-transparent via-white/45 to-transparent",
    specularGradient:
      "radial-gradient(120px circle at var(--lg-x, 50%) var(--lg-y, 50%), rgba(255, 255, 255, 0.72), rgba(20, 21, 23, 0.04) 45%, transparent 72%)",
    chromaticRim:
      "bg-[linear-gradient(135deg,rgba(255,255,255,0.72)_0%,rgba(20,21,23,0.06)_50%,rgba(255,255,255,0.5)_100%)]",
    showGlassLayers: "hover-or-active",
  },
};

const SIZE_CLASSES: Readonly<
  Record<LiquidGlassButtonSize, { button: string; content: string; spinner: string }>
> = {
  xs: {
    button: "min-h-7 rounded-lg px-2.5 py-1 text-[11px] leading-4",
    content: "gap-1.5",
    spinner: "h-3 w-3",
  },
  sm: {
    button: "min-h-8 rounded-xl px-3 py-1.5 text-xs leading-4",
    content: "gap-1.5",
    spinner: "h-3.5 w-3.5",
  },
  md: {
    button: "min-h-9.5 rounded-xl px-4 py-2 text-[13px] leading-5",
    content: "gap-2",
    spinner: "h-3.5 w-3.5",
  },
  lg: {
    button: "min-h-11 rounded-2xl px-5 py-2.5 text-sm leading-5",
    content: "gap-2",
    spinner: "h-4 w-4",
  },
  xl: {
    button: "min-h-12 rounded-2xl px-6 py-3 text-[15px] leading-5",
    content: "gap-2.5",
    spinner: "h-4 w-4",
  },
};

const BUTTON_SPRING = {
  type: "spring" as const,
  stiffness: 500,
  damping: 28,
  mass: 0.7,
};

export const LiquidGlassButton = React.forwardRef<
  HTMLButtonElement,
  LiquidGlassButtonProps
>(function LiquidGlassButton(
  {
    variant = "glass",
    size = "md",
    iconLeft,
    iconRight,
    loading = false,
    active = false,
    fullWidth = false,
    disabled,
    type = "button",
    className,
    children,
    onPointerMove,
    onPointerLeave,
    ...rest
  },
  ref,
) {
  const isDisabled = Boolean(disabled || loading);
  const spec = VARIANT_SPECS[variant];
  const sizeSpec = SIZE_CLASSES[size];
  const isGhostInactive = spec.showGlassLayers === "hover-or-active" && !active;

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!isDisabled) {
      const rect = event.currentTarget.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      event.currentTarget.style.setProperty("--lg-x", `${x.toFixed(1)}px`);
      event.currentTarget.style.setProperty("--lg-y", `${y.toFixed(1)}px`);
      event.currentTarget.style.setProperty("--lg-opacity", "1");
    }
    onPointerMove?.(event);
  };

  const handlePointerLeave = (
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    event.currentTarget.style.setProperty("--lg-opacity", "0");
    onPointerLeave?.(event);
  };

  const layerVisibility = isGhostInactive
    ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
    : "opacity-100";

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      data-variant={variant}
      data-active={active ? "true" : undefined}
      whileHover={isDisabled ? undefined : { y: -1.5, scale: 1.015 }}
      whileTap={isDisabled ? undefined : { scale: 0.972, y: 0.5 }}
      transition={BUTTON_SPRING}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={cn(
        "group relative isolate inline-flex cursor-pointer select-none items-center justify-center overflow-hidden font-medium tracking-[-0.01em] transition-[color,border-color,box-shadow,background-color] duration-200 disabled:cursor-not-allowed disabled:opacity-50",
        sizeSpec.button,
        spec.root,
        active && spec.activeRoot,
        fullWidth && "w-full",
        className,
      )}
      {...rest}
    >
      {/* Layer 1: Isolated Backdrop Refraction + Translucent Optical Glass Base */}
      <span
        aria-hidden="true"
        className={cn(
          "liquid-glass-refract pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-200",
          spec.tintLayer,
          layerVisibility,
        )}
      />

      {/* Layer 2: Subtle Chromatic Edge Rim */}
      <span
        aria-hidden="true"
        className={cn(
          "liquid-glass-rim pointer-events-none absolute inset-0 rounded-[inherit] opacity-55 transition-opacity duration-200",
          spec.chromaticRim,
          isGhostInactive &&
            "opacity-0 group-hover:opacity-55 group-focus-visible:opacity-55",
        )}
      />

      {/* Layer 3: Cursor-Tracking Specular Caustic Highlight (zero React re-renders) */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-300"
        style={{
          opacity: isDisabled ? 0 : "var(--lg-opacity, 0)",
          background: spec.specularGradient,
        }}
      />

      {/* Layer 4: Top Specular Bevel Hairline & Bottom Internal Bounce Edge */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-[10%] top-0 h-px bg-gradient-to-r transition-opacity duration-200",
          spec.topCaustic,
          layerVisibility,
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-[18%] bottom-0 h-px bg-gradient-to-r transition-opacity duration-200",
          spec.bottomBounce,
          layerVisibility,
        )}
      />

      {/* Layer 5: Crisp Content Layer — completely isolated from SVG displacement */}
      <span
        className={cn(
          "relative z-10 inline-flex items-center justify-center",
          sizeSpec.content,
        )}
      >
        {loading ? (
          <Loader2
            className={cn("shrink-0 animate-spin", sizeSpec.spinner)}
            aria-hidden="true"
          />
        ) : iconLeft ? (
          <span className="inline-flex shrink-0 items-center" aria-hidden="true">
            {iconLeft}
          </span>
        ) : null}
        {children}
        {!loading && iconRight ? (
          <span className="inline-flex shrink-0 items-center" aria-hidden="true">
            {iconRight}
          </span>
        ) : null}
      </span>
    </motion.button>
  );
});

LiquidGlassButton.displayName = "LiquidGlassButton";

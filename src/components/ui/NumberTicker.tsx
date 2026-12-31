"use client";

import * as React from "react";
import { useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { cn } from "@/lib/cn";

export interface NumberTickerProps {
  value: number;
  className?: string;
  prefix?: string;
  suffix?: string;
}

function getDecimalPlaces(num: number): number {
  if (!Number.isFinite(num) || Number.isInteger(num)) {
    return 0;
  }
  const str = String(num);
  const dotIndex = str.indexOf(".");
  return dotIndex === -1 ? 0 : Math.min(2, str.length - dotIndex - 1);
}

function formatTickValue(value: number, decimals: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  if (decimals === 0) {
    return Math.round(value).toLocaleString("en-US");
  }
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function NumberTicker({
  value,
  className,
  prefix,
  suffix,
}: NumberTickerProps) {
  const prefersReducedMotion = useReducedMotion();
  const decimals = getDecimalPlaces(value);
  const valueRef = React.useRef<HTMLSpanElement>(null);

  const motionValue = useMotionValue(value);
  const springValue = useSpring(motionValue, {
    stiffness: 260,
    damping: 28,
    mass: 0.8,
  });

  React.useEffect(() => {
    if (prefersReducedMotion) {
      motionValue.jump(value);
      if (valueRef.current) {
        valueRef.current.textContent = formatTickValue(value, decimals);
      }
      return;
    }
    motionValue.set(value);
  }, [value, decimals, motionValue, prefersReducedMotion]);

  React.useEffect(() => {
    const unsubscribe = springValue.on("change", (latest) => {
      if (valueRef.current) {
        valueRef.current.textContent = formatTickValue(latest, decimals);
      }
    });
    return unsubscribe;
  }, [springValue, decimals]);

  return (
    <span className={cn("inline-flex items-baseline tabular-nums", className)}>
      {prefix ? <span>{prefix}</span> : null}
      <span ref={valueRef}>{formatTickValue(value, decimals)}</span>
      {suffix ? <span>{suffix}</span> : null}
    </span>
  );
}

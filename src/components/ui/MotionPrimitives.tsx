"use client";

import * as React from "react";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from "motion/react";
import { cn } from "@/lib/cn";
import { LiquidGlassSvgDefs } from "@/components/ui/LiquidGlassButton";

export const EDITORIAL_EASE = [0.16, 1, 0.3, 1] as const;

export const EDITORIAL_SPRING = {
  type: "spring" as const,
  stiffness: 420,
  damping: 32,
  mass: 0.85,
};

export interface MotionProviderProps {
  children: React.ReactNode;
}

export function MotionProvider({ children }: MotionProviderProps) {
  return (
    <MotionConfig reducedMotion="user">
      <LiquidGlassSvgDefs />
      {children}
    </MotionConfig>
  );
}

export interface RevealProps {
  children: React.ReactNode;
  y?: number;
  delay?: number;
  duration?: number;
  className?: string;
}

export function Reveal({
  children,
  y = 12,
  delay = 0,
  duration = 0.42,
  className,
}: RevealProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      initial={{ opacity: 0, y: prefersReducedMotion ? 0 : y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: prefersReducedMotion ? 0.01 : duration,
        delay: prefersReducedMotion ? 0 : delay,
        ease: EDITORIAL_EASE,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

const STAGGER_LIST_ELEMENTS = {
  div: motion.div,
  ul: motion.ul,
  ol: motion.ol,
} as const;

export interface StaggerListProps {
  children: React.ReactNode;
  className?: string;
  stagger?: number;
  delayChildren?: number;
  as?: keyof typeof STAGGER_LIST_ELEMENTS;
}

export function StaggerList({
  children,
  className,
  stagger = 0.055,
  delayChildren = 0.02,
  as = "div",
}: StaggerListProps) {
  const prefersReducedMotion = useReducedMotion();
  const Component = STAGGER_LIST_ELEMENTS[as];

  return (
    <Component
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: prefersReducedMotion ? 0 : stagger,
            delayChildren: prefersReducedMotion ? 0 : delayChildren,
          },
        },
      }}
      className={className}
    >
      {children}
    </Component>
  );
}

const STAGGER_ITEM_ELEMENTS = {
  div: motion.div,
  li: motion.li,
  article: motion.article,
} as const;

export interface StaggerItemProps {
  children: React.ReactNode;
  className?: string;
  y?: number;
  as?: keyof typeof STAGGER_ITEM_ELEMENTS;
}

export function StaggerItem({
  children,
  className,
  y = 10,
  as = "div",
}: StaggerItemProps) {
  const prefersReducedMotion = useReducedMotion();
  const Component = STAGGER_ITEM_ELEMENTS[as];

  return (
    <Component
      variants={{
        hidden: { opacity: 0, y: prefersReducedMotion ? 0 : y },
        visible: {
          opacity: 1,
          y: 0,
          transition: {
            duration: prefersReducedMotion ? 0.01 : 0.36,
            ease: EDITORIAL_EASE,
          },
        },
      }}
      className={className}
    >
      {children}
    </Component>
  );
}

export interface AnimatedDisclosureProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  id?: string;
}

export function AnimatedDisclosure({
  open,
  children,
  className,
  id,
}: AnimatedDisclosureProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          id={id}
          key="disclosure-panel"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{
            duration: prefersReducedMotion ? 0.01 : 0.28,
            ease: EDITORIAL_EASE,
          }}
          className={cn("overflow-hidden", className)}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

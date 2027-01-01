"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface ToastBannerProps {
  message: string | null;
}

const TOAST_SPRING = {
  type: "spring" as const,
  stiffness: 460,
  damping: 32,
  mass: 0.78,
};

function subscribeNoop(): () => void {
  return () => {};
}

export function ToastBanner({ message }: ToastBannerProps) {
  const isClient = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );

  if (!isClient) {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {message ? (
        <motion.div
          key="toast-banner"
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 18, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.95 }}
          transition={TOAST_SPRING}
          className="fixed bottom-5 right-5 z-[70] isolate flex items-center gap-2.5 overflow-hidden rounded-full border border-white/18 px-4 py-2.5 text-xs font-medium text-white shadow-[0_4px_12px_rgba(20,21,23,0.28),0_18px_38px_-12px_rgba(20,21,23,0.65),inset_0_1px_0.5px_rgba(255,255,255,0.3)]"
        >
          {/* Isolated Liquid Glass Backdrop Refraction Layer */}
          <span
            aria-hidden="true"
            className="liquid-glass-refract pointer-events-none absolute inset-0 rounded-[inherit] bg-gradient-to-b from-[#252930]/92 via-[#15171B]/96 to-[#0D0F12]/98"
          />

          {/* Top silver-white specular caustic hairline */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/55 to-transparent"
          />

          {/* Crisp content layer */}
          <span className="relative z-10 inline-flex items-center gap-2.5">
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400/18 ring-1 ring-emerald-400/45 shadow-[0_0_12px_rgba(52,211,153,0.5)]"
              aria-hidden="true"
            >
              <Check className="h-3 w-3 text-emerald-300" strokeWidth={2.5} />
            </span>
            <span className="tracking-[-0.005em]">{message}</span>
          </span>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

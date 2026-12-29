"use client";

import { Check } from "lucide-react";

interface ToastBannerProps {
  message: string | null;
}

export function ToastBanner({ message }: ToastBannerProps) {
  if (!message) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-editorial-in fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full border border-white/15 bg-obsidian px-4 py-2.5 text-xs font-medium text-white shadow-xl"
    >
      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

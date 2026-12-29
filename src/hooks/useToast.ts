"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Reusable accessible toast state hook with automatic timer cleanup on unmount.
 */
export function useToast(durationMs = 2400) {
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const showToast = useCallback(
    (message: string) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      setToastMessage(message);
      timerRef.current = setTimeout(() => {
        setToastMessage((prev) => (prev === message ? null : prev));
        timerRef.current = null;
      }, durationMs);
    },
    [durationMs],
  );

  return { toastMessage, showToast };
}

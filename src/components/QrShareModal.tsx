"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  QrCode,
  Smartphone,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { encode } from "uqr";
import { copyToClipboard } from "@/lib/copyToClipboard";
import { EDITORIAL_SPRING, LiquidGlassButton } from "@/components/ui";

const DEFAULT_PUBLIC_APP_ORIGIN =
  process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
  "https://briefready-hazel-sigma.vercel.app";

export interface QrShareModalProps {
  open: boolean;
  onClose: () => void;
  url: string;
  title: string;
  subtitle: string;
  badgeText?: string;
}

function subscribeNoop(): () => void {
  return () => {};
}

function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "0.0.0.0" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function swapUrlOrigin(rawUrl: string, targetOrigin: string): string {
  try {
    const parsed = new URL(rawUrl);
    const cleanTarget = targetOrigin.replace(/\/+$/, "");
    return `${cleanTarget}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return rawUrl;
  }
}

/**
 * Pure client-side SVG QR matrix renderer powered by `uqr` — zero external QR
 * API calls, zero server logging, fail-safe across ECC M -> ECC L so it never
 * throws an uncaught error on dense URLs.
 */
function InlineQrSvg({ value }: { value: string }) {
  const qrResult = useMemo(() => {
    if (!value) {
      return { qr: null, error: "Empty link." };
    }
    try {
      return { qr: encode(value, { ecc: "M", border: 2 }), error: null };
    } catch {
      try {
        return { qr: encode(value, { ecc: "L", border: 2 }), error: null };
      } catch {
        return {
          qr: null,
          error:
            "This link is too long for a QR matrix — copy or open the link below directly.",
        };
      }
    }
  }, [value]);

  if (!qrResult.qr) {
    return (
      <div className="flex h-52 w-52 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-canvas/70 p-4 text-center sm:h-56 sm:w-56">
        <AlertTriangle
          className="h-6 w-6 text-unclear-text"
          aria-hidden="true"
        />
        <p className="text-xs leading-relaxed text-ink-secondary">
          {qrResult.error}
        </p>
      </div>
    );
  }

  const size = qrResult.qr.size;
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < size; y += 1) {
    const row = qrResult.qr.data[y];
    if (!row) continue;
    for (let x = 0; x < size; x += 1) {
      if (row[x]) {
        cells.push({ x, y });
      }
    }
  }

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="Scannable QR code for zero-database BriefReady share link"
      className="h-56 w-56 sm:h-64 sm:w-64"
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#FFFFFF" rx="1.5" />
      {cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width={1}
          height={1}
          fill="#141517"
        />
      ))}
    </svg>
  );
}

export function QrShareModal({
  open,
  onClose,
  url,
  title,
  subtitle,
  badgeText = "Zero-DB Fragment Link",
}: QrShareModalProps) {
  const isClient = useIsClient();
  const [copied, setCopied] = useState(false);
  const [usePublicOrigin, setUsePublicOrigin] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  const runningOnLocalhost = useMemo(() => isLocalhostUrl(url), [url]);

  const activeUrl = useMemo(() => {
    if (runningOnLocalhost && usePublicOrigin) {
      return swapUrlOrigin(url, DEFAULT_PUBLIC_APP_ORIGIN);
    }
    return url;
  }, [runningOnLocalhost, usePublicOrigin, url]);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const handleCopy = async () => {
    const ok = await copyToClipboard(activeUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    }
  };

  if (!isClient) {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-share-modal-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onClose();
            }
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-obsidian/45 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={EDITORIAL_SPRING}
            className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/60 bg-[#FAF9F5]/95 p-6 shadow-[0_24px_64px_-20px_rgba(20,21,23,0.45),inset_0_1px_1px_rgba(255,255,255,0.95)] backdrop-blur-2xl"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent"
            />

            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-confirmed-border bg-confirmed-bg px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-confirmed-text">
                  <QrCode className="h-3 w-3" aria-hidden="true" />
                  {badgeText}
                </span>
                <h2
                  id="qr-share-modal-title"
                  className="font-serif text-2xl text-ink-primary"
                >
                  {title}
                </h2>
                <p className="text-xs leading-relaxed text-ink-secondary">
                  {subtitle}
                </p>
              </div>

              <LiquidGlassButton
                ref={closeBtnRef}
                variant="ghost"
                size="xs"
                onClick={onClose}
                aria-label="Close QR share modal"
                iconLeft={<X className="h-3.5 w-3.5" />}
              />
            </div>

            {runningOnLocalhost && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-unclear-border/90 bg-unclear-bg/70 px-3.5 py-2.5 text-[11px] text-unclear-text">
                <span className="min-w-0 flex-1 leading-snug">
                  {usePublicOrigin
                    ? "QR switched to live BriefReady URL so any phone can scan it."
                    : "Phones can't scan localhost directly. Switch QR to live URL for phone scanning, or click Open Preview on this device."}
                </span>
                <button
                  type="button"
                  onClick={() => setUsePublicOrigin((prev) => !prev)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-unclear-border bg-white/90 px-2.5 py-1 font-mono text-[10px] font-semibold text-ink-primary shadow-xs transition-colors hover:bg-white"
                >
                  <Globe className="h-3 w-3 text-confirmed-text" aria-hidden="true" />
                  {usePublicOrigin ? "Use localhost" : "Use live URL"}
                </button>
              </div>
            )}

            <div className="mt-4 flex flex-col items-center">
              <div className="rounded-2xl border border-border-subtle bg-white p-3.5 shadow-[0_8px_24px_-14px_rgba(20,21,23,0.18),inset_0_1px_0_rgba(255,255,255,0.95)]">
                <InlineQrSvg value={activeUrl} />
              </div>

              <p className="mt-3 inline-flex items-center gap-1.5 text-center font-mono text-[11px] text-ink-muted">
                <Smartphone
                  className="h-3.5 w-3.5 shrink-0 text-confirmed-text"
                  aria-hidden="true"
                />
                Scan with any phone camera — zero login, data stays in URL hash
              </p>

              <div className="mt-3 w-full">
                <label htmlFor="qr-share-url-input" className="sr-only">
                  Shareable URL
                </label>
                <input
                  id="qr-share-url-input"
                  ref={urlInputRef}
                  type="text"
                  readOnly
                  value={activeUrl}
                  onFocus={(event) => event.currentTarget.select()}
                  className="w-full rounded-xl border border-border-subtle bg-white/85 px-3 py-1.5 font-mono text-[11px] text-ink-secondary focus:border-confirmed-text focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-4">
              <a
                href={activeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-obsidian/12 bg-white/80 px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:bg-white"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Open Preview
              </a>
              <LiquidGlassButton
                variant={copied ? "emerald" : "obsidian"}
                size="sm"
                onClick={handleCopy}
                iconLeft={
                  copied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )
                }
              >
                {copied ? "Link Copied!" : "Copy Share Link"}
              </LiquidGlassButton>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

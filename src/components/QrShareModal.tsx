"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, QrCode, Smartphone, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { encode } from "uqr";
import { EDITORIAL_SPRING, LiquidGlassButton } from "@/components/ui";

export interface QrShareModalProps {
  open: boolean;
  onClose: () => void;
  url: string;
  title: string;
  subtitle: string;
  badgeText?: string;
}

/**
 * Pure client-side SVG QR matrix renderer powered by `uqr` — zero external QR
 * API calls, zero server logging, crisp at any retina resolution.
 */
function InlineQrSvg({ value }: { value: string }) {
  const qr = useMemo(
    () => encode(value, { ecc: "M", border: 2 }),
    [value],
  );

  const size = qr.size;
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < size; y += 1) {
    const row = qr.data[y];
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
      className="h-52 w-52 sm:h-56 sm:w-56"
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
  const [copied, setCopied] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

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
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored gracefully
    }
  };

  return (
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian/45 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={EDITORIAL_SPRING}
            className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/60 bg-[#FAF9F5]/95 p-6 shadow-[0_24px_64px_-20px_rgba(20,21,23,0.45),inset_0_1px_1px_rgba(255,255,255,0.95)] backdrop-blur-2xl"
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

            <div className="mt-5 flex flex-col items-center">
              <div className="rounded-2xl border border-border-subtle bg-white p-4 shadow-[0_8px_24px_-14px_rgba(20,21,23,0.18),inset_0_1px_0_rgba(255,255,255,0.95)]">
                <InlineQrSvg value={url} />
              </div>

              <p className="mt-3 inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
                <Smartphone className="h-3.5 w-3.5 text-confirmed-text" aria-hidden="true" />
                Scan with any phone camera — zero login, data stays in URL hash
              </p>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-4">
              <a
                href={url}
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
    </AnimatePresence>
  );
}

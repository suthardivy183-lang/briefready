"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Link2,
  MessageSquarePlus,
  QrCode,
  RefreshCw,
  Smartphone,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useToast } from "@/hooks/useToast";
import { buildShareableReplyUrl } from "@/lib/microCardLink";
import type { ClientQuestion, EvidenceTurn } from "@/types/brief";
import { ClientMicroCardModal } from "@/components/ClientMicroCardModal";
import { QrShareModal } from "@/components/QrShareModal";
import { ToastBanner } from "@/components/ToastBanner";
import {
  EDITORIAL_EASE,
  LiquidGlassButton,
  SpotlightCard,
} from "@/components/ui";

export const SIMULATED_CLINIC_CLIENT_REPLY =
  "We need 5 pages (Home, About, Doctors, Services, Contact) plus a Calendly embed for booking. Target launch is Feb 15, 2027. I will provide all doctor photos and clinic text by Feb 1. No online payments needed in Phase 1." as const;

interface ClarificationLoopProps {
  turns: readonly EvidenceTurn[];
  questions: readonly ClientQuestion[];
  replyDraft: string;
  isSubmitting: boolean;
  error: string | null;
  focusSignal: number;
  onReplyDraftChange: (value: string) => void;
  onSubmitFollowUp: (replyText: string) => void;
}

function isClinicPresetActive(turns: readonly EvidenceTurn[]): boolean {
  const firstTurn = turns[0]?.rawText.toLowerCase() ?? "";
  return (
    firstTurn.includes("website for my clinic") &&
    firstTurn.includes("appointment booking")
  );
}

export function ClarificationLoop({
  turns,
  questions,
  replyDraft,
  isSubmitting,
  error,
  focusSignal,
  onReplyDraftChange,
  onSubmitFollowUp,
}: ClarificationLoopProps) {
  const [isMicroCardOpen, setIsMicroCardOpen] = useState(false);
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [qrShareUrl, setQrShareUrl] = useState("");
  const { toastMessage, showToast } = useToast();
  const sectionRef = useRef<HTMLElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const showClinicSimulator = turns.length === 1 && isClinicPresetActive(turns);
  const trimmedReply = replyDraft.trim();
  const hasShorthandCode = /\b(?:Q)?[1-5]\s*[-.)]?\s*[A-D]\b/i.test(
    trimmedReply,
  );
  const canSubmit =
    (trimmedReply.length >= 10 || hasShorthandCode) && !isSubmitting;

  const handleCopyShareableLink = async () => {
    if (questions.length === 0 || typeof window === "undefined") return;
    try {
      const shareUrl = buildShareableReplyUrl(window.location.origin, questions);
      await navigator.clipboard.writeText(shareUrl);
      showToast("Zero-login client reply link copied!");
    } catch {
      showToast("Clipboard unavailable in this browser.");
    }
  };

  const handleOpenQrModal = () => {
    if (questions.length === 0 || typeof window === "undefined") return;
    const shareUrl = buildShareableReplyUrl(window.location.origin, questions);
    setQrShareUrl(shareUrl);
    setIsQrModalOpen(true);
  };

  useEffect(() => {
    if (focusSignal === 0) return;
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    textareaRef.current?.focus();
  }, [focusSignal]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    onSubmitFollowUp(replyDraft.trim());
  };

  return (
    <>
      <ToastBanner message={toastMessage} />
      <section id="clarification-loop" ref={sectionRef}>
        <SpotlightCard
          as="div"
          accent="emerald"
          elevated
          className="space-y-4 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-confirmed-border bg-confirmed-bg/85 text-confirmed-text shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-confirmed-text">
                  Evidence Loop · Turn {turns.length + 1}
                </p>
                <h3 className="text-sm font-semibold text-ink-primary">
                  Paste Client Reply
                </h3>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <LiquidGlassButton
                variant="glass"
                size="sm"
                disabled={questions.length === 0 || isSubmitting}
                onClick={handleCopyShareableLink}
                title="Copies a zero-login, hash-encoded client reply link (no server storage)"
                iconLeft={
                  <Link2 className="h-3.5 w-3.5 text-confirmed-text" />
                }
              >
                Share Link
              </LiquidGlassButton>

              {questions.length > 0 ? (
                <LiquidGlassButton
                  variant="glass"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={handleOpenQrModal}
                  title="Show scannable QR code for zero-login mobile client replies"
                  iconLeft={
                    <QrCode className="h-3.5 w-3.5 text-confirmed-text" />
                  }
                >
                  QR Code
                </LiquidGlassButton>
              ) : null}

              <LiquidGlassButton
                variant="glass"
                size="sm"
                disabled={questions.length === 0 || isSubmitting}
                onClick={() => setIsMicroCardOpen(true)}
                iconLeft={
                  <Smartphone className="h-3.5 w-3.5 text-confirmed-text" />
                }
              >
                Quick-Reply Card
              </LiquidGlassButton>
            </div>
          </div>

          {/* 1-Click Demo Button (shown on Turn 1 when Clinic preset is active) */}
          <AnimatePresence initial={false}>
            {showClinicSimulator ? (
              <motion.div
                key="clinic-simulator-banner"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: EDITORIAL_EASE }}
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-unclear-border/75 bg-gradient-to-r from-unclear-bg/75 via-amber-50/45 to-confirmed-bg/45 px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
              >
                <span className="inline-flex items-center gap-2 text-xs font-medium text-ink-primary">
                  <Sparkles
                    className="h-3.5 w-3.5 shrink-0 text-unclear-text"
                    aria-hidden="true"
                  />
                  Try the live multi-turn verification loop with a sample clinic
                  reply
                </span>
                <LiquidGlassButton
                  variant="amber"
                  size="xs"
                  iconLeft={<Sparkles className="h-3 w-3" />}
                  onClick={() =>
                    onReplyDraftChange(SIMULATED_CLINIC_CLIENT_REPLY)
                  }
                >
                  Simulate Clinic Reply
                </LiquidGlassButton>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label htmlFor="clarification-reply-textarea" className="sr-only">
                Paste client reply
              </label>
              <textarea
                id="clarification-reply-textarea"
                ref={textareaRef}
                rows={3}
                value={replyDraft}
                onChange={(event) => onReplyDraftChange(event.target.value)}
                placeholder="Paste what the client replied (e.g., 1B, 4B, 5C or WhatsApp/email text)..."
                className="w-full resize-y rounded-xl border border-border-subtle bg-canvas/90 px-4 py-3 text-xs leading-relaxed text-ink-primary shadow-[inset_0_1px_3px_rgba(20,21,23,0.045)] placeholder:text-ink-muted/80 transition-colors focus:border-emerald-600/45 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>

            <AnimatePresence initial={false}>
              {error ? (
                <motion.p
                  key="clarification-error"
                  role="alert"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: EDITORIAL_EASE }}
                  className="rounded-xl border border-conflict-border bg-conflict-bg/90 px-3.5 py-2.5 text-xs text-conflict-text"
                >
                  {error}
                </motion.p>
              ) : null}
            </AnimatePresence>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="font-mono text-[10.5px] text-ink-muted">
                {canSubmit ? (
                  <span className="inline-flex items-center gap-1.5 text-confirmed-text">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {hasShorthandCode
                      ? "Shorthand codes detected · Ready to re-verify"
                      : "Client evidence ready for 4-gate verification"}
                  </span>
                ) : (
                  <span>
                    Paste a client message or shorthand (e.g. 1B, 2A)
                  </span>
                )}
              </div>

              <LiquidGlassButton
                type="submit"
                variant="obsidian"
                size="md"
                loading={isSubmitting}
                disabled={!canSubmit}
                iconLeft={<RefreshCw className="h-3.5 w-3.5" />}
              >
                {isSubmitting ? "Re-Verifying..." : "Re-Verify & Update Brief"}
              </LiquidGlassButton>
            </div>
          </form>
        </SpotlightCard>
      </section>

      <ClientMicroCardModal
        key={turns.length}
        isOpen={isMicroCardOpen}
        questions={questions}
        isSubmitting={isSubmitting}
        onClose={() => setIsMicroCardOpen(false)}
        onSubmitCompiledReply={(compiledReply) => {
          onReplyDraftChange("");
          onSubmitFollowUp(compiledReply);
        }}
      />

      <QrShareModal
        open={isQrModalOpen && qrShareUrl.length > 0}
        onClose={() => setIsQrModalOpen(false)}
        url={qrShareUrl}
        title="Client Quick-Reply Card"
        subtitle="Let your client scan this QR code on their phone to tap answers — zero login, zero database."
        badgeText="Live Phone Demo · #q= Hash"
      />
    </>
  );
}

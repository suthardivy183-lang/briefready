"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  MessageSquarePlus,
  RefreshCw,
  Smartphone,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useToast } from "@/hooks/useToast";
import {
  getSampleReplyForContext,
  SAMPLE_CLINIC_TURN2_REPLY,
} from "@/lib/sampleReplies";
import type { ClientQuestion, EvidenceTurn } from "@/types/brief";
import { ClientMicroCardModal } from "@/components/ClientMicroCardModal";
import { ToastBanner } from "@/components/ToastBanner";
import {
  EDITORIAL_EASE,
  LiquidGlassButton,
  SpotlightCard,
} from "@/components/ui";

export const SIMULATED_CLINIC_CLIENT_REPLY =
  "We need 5 pages (Home, About, Doctors, Services, Contact) plus a Calendly embed for booking. Target launch is Feb 15, 2027. I will provide all doctor photos and clinic text by Feb 1. No online payments needed in Phase 1." as const;

export { getSampleReplyForContext, SAMPLE_CLINIC_TURN2_REPLY };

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
  const { toastMessage, showToast } = useToast();
  const sectionRef = useRef<HTMLElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);

  const trimmedReply = replyDraft.trim();
  const hasShorthandCode = /\b(?:Q)?[1-5]\s*[-.)]?\s*[A-D]\b/i.test(
    trimmedReply,
  );
  const canSubmit =
    (trimmedReply.length >= 10 || hasShorthandCode) && !isSubmitting;

  const handleFillSampleReply = () => {
    const sample = getSampleReplyForContext(turns, questions);
    onReplyDraftChange(sample.replyText);
    showToast(`Filled ${sample.label.toLowerCase()} — review or click Update Brief.`);
    // Wait one animation frame for React to enable the Update Brief button before focusing it
    window.requestAnimationFrame(() => {
      submitButtonRef.current?.focus();
    });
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
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink-primary">
                  Paste Client Reply
                </h3>
                <span className="rounded-full border border-confirmed-border bg-confirmed-bg/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-confirmed-text">
                  Turn {turns.length + 1}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <LiquidGlassButton
                variant="amber"
                size="sm"
                disabled={isSubmitting}
                onClick={handleFillSampleReply}
                title="Pre-fills a realistic Turn 2 client reply tailored to this brief so you can review and test the Clarification Loop"
                iconLeft={<Sparkles className="h-3.5 w-3.5" />}
                className="rounded-full"
              >
                Try sample reply
              </LiquidGlassButton>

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
                    {hasShorthandCode ? "Shorthand codes detected" : "Ready"}
                  </span>
                ) : null}
              </div>

              <LiquidGlassButton
                ref={submitButtonRef}
                type="submit"
                variant="obsidian"
                size="md"
                loading={isSubmitting}
                disabled={!canSubmit}
                iconLeft={<RefreshCw className="h-3.5 w-3.5" />}
              >
                {isSubmitting ? "Re-Verifying..." : "Update Brief"}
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
    </>
  );
}

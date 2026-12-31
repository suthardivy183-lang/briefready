"use client";

import { useEffect, useRef, useState } from "react";
import {
  Link2,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Smartphone,
  Sparkles,
} from "lucide-react";
import { useToast } from "@/hooks/useToast";
import { buildShareableReplyUrl } from "@/lib/microCardLink";
import type { ClientQuestion, EvidenceTurn } from "@/types/brief";
import { ClientMicroCardModal } from "@/components/ClientMicroCardModal";
import { ToastBanner } from "@/components/ToastBanner";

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
      <section
        id="clarification-loop"
        ref={sectionRef}
        className="editorial-card p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquarePlus
              className="h-4 w-4 text-confirmed-text"
              aria-hidden="true"
            />
            <h3 className="text-sm font-semibold text-ink-primary">
              Paste Client Reply
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={questions.length === 0 || isSubmitting}
              onClick={handleCopyShareableLink}
              title="Copies a zero-login, hash-encoded client reply link (no server storage)"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Link2
                className="h-3.5 w-3.5 text-confirmed-text"
                aria-hidden="true"
              />
              Share Link
            </button>

            <button
              type="button"
              disabled={questions.length === 0 || isSubmitting}
              onClick={() => setIsMicroCardOpen(true)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Smartphone
                className="h-3.5 w-3.5 text-confirmed-text"
                aria-hidden="true"
              />
              Quick-Reply Card
            </button>
          </div>
        </div>

        {/* 1-Click Demo Button (shown on Turn 1 when Clinic preset is active) */}
        {showClinicSimulator && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-confirmed-border/70 bg-confirmed-bg/40 px-3.5 py-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-950">
              <Sparkles
                className="h-3.5 w-3.5 shrink-0 text-confirmed-text"
                aria-hidden="true"
              />
              Test with sample clinic reply
            </span>
            <button
              type="button"
              onClick={() => onReplyDraftChange(SIMULATED_CLINIC_CLIENT_REPLY)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-confirmed-border bg-surface px-2.5 py-1 text-xs font-semibold text-confirmed-text hover:bg-confirmed-bg"
            >
              Simulate Clinic Client Reply
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="clarification-reply-textarea"
              className="sr-only"
            >
              Paste client reply
            </label>
            <textarea
              id="clarification-reply-textarea"
              ref={textareaRef}
              rows={3}
              value={replyDraft}
              onChange={(event) => onReplyDraftChange(event.target.value)}
              placeholder="Paste what the client replied (e.g., 1B, 4B, 5C or WhatsApp/email text)..."
              className="w-full resize-y rounded-xl border border-border-subtle bg-canvas px-4 py-2.5 text-xs leading-relaxed text-ink-primary placeholder:text-ink-muted/80 focus:border-slate-400 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-conflict-border bg-conflict-bg px-3.5 py-2.5 text-xs text-conflict-text"
            >
              {error}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-obsidian px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-obsidian-hover disabled:cursor-not-allowed disabled:bg-border-strong disabled:text-ink-muted"
            >
              {isSubmitting ? (
                <>
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  Updating...
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Update Brief
                </>
              )}
            </button>
          </div>
        </form>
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

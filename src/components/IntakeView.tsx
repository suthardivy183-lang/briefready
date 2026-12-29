"use client";

import { useMemo } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Lock,
  RefreshCw,
  Scissors,
  Trash2,
  WifiOff,
} from "lucide-react";
import { SAMPLE_PRESETS, type SamplePreset } from "@/data/samples";
import { maskSensitiveData } from "@/lib/piiMasker";
import {
  MAX_TOTAL_MESSAGE_CHARS,
  MIN_TOTAL_MESSAGE_CHARS,
} from "@/types/brief";
import { AnalysisLoader } from "@/components/AnalysisLoader";
import { BrandMark } from "@/components/BrandMark";

const PRESET_CHIP_LABELS: Readonly<Record<SamplePreset["id"], string>> = {
  "clinic-vague": "Clinic Website",
  "fitness-contradictory": "Conflicting Request",
  "apex-solar-detailed": "Detailed Spec",
  "architecture-injection": "Prompt Injection Test",
};

const WORKFLOW_PILLARS = [
  {
    index: "01",
    title: "Every confirmed fact cites an exact quote",
    detail:
      "Unstated deadlines, budgets, and owners stay locked to To be confirmed.",
  },
  {
    index: "02",
    title: "Flags vague words & scope clashes early",
    detail:
      'Surfaces traps like "ASAP", "modern", and impossible timelines before you quote.',
  },
  {
    index: "03",
    title: "Short A/B/C follow-ups that update the brief",
    detail:
      "Send 3–5 quick questions, paste the reply, and watch gaps resolve cleanly.",
  },
] as const;

interface IntakeViewProps {
  message: string;
  maskPii: boolean;
  isLoading: boolean;
  isOffline: boolean;
  error: string | null;
  canFallbackOffline: boolean;
  hasSavedData: boolean;
  privacyNotice: string | null;
  onMessageChange: (value: string) => void;
  onMaskPiiChange: (checked: boolean) => void;
  onSelectPreset: (preset: SamplePreset) => void;
  onSubmit: () => void;
  onRunOfflineFallback: () => void;
  onClearLocalData: () => void;
}

export function IntakeView({
  message,
  maskPii,
  isLoading,
  isOffline,
  error,
  canFallbackOffline,
  hasSavedData,
  privacyNotice,
  onMessageChange,
  onMaskPiiChange,
  onSelectPreset,
  onSubmit,
  onRunOfflineFallback,
  onClearLocalData,
}: IntakeViewProps) {
  const trimmedLength = message.trim().length;
  const isTooShort = trimmedLength < MIN_TOTAL_MESSAGE_CHARS;
  const isTooLong = trimmedLength > MAX_TOTAL_MESSAGE_CHARS;
  const canSubmit = !isLoading && !isTooShort && !isTooLong;

  const piiPreview = useMemo(() => {
    if (!message.trim()) {
      return { total: 0, summary: "" };
    }
    const { redactions } = maskSensitiveData(message);
    if (redactions.length === 0) {
      return { total: 0, summary: "" };
    }

    const emailCount = redactions.filter((r) => r.type === "email").length;
    const phoneCount = redactions.filter((r) => r.type === "phone").length;
    const secretCount = redactions.filter(
      (r) => r.type === "api_key" || r.type === "url_token",
    ).length;

    const parts: string[] = [];
    if (emailCount > 0) {
      parts.push(`${emailCount} ${emailCount === 1 ? "email" : "emails"}`);
    }
    if (phoneCount > 0) {
      parts.push(`${phoneCount} ${phoneCount === 1 ? "phone" : "phones"}`);
    }
    if (secretCount > 0) {
      parts.push(`${secretCount} ${secretCount === 1 ? "key" : "keys"}`);
    }

    return {
      total: redactions.length,
      summary: `${parts.join(", ")} found`,
    };
  }, [message]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && canSubmit) {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className="intake-backdrop flex min-h-screen flex-col">
      <header className="editorial-topbar">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-3.5 sm:px-8">
          <BrandMark showSubtitle />

          <div className="flex items-center gap-3">
            {isOffline && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded-full border border-unclear-border bg-unclear-bg px-2.5 py-1 font-mono text-[11px] font-medium text-unclear-text"
              >
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                Offline
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
              <Lock
                className="h-3.5 w-3.5 text-confirmed-text"
                aria-hidden="true"
              />
              Zero DB · Browser-Only
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-5 py-10 sm:px-8 lg:py-16">
        {privacyNotice && (
          <div
            role="status"
            aria-live="polite"
            className="animate-editorial-in mb-8 flex items-center gap-2 rounded-xl border border-confirmed-border bg-confirmed-bg px-4 py-2.5 text-xs font-medium text-confirmed-text"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{privacyNotice}</span>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left Editorial Column (5 cols): Manifesto Typography & Hairline Index */}
          <div className="animate-editorial-in stagger-1 flex flex-col justify-between lg:col-span-5 lg:pt-2">
            <div>
              <p className="inline-flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-confirmed-text" />
                Pre-Quote Scope Desk
              </p>

              <h1 className="mt-4 font-serif text-[2.75rem] leading-[1.04] tracking-[-0.02em] text-ink-primary sm:text-[3.35rem]">
                Turn messy client messages into a{" "}
                <span className="italic text-confirmed-text">verified</span>{" "}
                brief.
              </h1>

              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-secondary">
                Paste a WhatsApp, email, or Upwork thread. BriefReady separates
                what your client actually said from what&apos;s still missing—so
                you quote with evidence, not guesswork.
              </p>
            </div>

            {/* Swiss Hairline 3-Row Index (replaces generic 3-box card grid) */}
            <ol className="mt-9 divide-y divide-border-subtle border-y border-border-subtle">
              {WORKFLOW_PILLARS.map((pillar) => (
                <li
                  key={pillar.index}
                  className="grid grid-cols-[2rem_1fr] gap-3 py-3.5"
                >
                  <span className="pt-0.5 font-mono text-xs font-medium text-ink-muted">
                    {pillar.index}
                  </span>
                  <div>
                    <p className="text-[13px] font-semibold text-ink-primary">
                      {pillar.title}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                      {pillar.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {/* Right Archival Composer Column (7 cols) */}
          <div className="animate-editorial-in stagger-2 lg:col-span-7">
            {isLoading ? (
              <AnalysisLoader />
            ) : (
              <section className="editorial-sheet overflow-hidden">
                {/* Document Desk Folio Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-canvas/75 px-5 py-3 sm:px-6">
                  <label
                    htmlFor="client-message-input"
                    className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-ink-secondary"
                  >
                    Client Message Intake
                  </label>
                  <div className="flex items-center gap-3 font-mono text-[11px] text-ink-muted">
                    <span
                      className={
                        isTooLong ? "font-semibold text-conflict-text" : undefined
                      }
                    >
                      {trimmedLength.toLocaleString()} /{" "}
                      {MAX_TOTAL_MESSAGE_CHARS.toLocaleString()}
                    </span>
                    <span className="hidden rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] sm:inline-block">
                      ⌘↵
                    </span>
                  </div>
                </div>

                {/* Composer Body */}
                <div className="p-5 sm:p-6">
                  <textarea
                    id="client-message-input"
                    value={message}
                    onChange={(event) => onMessageChange(event.target.value)}
                    onKeyDown={handleKeyDown}
                    rows={7}
                    aria-invalid={isTooLong || Boolean(error)}
                    placeholder="Paste one messy client message (WhatsApp, email, Slack, or Upwork)..."
                    className="w-full resize-y rounded-xl border border-border-subtle bg-canvas/50 px-4 py-3.5 text-[14px] leading-relaxed text-ink-primary placeholder:text-ink-muted/75 transition-colors focus:border-obsidian/40 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-obsidian/10"
                  />

                  {/* Editorial Sample Preset Tabs */}
                  <div
                    className="mt-4 flex flex-wrap items-center gap-2"
                    role="group"
                    aria-label="Try an example message"
                  >
                    <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                      Examples:
                    </span>
                    {SAMPLE_PRESETS.map((preset) => {
                      const isSelected = message === preset.message;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => onSelectPreset(preset)}
                          className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-all duration-150 focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
                            isSelected
                              ? "border-obsidian bg-obsidian text-white shadow-2xs"
                              : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary"
                          }`}
                        >
                          {PRESET_CHIP_LABELS[preset.id]}
                        </button>
                      );
                    })}
                  </div>

                  {/* Oversized Input Warning (>12,000 chars) */}
                  {isTooLong && (
                    <div
                      role="alert"
                      className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-conflict-border bg-conflict-bg px-4 py-3 text-xs text-conflict-text"
                    >
                      <span className="inline-flex items-center gap-2 font-medium">
                        <AlertCircle
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                        This message is over the{" "}
                        {MAX_TOTAL_MESSAGE_CHARS.toLocaleString()}-character
                        limit.
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onMessageChange(
                            message.trim().slice(0, MAX_TOTAL_MESSAGE_CHARS),
                          )
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-conflict-border bg-surface px-2.5 py-1 text-xs font-semibold text-conflict-text hover:bg-red-50"
                      >
                        <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                        Trim to 12,000 chars
                      </button>
                    </div>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="mt-4 space-y-2.5 rounded-xl border border-conflict-border bg-conflict-bg px-4 py-3 text-xs text-conflict-text"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertCircle
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{error}</span>
                      </div>
                      {canFallbackOffline && !isTooShort && !isTooLong && (
                        <div className="flex flex-wrap items-center gap-2 pl-6">
                          <button
                            type="button"
                            onClick={onSubmit}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-conflict-border bg-surface px-2.5 py-1 text-xs font-semibold text-conflict-text hover:bg-red-50"
                          >
                            <RefreshCw className="h-3 w-3" aria-hidden="true" />
                            Retry
                          </button>
                          <button
                            type="button"
                            onClick={onRunOfflineFallback}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-obsidian px-3 py-1 text-xs font-semibold text-white hover:bg-obsidian-hover"
                          >
                            <Cpu className="h-3 w-3" aria-hidden="true" />
                            Review Offline
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Tactile Action Footer */}
                <div className="flex flex-col gap-4 border-t border-border-subtle bg-canvas/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary">
                      <input
                        type="checkbox"
                        checked={maskPii}
                        onChange={(event) =>
                          onMaskPiiChange(event.target.checked)
                        }
                        className="h-4 w-4 rounded border-border-strong text-confirmed-text focus:ring-confirmed-text"
                      />
                      <span>Hide emails, phones &amp; keys before checking</span>
                    </label>

                    {piiPreview.total > 0 && (
                      <span className="rounded-full border border-unclear-border bg-unclear-bg px-2.5 py-0.5 font-mono text-[11px] font-medium text-unclear-text">
                        {piiPreview.summary}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={onSubmit}
                    className="group inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-obsidian px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-all duration-150 hover:bg-obsidian-hover focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-border-strong disabled:text-ink-muted"
                  >
                    <span>
                      {isOffline ? "Review Message (Offline)" : "Review Message"}
                    </span>
                    <ArrowRight
                      className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </section>
            )}

            {/* Subtle Local Data Reset */}
            {hasSavedData && (
              <div className="mt-3.5 flex justify-end">
                <button
                  type="button"
                  onClick={onClearLocalData}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-ink-muted transition-colors hover:text-conflict-text"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear saved browser data
                </button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

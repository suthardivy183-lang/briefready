"use client";

import { useMemo } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileCheck2,
  ListChecks,
  Lock,
  Quote,
  RefreshCw,
  Scale,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Stethoscope,
  Trash2,
  WifiOff,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { SAMPLE_PRESETS, type SamplePreset } from "@/data/samples";
import { cn } from "@/lib/cn";
import { maskSensitiveData } from "@/lib/piiMasker";
import {
  MAX_TOTAL_MESSAGE_CHARS,
  MIN_TOTAL_MESSAGE_CHARS,
} from "@/types/brief";
import { AnalysisLoader } from "@/components/AnalysisLoader";
import { BrandMark } from "@/components/BrandMark";
import {
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  NumberTicker,
  Reveal,
  SpotlightCard,
  StaggerItem,
  StaggerList,
} from "@/components/ui";

const PRESET_META: Readonly<
  Record<
    SamplePreset["id"],
    {
      label: string;
      icon: typeof Stethoscope;
      iconTint: string;
    }
  >
> = {
  "clinic-vague": {
    label: "Clinic Website",
    icon: Stethoscope,
    iconTint: "text-confirmed-text",
  },
  "fitness-contradictory": {
    label: "Conflicting Request",
    icon: AlertTriangle,
    iconTint: "text-unclear-text",
  },
  "apex-solar-detailed": {
    label: "Detailed Spec",
    icon: FileCheck2,
    iconTint: "text-confirmed-text",
  },
  "architecture-injection": {
    label: "Prompt Injection Test",
    icon: ShieldAlert,
    iconTint: "text-conflict-text",
  },
};

const PROVENANCE_STEPS = [
  {
    index: "01",
    title: "Exact Quote Lock",
    detail:
      "Every confirmed fact cites verbatim client text; unstated details stay stamped To be confirmed.",
    icon: Quote,
    iconClass: "border-confirmed-border/80 bg-confirmed-bg/85 text-confirmed-text",
  },
  {
    index: "02",
    title: "Decision Debt Score",
    detail:
      'Flags subjective words like "ASAP" or "modern" and impossible scope clashes before you quote.',
    icon: Scale,
    iconClass: "border-unclear-border/85 bg-unclear-bg/85 text-unclear-text",
  },
  {
    index: "03",
    title: "3–5 Client Questions",
    detail:
      "Tap-ready A/B/C follow-ups you can paste into WhatsApp or Email to resolve gaps cleanly.",
    icon: ListChecks,
    iconClass: "border-obsidian/15 bg-white/90 text-ink-primary",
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
      summary: parts.join(", "),
    };
  }, [message]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && canSubmit) {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className="intake-backdrop relative flex min-h-screen flex-col overflow-x-clip">
      {/* Subtle archival film-grain overlay */}
      <div
        aria-hidden="true"
        className="editorial-grain pointer-events-none fixed inset-0 z-0"
      />

      {/* Sunlit ambient caustic light washes behind the hero */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-[4%] z-0 h-80 w-[28rem] rounded-full bg-[radial-gradient(circle,rgba(4,120,87,0.11)_0%,rgba(16,185,129,0.035)_45%,transparent_72%)] blur-2xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-10 right-[2%] z-0 h-72 w-[26rem] rounded-full bg-[radial-gradient(circle,rgba(180,83,9,0.095)_0%,rgba(245,158,11,0.03)_46%,transparent_72%)] blur-2xl"
      />

      {/* Floating Optical Liquid Glass Topbar */}
      <header className="liquid-glass-topbar">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-3 sm:px-8">
          <BrandMark showSubtitle />

          <div className="flex items-center gap-2.5">
            {isOffline && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded-full border border-unclear-border/90 bg-unclear-bg/90 px-2.5 py-1 font-mono text-[11px] font-medium text-unclear-text shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] backdrop-blur-md"
              >
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                Offline
              </span>
            )}
            <span className="inline-flex items-center gap-2 rounded-full border border-obsidian/10 bg-white/74 px-3 py-1.5 font-mono text-[11px] font-medium text-ink-secondary shadow-[0_1px_2px_rgba(20,21,23,0.05),inset_0_1px_0_rgba(255,255,255,0.92)] backdrop-blur-md">
              <span
                className="status-lamp status-lamp-pulse bg-emerald-500 text-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.6)]"
                aria-hidden="true"
              />
              <Lock
                className="h-3 w-3 text-confirmed-text"
                aria-hidden="true"
              />
              <span>Zero DB · Local Browser Only</span>
            </span>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-5 py-8 sm:px-8 lg:py-12">
        <AnimatePresence>
          {privacyNotice && (
            <motion.div
              key="privacy-notice"
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.25, ease: EDITORIAL_EASE }}
              className="mb-7 flex items-center gap-2.5 rounded-2xl border border-confirmed-border/90 bg-confirmed-bg/85 px-4 py-2.5 text-xs font-medium text-confirmed-text shadow-[0_6px_20px_-14px_rgba(4,120,87,0.35),inset_0_1px_0_rgba(255,255,255,0.9)] backdrop-blur-md"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{privacyNotice}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="grid grid-cols-1 items-start gap-9 lg:grid-cols-12 lg:gap-11">
          {/* Left Editorial Column (5 cols): Expressive Serif Manifesto & Architectural Framing */}
          <StaggerList
            stagger={0.07}
            delayChildren={0.02}
            className="flex flex-col justify-between lg:col-span-5 lg:pt-3"
          >
            <div>
              {/* Micro-metadata Eyebrow + Hairline Accent Rule */}
              <StaggerItem y={10}>
                <div className="flex items-center gap-3">
                  <p className="inline-flex shrink-0 items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ink-muted">
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-confirmed-text shadow-[0_0_8px_rgba(4,120,87,0.65)]"
                      aria-hidden="true"
                    />
                    Pre-Quote Scope Desk
                  </p>
                  <span
                    aria-hidden="true"
                    className="h-px flex-1 bg-gradient-to-r from-border-strong/90 via-border-subtle to-transparent"
                  />
                  <span className="hidden font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted/80 sm:inline">
                    Verbatim
                  </span>
                </div>
              </StaggerItem>

              {/* High-Contrast Instrument Serif Display Headline */}
              <StaggerItem y={14}>
                <h1 className="mt-4 font-serif text-[2.95rem] leading-[1.01] tracking-[-0.024em] text-ink-primary sm:text-[3.55rem] lg:text-[3.8rem]">
                  Turn messy client messages into a{" "}
                  <span className="italic text-confirmed-text">verified</span>{" "}
                  brief.
                </h1>
              </StaggerItem>

              {/* Swiss Hairline Divider + Editorial Lead */}
              <StaggerItem y={12}>
                <div
                  aria-hidden="true"
                  className="mt-5 h-px w-16 bg-gradient-to-r from-obsidian/55 to-transparent"
                />
                <p className="mt-4 max-w-md text-[15px] leading-[1.66] text-ink-secondary">
                  Paste a WhatsApp, email, or Upwork thread. BriefReady
                  separates what your client actually said from what&apos;s
                  still missing—so you quote with evidence, not guesswork.
                </p>
              </StaggerItem>

              {/* Archival Grounding Contract Marginalia */}
              <StaggerItem y={10}>
                <div className="liquid-glass-surface mt-7 rounded-2xl p-4">
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-0.5 h-8 w-0.5 shrink-0 rounded-full bg-gradient-to-b from-confirmed-text via-emerald-400 to-transparent"
                    />
                    <div className="space-y-1">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.13em] text-confirmed-text">
                        Zero-Fabrication Contract
                      </p>
                      <p className="text-xs leading-relaxed text-ink-secondary">
                        Unstated budgets, deadlines, and owners stay locked to{" "}
                        <span className="inline-flex items-center rounded border border-dashed border-missing-border bg-missing-bg/90 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-missing-accent">
                          To be confirmed
                        </span>{" "}
                        until your client actually answers.
                      </p>
                    </div>
                  </div>
                </div>
              </StaggerItem>
            </div>
          </StaggerList>

          {/* Right Centerpiece Archival Optical Composer Column (7 cols) */}
          <Reveal y={14} delay={0.08} className="lg:col-span-7">
            <AnimatePresence mode="wait" initial={false}>
              {isLoading ? (
                <motion.div
                  key="analysis-loader"
                  initial={{ opacity: 0, y: 10, scale: 0.99 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.99 }}
                  transition={{ duration: 0.28, ease: EDITORIAL_EASE }}
                >
                  <AnalysisLoader />
                </motion.div>
              ) : (
                <motion.div
                  key="intake-composer"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: EDITORIAL_EASE }}
                >
                  <SpotlightCard
                    as="section"
                    elevated
                    borderBeam
                    accent={isTooLong || error ? "crimson" : "emerald"}
                    className="overflow-hidden"
                  >
                    {/* Document Desk Folio Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/85 bg-gradient-to-r from-canvas/85 via-white/65 to-canvas/80 px-5 py-3 sm:px-6">
                      <label
                        htmlFor="client-message-input"
                        className="inline-flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.13em] text-ink-secondary"
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-obsidian/70"
                          aria-hidden="true"
                        />
                        Client Message Intake
                      </label>

                      <div className="flex items-center gap-2.5 font-mono text-[11px] text-ink-muted">
                        {trimmedLength > 0 && isTooShort && (
                          <span className="rounded-full border border-unclear-border/80 bg-unclear-bg/85 px-2 py-0.5 text-[10px] font-medium text-unclear-text">
                            Min {MIN_TOTAL_MESSAGE_CHARS} chars
                          </span>
                        )}
                        <span
                          aria-live="polite"
                          className={cn(
                            "inline-flex items-baseline gap-1",
                            isTooLong && "font-semibold text-conflict-text",
                          )}
                        >
                          <NumberTicker value={trimmedLength} />
                          <span>
                            / {MAX_TOTAL_MESSAGE_CHARS.toLocaleString("en-US")}
                          </span>
                        </span>
                        <span
                          className="hidden rounded-md border border-border-subtle bg-white/90 px-1.5 py-0.5 text-[10px] text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] sm:inline-block"
                          title="Submit with Command or Control + Enter"
                        >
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
                        className="w-full resize-y rounded-2xl border border-border-subtle/90 bg-canvas/50 px-4 py-3.5 text-[14.5px] leading-relaxed text-ink-primary shadow-[inset_0_1px_2px_rgba(20,21,23,0.04)] placeholder:text-ink-muted/70 transition-all duration-200 focus:border-confirmed-text/50 focus:bg-white focus:outline-none focus:ring-4 focus:ring-confirmed-text/10"
                      />

                      {/* 21st.dev Liquid Glass Sample Preset Bar */}
                      <div
                        className="mt-4 space-y-2"
                        role="group"
                        aria-label="Try an example message"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-ink-muted">
                            Load a sample thread
                          </span>
                          <span className="font-mono text-[10px] text-ink-muted/80">
                            4 real-world test cases
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {SAMPLE_PRESETS.map((preset) => {
                            const isSelected = message === preset.message;
                            const meta = PRESET_META[preset.id];
                            const PresetIcon = meta.icon;

                            return (
                              <LiquidGlassButton
                                key={preset.id}
                                variant="glass"
                                size="sm"
                                active={isSelected}
                                aria-pressed={isSelected}
                                onClick={() => onSelectPreset(preset)}
                                iconLeft={
                                  <PresetIcon
                                    className={cn(
                                      "h-3.5 w-3.5 transition-colors",
                                      isSelected
                                        ? "text-confirmed-text"
                                        : meta.iconTint,
                                    )}
                                  />
                                }
                                className={cn(
                                  "rounded-full px-3 py-1 text-xs",
                                  isSelected &&
                                    "border-confirmed-text/45 ring-2 ring-confirmed-text/20 text-ink-primary",
                                )}
                              >
                                <span>{meta.label}</span>
                                {isSelected && (
                                  <span
                                    aria-hidden="true"
                                    className="ml-0.5 h-1.5 w-1.5 rounded-full bg-confirmed-text shadow-[0_0_6px_rgba(4,120,87,0.7)]"
                                  />
                                )}
                              </LiquidGlassButton>
                            );
                          })}
                        </div>
                      </div>

                      {/* Oversized Input Warning (>12,000 chars) */}
                      <AnimatePresence>
                        {isTooLong && (
                          <motion.div
                            key="too-long-alert"
                            role="alert"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.2, ease: EDITORIAL_EASE }}
                            className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-conflict-border/90 bg-conflict-bg/90 px-4 py-3 text-xs text-conflict-text shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]"
                          >
                            <span className="inline-flex items-center gap-2 font-medium">
                              <AlertCircle
                                className="h-4 w-4 shrink-0"
                                aria-hidden="true"
                              />
                              This message is over the{" "}
                              {MAX_TOTAL_MESSAGE_CHARS.toLocaleString("en-US")}
                              -character limit.
                            </span>
                            <LiquidGlassButton
                              variant="glass"
                              size="xs"
                              iconLeft={<Scissors className="h-3.5 w-3.5" />}
                              onClick={() =>
                                onMessageChange(
                                  message
                                    .trim()
                                    .slice(0, MAX_TOTAL_MESSAGE_CHARS),
                                )
                              }
                              className="border-conflict-border text-conflict-text"
                            >
                              Trim to 12,000 chars
                            </LiquidGlassButton>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* Error Alert + Offline Fallback */}
                      <AnimatePresence>
                        {error && (
                          <motion.div
                            key="intake-error-alert"
                            role="alert"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.2, ease: EDITORIAL_EASE }}
                            className="mt-4 space-y-2.5 rounded-xl border border-conflict-border/90 bg-conflict-bg/90 px-4 py-3 text-xs text-conflict-text shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]"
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
                                <LiquidGlassButton
                                  variant="glass"
                                  size="xs"
                                  iconLeft={<RefreshCw className="h-3 w-3" />}
                                  onClick={onSubmit}
                                  className="border-conflict-border text-conflict-text"
                                >
                                  Retry
                                </LiquidGlassButton>
                                <LiquidGlassButton
                                  variant="obsidian"
                                  size="xs"
                                  iconLeft={<Cpu className="h-3 w-3" />}
                                  onClick={onRunOfflineFallback}
                                >
                                  Review Offline
                                </LiquidGlassButton>
                              </div>
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Animated PII Shield Bar + Tactile Hero CTA Footer */}
                    <div className="flex flex-col gap-4 border-t border-border-subtle/85 bg-gradient-to-b from-canvas/55 to-canvas/85 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={maskPii}
                          aria-label="Hide emails, phones and keys before checking"
                          onClick={() => onMaskPiiChange(!maskPii)}
                          className={cn(
                            "group relative inline-flex cursor-pointer items-center gap-2.5 rounded-full border px-3 py-1.5 text-left transition-all duration-200 backdrop-blur-md",
                            maskPii
                              ? "border-confirmed-border bg-gradient-to-b from-confirmed-bg/95 to-emerald-100/65 text-confirmed-text shadow-[0_2px_10px_-4px_rgba(4,120,87,0.3),inset_0_1px_0_rgba(255,255,255,0.95)]"
                              : "border-border-subtle bg-white/80 text-ink-secondary shadow-[0_1px_2px_rgba(20,21,23,0.05),inset_0_1px_0_rgba(255,255,255,0.92)] hover:border-border-strong",
                          )}
                        >
                          {/* Mini Optical Switch Pill */}
                          <span
                            aria-hidden="true"
                            className={cn(
                              "flex h-4 w-7 items-center rounded-full p-0.5 transition-colors duration-200",
                              maskPii
                                ? "justify-end bg-confirmed-text"
                                : "justify-start bg-border-strong",
                            )}
                          >
                            <motion.span
                              layout
                              transition={EDITORIAL_SPRING}
                              className="h-3 w-3 rounded-full bg-white shadow-xs"
                            />
                          </span>

                          {maskPii ? (
                            <ShieldCheck
                              className="h-3.5 w-3.5 shrink-0 text-confirmed-text"
                              aria-hidden="true"
                            />
                          ) : (
                            <ShieldOff
                              className="h-3.5 w-3.5 shrink-0 text-ink-muted"
                              aria-hidden="true"
                            />
                          )}

                          <span className="text-xs font-medium">
                            {maskPii
                              ? "PII Shield On"
                              : "PII Shield Off"}
                          </span>
                          <span className="hidden font-mono text-[10px] opacity-75 sm:inline">
                            · emails, phones &amp; keys
                          </span>
                        </button>

                        {/* Live Detected PII Redaction Count Badge */}
                        <AnimatePresence>
                          {piiPreview.total > 0 && (
                            <motion.span
                              key="pii-redaction-pill"
                              role="status"
                              aria-live="polite"
                              initial={{ opacity: 0, scale: 0.9, y: 2 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.9, y: -2 }}
                              transition={EDITORIAL_SPRING}
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] font-medium backdrop-blur-md",
                                maskPii
                                  ? "border-confirmed-border bg-confirmed-bg/90 text-confirmed-text"
                                  : "border-unclear-border bg-unclear-bg/90 text-unclear-text",
                              )}
                            >
                              <span
                                className={cn(
                                  "h-1.5 w-1.5 rounded-full",
                                  maskPii ? "bg-confirmed-text" : "bg-unclear-text",
                                )}
                                aria-hidden="true"
                              />
                              <NumberTicker value={piiPreview.total} />
                              <span>
                                {maskPii
                                  ? `masked (${piiPreview.summary})`
                                  : `found (${piiPreview.summary})`}
                              </span>
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </div>

                      <LiquidGlassButton
                        variant="obsidian"
                        size="lg"
                        disabled={!canSubmit}
                        onClick={onSubmit}
                        iconRight={
                          <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                        }
                        className="shrink-0 font-semibold"
                      >
                        {isOffline
                          ? "Review Request (Offline)"
                          : "Review Request"}
                      </LiquidGlassButton>
                    </div>
                  </SpotlightCard>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Subtle Local Data Reset */}
            {hasSavedData && (
              <div className="mt-3 flex justify-end">
                <LiquidGlassButton
                  variant="ghost"
                  size="xs"
                  iconLeft={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={onClearLocalData}
                  className="text-ink-muted hover:text-conflict-text"
                >
                  Clear saved browser data
                </LiquidGlassButton>
              </div>
            )}
          </Reveal>
        </div>

        {/* Compact 3-Step Optical Provenance Strip Below the Composer */}
        <StaggerList
          as="ol"
          stagger={0.07}
          delayChildren={0.14}
          aria-label="How BriefReady verifies a client request"
          className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:mt-12"
        >
          {PROVENANCE_STEPS.map((step) => {
            const StepIcon = step.icon;
            return (
              <StaggerItem key={step.index} as="li" y={10}>
                <div className="liquid-glass-surface flex h-full items-start gap-3 rounded-2xl px-4 py-3.5">
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]",
                      step.iconClass,
                    )}
                    aria-hidden="true"
                  >
                    <StepIcon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10.5px] font-semibold text-ink-muted">
                        {step.index}
                      </span>
                      <h2 className="text-xs font-semibold tracking-[-0.01em] text-ink-primary">
                        {step.title}
                      </h2>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-ink-muted">
                      {step.detail}
                    </p>
                  </div>
                </div>
              </StaggerItem>
            );
          })}
        </StaggerList>
      </main>
    </div>
  );
}

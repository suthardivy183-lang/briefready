"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Lock,
  Mic,
  MicOff,
  ShieldCheck,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useToast } from "@/hooks/useToast";
import { cn } from "@/lib/cn";
import { copyToClipboard } from "@/lib/copyToClipboard";
import { decodeMicroCardPayload } from "@/lib/microCardLink";
import type { ClientQuestion, QuestionTier } from "@/types/brief";
import { BrandMark } from "@/components/BrandMark";
import { compileMicroCardAnswers } from "@/components/ClientMicroCardModal";
import { ToastBanner } from "@/components/ToastBanner";
import {
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  NumberTicker,
  Reveal,
  SpotlightCard,
} from "@/components/ui";

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

interface MicroCardAnswer {
  selectedOption: string | null;
  customNote: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function subscribeNoop(): () => void {
  return () => {};
}

function getSpeechSupportedSnapshot(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

function getSpeechSupportedServerSnapshot(): boolean {
  return false;
}

const TIER_PILL: Readonly<
  Record<QuestionTier, { label: string; className: string; dotClass: string }>
> = {
  blocker: {
    label: "Ask Before Quoting",
    className: "border-conflict-border/90 bg-conflict-bg/90 text-conflict-text",
    dotClass: "bg-conflict-text",
  },
  important: {
    label: "Clarify Before Kickoff",
    className: "border-unclear-border/90 bg-unclear-bg/90 text-unclear-text",
    dotClass: "bg-unclear-text",
  },
  design: {
    label: "Design Alignment",
    className: "border-border-strong/80 bg-surface-subtle/90 text-ink-secondary",
    dotClass: "bg-ink-secondary",
  },
};

function subscribeHash(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function getHashSnapshot(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

function getServerHashSnapshot(): string {
  return "";
}

export function ShareableReplyView() {
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getServerHashSnapshot,
  );
  const speechSupported = useSyncExternalStore(
    subscribeNoop,
    getSpeechSupportedSnapshot,
    getSpeechSupportedServerSnapshot,
  );
  const payload = useMemo(() => decodeMicroCardPayload(hash), [hash]);

  const [stepState, setStepState] = useState<{
    index: number;
    direction: 1 | -1;
  }>({ index: 0, direction: 1 });
  const [answers, setAnswers] = useState<Record<string, MicroCardAnswer>>({});
  const [isCompiledView, setIsCompiledView] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const { toastMessage, showToast } = useToast();

  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors if already stopped
    }
    recognitionRef.current = null;
    setIsListening(false);
  };

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors on unmount
      }
      recognitionRef.current = null;
    };
  }, []);

  const clientQuestions: ClientQuestion[] = useMemo(() => {
    if (!payload) return [];
    return payload.questions.map((q) => ({
      ...q,
      resolvesItemIds: [],
    }));
  }, [payload]);

  const compiledReply = useMemo(
    () => compileMicroCardAnswers(clientQuestions, answers),
    [clientQuestions, answers],
  );

  const handleCopyReply = async () => {
    if (!compiledReply) return;
    const copied = await copyToClipboard(compiledReply);
    if (copied) {
      showToast("Reply copied! Paste it into WhatsApp or Email.");
    } else {
      showToast("Select and copy the text box above to send your reply.");
    }
  };

  if (!payload || clientQuestions.length === 0) {
    return (
      <div className="intake-backdrop relative flex min-h-screen flex-col overflow-x-clip">
        <div
          aria-hidden="true"
          className="editorial-grain pointer-events-none fixed inset-0 z-0"
        />

        <header className="liquid-glass-topbar">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-5 py-3">
            <BrandMark />
            <span className="inline-flex items-center gap-2 rounded-full border border-obsidian/10 bg-white/74 px-3 py-1 font-mono text-[11px] font-medium text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] backdrop-blur-md">
              <Lock
                className="h-3 w-3 text-confirmed-text"
                aria-hidden="true"
              />
              Zero-Login Reply Card
            </span>
          </div>
        </header>

        <main className="relative z-10 mx-auto flex w-full max-w-lg flex-1 items-center justify-center px-5 py-12">
          <Reveal className="w-full">
            <SpotlightCard
              as="section"
              elevated
              borderBeam
              accent="emerald"
              className="w-full space-y-5 rounded-3xl p-7 text-center"
            >
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-confirmed-border/90 bg-gradient-to-b from-white to-confirmed-bg text-confirmed-text shadow-[0_4px_14px_-4px_rgba(4,120,87,0.22),inset_0_1px_0_rgba(255,255,255,0.95)]">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="font-serif text-[1.85rem] leading-tight text-ink-primary">
                  Quick-Reply Link Not Found
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                  This shareable client card encodes questions privately in the
                  URL hash so nothing is stored on a server. Ask your freelancer
                  to send a fresh BriefReady reply link, or open BriefReady to
                  create one.
                </p>
              </div>
              <Link
                href="/"
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/16 bg-gradient-to-b from-[#262A31] via-[#15171B] to-[#0D0F12] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.25),0_10px_24px_-10px_rgba(20,21,23,0.6),inset_0_1px_0.5px_rgba(255,255,255,0.3)] transition-transform duration-150 hover:-translate-y-0.5"
              >
                Open BriefReady
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </SpotlightCard>
          </Reveal>
        </main>
      </div>
    );
  }

  const safeIndex = Math.min(stepState.index, clientQuestions.length - 1);
  const slideDirection = stepState.direction;
  const currentQuestion = clientQuestions[safeIndex]!;
  const currentAnswer: MicroCardAnswer = answers[currentQuestion.id] ?? {
    selectedOption: null,
    customNote: "",
  };
  const answeredCount = clientQuestions.filter((q) => {
    const a = answers[q.id];
    return Boolean(a && (a.selectedOption || a.customNote.trim().length > 0));
  }).length;
  const isLastStep = safeIndex === clientQuestions.length - 1;
  const progressPct = ((safeIndex + 1) / clientQuestions.length) * 100;
  const tierMeta = TIER_PILL[currentQuestion.tier];

  const handleStepChange = (nextIndex: number) => {
    stopDictation();
    const dir: 1 | -1 = nextIndex >= safeIndex ? 1 : -1;
    setStepState({ index: nextIndex, direction: dir });
  };

  const handleSelectOption = (option: string) => {
    setAnswers((prev) => {
      const existing = prev[currentQuestion.id] ?? {
        selectedOption: null,
        customNote: "",
      };
      return {
        ...prev,
        [currentQuestion.id]: {
          ...existing,
          selectedOption: existing.selectedOption === option ? null : option,
        },
      };
    });
  };

  const handleCustomNoteChange = (value: string) => {
    setAnswers((prev) => {
      const existing = prev[currentQuestion.id] ?? {
        selectedOption: null,
        customNote: "",
      };
      return {
        ...prev,
        [currentQuestion.id]: {
          ...existing,
          customNote: value,
        },
      };
    });
  };

  const handleToggleDictation = () => {
    if (isListening) {
      stopDictation();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    const targetQuestionId = currentQuestion.id;

    try {
      const recognition = new Ctor();
      recognition.lang = "en-US";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setAnswers((prev) => {
            const existing = prev[targetQuestionId] ?? {
              selectedOption: null,
              customNote: "",
            };
            const combined = existing.customNote.trim()
              ? `${existing.customNote.trim()} ${transcript}`
              : transcript;
            return {
              ...prev,
              [targetQuestionId]: {
                ...existing,
                customNote: combined,
              },
            };
          });
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };
      recognition.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      setIsListening(true);
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(compiledReply)}`;

  return (
    <div className="intake-backdrop relative flex min-h-screen flex-col overflow-x-clip">
      <div
        aria-hidden="true"
        className="editorial-grain pointer-events-none fixed inset-0 z-0"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 left-[8%] z-0 h-64 w-80 rounded-full bg-[radial-gradient(circle,rgba(4,120,87,0.1)_0%,transparent_72%)] blur-2xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-16 right-[6%] z-0 h-64 w-80 rounded-full bg-[radial-gradient(circle,rgba(180,83,9,0.085)_0%,transparent_72%)] blur-2xl"
      />

      <ToastBanner message={toastMessage} />

      <header className="liquid-glass-topbar">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-5 py-3">
          <BrandMark />
          <span className="inline-flex items-center gap-2 rounded-full border border-obsidian/10 bg-white/74 px-3 py-1.5 font-mono text-[11px] font-medium text-ink-secondary shadow-[0_1px_2px_rgba(20,21,23,0.05),inset_0_1px_0_rgba(255,255,255,0.92)] backdrop-blur-md">
            <span
              className="status-lamp status-lamp-pulse bg-emerald-500 text-emerald-500"
              aria-hidden="true"
            />
            <Lock
              className="h-3 w-3 text-confirmed-text"
              aria-hidden="true"
            />
            Zero-Login · Private Link
          </span>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-8 sm:px-6">
        {payload.projectLabel && (
          <Reveal y={8} className="mb-4 flex justify-center">
            <p className="inline-flex items-center gap-2 rounded-full border border-obsidian/10 bg-white/75 px-3.5 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.11em] text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] backdrop-blur-md">
              <span
                className="h-1.5 w-1.5 rounded-full bg-confirmed-text"
                aria-hidden="true"
              />
              Quick decisions for: {payload.projectLabel}
            </p>
          </Reveal>
        )}

        <Reveal y={14} delay={0.05}>
          <SpotlightCard
            as="section"
            elevated
            borderBeam
            accent={isCompiledView ? "emerald" : "neutral"}
            className="overflow-hidden rounded-3xl"
          >
            <AnimatePresence mode="wait" initial={false}>
              {isCompiledView ? (
                <motion.div
                  key="compiled-view"
                  initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -10 }}
                  transition={{
                    duration: prefersReducedMotion ? 0.01 : 0.25,
                    ease: EDITORIAL_EASE,
                  }}
                >
                  <div className="border-b border-confirmed-border/75 bg-gradient-to-b from-confirmed-bg/75 to-confirmed-bg/35 px-5 py-4 sm:px-6">
                    <div className="flex items-center gap-3">
                      <motion.span
                        initial={{ scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={EDITORIAL_SPRING}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-confirmed-border bg-white/90 text-confirmed-text shadow-[0_2px_8px_rgba(4,120,87,0.16),inset_0_1px_0_rgba(255,255,255,0.95)]"
                      >
                        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      </motion.span>
                      <div>
                        <h1 className="font-serif text-[1.65rem] leading-tight text-ink-primary">
                          Your reply is ready
                        </h1>
                        <p className="text-xs text-ink-secondary">
                          Copy this summary and send it back on WhatsApp or
                          Email.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4 p-5 sm:p-6">
                    <textarea
                      readOnly
                      rows={6}
                      aria-label="Compiled client answers"
                      value={compiledReply}
                      className="w-full rounded-2xl border border-border-subtle/90 bg-canvas/65 px-4 py-3.5 font-mono text-xs leading-relaxed text-ink-primary shadow-[inset_0_1px_2px_rgba(20,21,23,0.03)] focus:outline-none"
                    />

                    <div className="flex flex-col gap-2.5 sm:flex-row">
                      <LiquidGlassButton
                        variant="obsidian"
                        size="md"
                        fullWidth
                        onClick={handleCopyReply}
                        iconLeft={<ClipboardCopy className="h-3.5 w-3.5" />}
                        className="font-semibold"
                      >
                        Copy Reply
                      </LiquidGlassButton>

                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-9.5 flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-300/45 bg-gradient-to-b from-[#059669]/92 via-[#047857]/95 to-[#065F46]/97 px-4 py-2 text-[13px] font-semibold text-white shadow-[0_1px_2px_rgba(4,120,87,0.24),0_10px_24px_-10px_rgba(4,120,87,0.48),inset_0_1px_1px_rgba(255,255,255,0.4)] transition-transform duration-150 hover:-translate-y-0.5"
                      >
                        Send via WhatsApp
                        <ExternalLink
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </a>
                    </div>

                    <div className="pt-1">
                      <LiquidGlassButton
                        variant="ghost"
                        size="xs"
                        onClick={() => setIsCompiledView(false)}
                        iconLeft={<ArrowLeft className="h-3.5 w-3.5" />}
                      >
                        Edit my answers
                      </LiquidGlassButton>
                    </div>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="stepper-view"
                  initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -10 }}
                  transition={{
                    duration: prefersReducedMotion ? 0.01 : 0.25,
                    ease: EDITORIAL_EASE,
                  }}
                >
                  {/* Liquid Glass Step Progress Header */}
                  <div className="border-b border-border-subtle/80 bg-gradient-to-b from-canvas/85 to-canvas/55">
                    <div className="h-1 w-full overflow-hidden bg-obsidian/[0.06]">
                      <motion.div
                        className="h-full rounded-r-full bg-gradient-to-r from-obsidian via-obsidian to-emerald-600"
                        initial={false}
                        animate={{ width: `${progressPct}%` }}
                        transition={
                          prefersReducedMotion
                            ? { duration: 0.01 }
                            : EDITORIAL_SPRING
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between px-5 py-3">
                      <span className="font-mono text-[11px] font-medium text-ink-muted">
                        Decision {safeIndex + 1} of {clientQuestions.length} ·{" "}
                        <NumberTicker
                          value={answeredCount}
                          className="font-semibold text-confirmed-text"
                        />{" "}
                        answered
                      </span>
                      <div className="flex items-center gap-1.5">
                        {clientQuestions.map((q, idx) => {
                          const a = answers[q.id];
                          const isAnswered = Boolean(
                            a &&
                              (a.selectedOption ||
                                a.customNote.trim().length > 0),
                          );
                          const isCurrent = idx === safeIndex;
                          return (
                            <button
                              key={q.id}
                              type="button"
                              onClick={() => handleStepChange(idx)}
                              aria-label={`Jump to decision ${idx + 1}`}
                              className={cn(
                                "h-2 cursor-pointer rounded-full transition-all duration-200",
                                isCurrent
                                  ? "w-6 bg-obsidian shadow-[0_1px_4px_rgba(20,21,23,0.3)]"
                                  : isAnswered
                                    ? "w-2 bg-confirmed-text shadow-[0_0_6px_rgba(4,120,87,0.45)]"
                                    : "w-2 bg-border-strong/80 hover:bg-ink-muted/60",
                              )}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Active Question Card Stage */}
                  <div className="overflow-x-hidden p-5 sm:p-6">
                    <AnimatePresence
                      mode="wait"
                      custom={slideDirection}
                      initial={false}
                    >
                      <motion.div
                        key={`${safeIndex}-${currentQuestion.id}`}
                        custom={slideDirection}
                        initial={{
                          opacity: 0,
                          x: prefersReducedMotion ? 0 : slideDirection * 24,
                        }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{
                          opacity: 0,
                          x: prefersReducedMotion ? 0 : slideDirection * -24,
                        }}
                        transition={
                          prefersReducedMotion
                            ? { duration: 0.01 }
                            : {
                                type: "spring",
                                stiffness: 440,
                                damping: 34,
                                mass: 0.78,
                              }
                        }
                        className="space-y-4"
                      >
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]",
                            tierMeta.className,
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              tierMeta.dotClass,
                            )}
                            aria-hidden="true"
                          />
                          {tierMeta.label}
                        </span>

                        <div>
                          <h1 className="font-serif text-[1.6rem] leading-[1.18] tracking-[-0.015em] text-ink-primary">
                            {currentQuestion.question}
                          </h1>
                          <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                            {currentQuestion.whyItMatters}
                          </p>
                        </div>

                        <div className="space-y-2">
                          {currentQuestion.quickOptions
                            .slice(0, 4)
                            .map((option, optIdx) => {
                              const letter =
                                OPTION_LETTERS[optIdx] ?? `${optIdx + 1}`;
                              const isSelected =
                                currentAnswer.selectedOption === option;
                              return (
                                <LiquidGlassButton
                                  key={option}
                                  variant={isSelected ? "obsidian" : "glass"}
                                  fullWidth
                                  active={isSelected}
                                  aria-pressed={isSelected}
                                  onClick={() => handleSelectOption(option)}
                                  className={cn(
                                    "min-h-11 rounded-2xl px-3.5 py-2.5 text-left text-xs font-medium [&>span:last-child]:w-full [&>span:last-child]:justify-between",
                                    isSelected &&
                                      "border-emerald-400/45 ring-2 ring-emerald-500/35 ring-offset-1 ring-offset-white",
                                  )}
                                >
                                  <span className="flex min-w-0 items-center gap-2.5">
                                    <span
                                      className={cn(
                                        "inline-flex shrink-0 items-center justify-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                                        isSelected
                                          ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-300"
                                          : "border-border-subtle bg-canvas/85 text-ink-muted",
                                      )}
                                    >
                                      [{letter}]
                                    </span>
                                    <span className="leading-snug">
                                      {option}
                                    </span>
                                  </span>

                                  <AnimatePresence initial={false}>
                                    {isSelected && (
                                      <motion.span
                                        key="share-option-check"
                                        initial={{ scale: 0.4, opacity: 0 }}
                                        animate={{ scale: 1, opacity: 1 }}
                                        exit={{ scale: 0.4, opacity: 0 }}
                                        transition={EDITORIAL_SPRING}
                                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400/20 ring-1 ring-emerald-400/45"
                                      >
                                        <Check
                                          className="h-3 w-3 text-emerald-300"
                                          strokeWidth={2.6}
                                          aria-hidden="true"
                                        />
                                      </motion.span>
                                    )}
                                  </AnimatePresence>
                                </LiquidGlassButton>
                              );
                            })}
                        </div>

                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor="shareable-custom-note"
                              className="text-[11px] font-medium text-ink-secondary"
                            >
                              Optional note or exact date / budget
                            </label>
                            {speechSupported && (
                              <div className="relative inline-flex">
                                {isListening && !prefersReducedMotion && (
                                  <motion.span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute -inset-1 rounded-full border border-red-500/60 bg-red-500/10"
                                    animate={{
                                      scale: [1, 1.12, 1],
                                      opacity: [0.75, 0.15, 0.75],
                                    }}
                                    transition={{
                                      duration: 1.25,
                                      repeat: Infinity,
                                      ease: "easeInOut",
                                    }}
                                  />
                                )}
                                <LiquidGlassButton
                                  variant={isListening ? "crimson" : "glass"}
                                  size="xs"
                                  active={isListening}
                                  onClick={handleToggleDictation}
                                  iconLeft={
                                    isListening ? (
                                      <MicOff className="h-3 w-3" />
                                    ) : (
                                      <Mic className="h-3 w-3" />
                                    )
                                  }
                                  className="rounded-full font-mono text-[10px]"
                                >
                                  {isListening ? "Listening… Stop" : "Voice note"}
                                </LiquidGlassButton>
                              </div>
                            )}
                          </div>
                          <input
                            id="shareable-custom-note"
                            type="text"
                            value={currentAnswer.customNote}
                            onChange={(event) =>
                              handleCustomNoteChange(event.target.value)
                            }
                            placeholder="Optional custom note..."
                            className="w-full rounded-xl border border-border-subtle/90 bg-canvas/60 px-3.5 py-2.5 text-xs text-ink-primary shadow-[inset_0_1px_2px_rgba(20,21,23,0.03)] placeholder:text-ink-muted/75 transition-all focus:border-confirmed-text/45 focus:bg-white focus:outline-none focus:ring-3 focus:ring-confirmed-text/10"
                          />
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Liquid Glass Footer Controls */}
                  <div className="flex items-center justify-between gap-2 border-t border-border-subtle/80 bg-gradient-to-b from-canvas/55 to-canvas/85 px-5 py-3.5">
                    <LiquidGlassButton
                      variant="glass"
                      size="sm"
                      disabled={safeIndex === 0}
                      onClick={() => handleStepChange(safeIndex - 1)}
                      iconLeft={<ArrowLeft className="h-3.5 w-3.5" />}
                    >
                      Back
                    </LiquidGlassButton>

                    {!isLastStep ? (
                      <LiquidGlassButton
                        variant="obsidian"
                        size="sm"
                        onClick={() => handleStepChange(safeIndex + 1)}
                        iconRight={<ArrowRight className="h-3.5 w-3.5" />}
                        className="font-semibold"
                      >
                        Next
                      </LiquidGlassButton>
                    ) : (
                      <LiquidGlassButton
                        variant="emerald"
                        size="sm"
                        disabled={compiledReply.trim().length < 5}
                        onClick={() => {
                          stopDictation();
                          setIsCompiledView(true);
                        }}
                        iconLeft={<Check className="h-3.5 w-3.5" />}
                        className="font-semibold"
                      >
                        Finish &amp; Copy Reply
                      </LiquidGlassButton>
                    )}
                  </div>

                  <div className="flex items-center justify-center gap-1.5 border-t border-border-subtle/70 bg-white/80 px-4 py-2 font-mono text-[10px] text-ink-muted">
                    <ShieldCheck
                      className="h-3 w-3 text-confirmed-text"
                      aria-hidden="true"
                    />
                    <span>
                      Private URL card · Nothing stored on any server
                    </span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </SpotlightCard>
        </Reveal>
      </main>
    </div>
  );
}

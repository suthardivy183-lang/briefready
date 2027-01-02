"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";
import type { ClientQuestion, QuestionTier } from "@/types/brief";
import {
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  NumberTicker,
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
    label: "Ask Before Starting",
    className: "border-conflict-border/90 bg-conflict-bg/90 text-conflict-text",
    dotClass: "bg-conflict-text",
  },
  important: {
    label: "Clarify Soon",
    className: "border-unclear-border/90 bg-unclear-bg/90 text-unclear-text",
    dotClass: "bg-unclear-text",
  },
  design: {
    label: "Design Alignment",
    className: "border-border-strong/80 bg-surface-subtle/90 text-ink-secondary",
    dotClass: "bg-ink-secondary",
  },
};

const TIMELINE_ANSWER_SIGNAL =
  /\b(?:within\s+\d+|days?|weeks?|months?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|202\d|flexible|quarter|q[1-4]|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;

const FEATURE_ANSWER_SIGNAL =
  /\b(?:e-?commerce|checkout|mobile\s+app|sync|portal|login|blog|cms|booking|calendar|dashboard|form|landing\s+page|platform|module|mvp|pages?|screens?)\b/i;

function getAnswerPrefix(
  question: ClientQuestion,
  answerText = "",
): string {
  switch (question.id) {
    case "q-dod":
      return "Done means";
    case "q-timeline":
      return "Target launch";
    case "q-scope":
      return "Scope";
    case "q-budget":
      return "Budget";
    case "q-content-owner":
      return "Content owner";
    case "q-design":
      return "Visual style";
    case "q-booking-workflow":
      return "Booking workflow";
    default:
      break;
  }

  const lower = question.question.toLowerCase();
  // Check Definition of Done / acceptance BEFORE "launch" so "criteria before launch" prefixes "Done means"
  if (
    lower.includes("done") ||
    lower.includes("complete") ||
    lower.includes("criteria") ||
    lower.includes("sign-off") ||
    lower.includes("signoff") ||
    lower.includes("acceptance") ||
    lower.includes("handoff")
  ) {
    return "Done means";
  }
  if (lower.includes("booking") || lower.includes("appointment")) {
    return "Booking workflow";
  }
  if (
    lower.includes("copy") ||
    lower.includes("asset") ||
    lower.includes("photo") ||
    lower.includes("supply") ||
    lower.includes("content owner")
  ) {
    return "Content owner";
  }
  if (lower.includes("budget") || lower.includes("price") || lower.includes("cost")) {
    return "Budget";
  }
  if (
    lower.includes("visual") ||
    lower.includes("design") ||
    lower.includes("reference") ||
    lower.includes("palette") ||
    lower.includes("style")
  ) {
    return "Visual style";
  }
  // Check scope/feature prioritization BEFORE "launch"/"deadline" so questions like
  // "Which features must be included for the Friday launch?" prefix "Scope", NOT "Target launch"
  if (
    lower.includes("page") ||
    lower.includes("screen") ||
    lower.includes("scope") ||
    lower.includes("feature") ||
    lower.includes("module") ||
    lower.includes("prioritiz") ||
    lower.includes("deliverable") ||
    lower.includes("must-have") ||
    lower.includes("e-commerce") ||
    lower.includes("checkout") ||
    lower.includes("portal") ||
    (lower.includes("include") && !lower.includes("date"))
  ) {
    return "Scope";
  }
  if (
    lower.includes("launch") ||
    lower.includes("date") ||
    lower.includes("deadline") ||
    lower.includes("timeline")
  ) {
    // Guard: if the chosen answer clearly describes features/scope rather than a date/duration, prefix "Scope"
    if (
      answerText.trim().length > 0 &&
      FEATURE_ANSWER_SIGNAL.test(answerText) &&
      !TIMELINE_ANSWER_SIGNAL.test(answerText)
    ) {
      return "Scope";
    }
    return "Target launch";
  }
  return question.question.replace(/\?+$/, "").trim();
}

/**
 * Compiles the client's selected quick options and optional free-text notes
 * verbatim into a clean, natural Turn 2+ client message.
 */
export function compileMicroCardAnswers(
  questions: readonly ClientQuestion[],
  answers: Readonly<Record<string, MicroCardAnswer>>,
): string {
  const sentences: string[] = [];

  for (const question of questions) {
    const entry = answers[question.id];
    if (!entry) continue;

    const parts: string[] = [];
    if (entry.selectedOption && entry.selectedOption.trim().length > 0) {
      parts.push(entry.selectedOption.trim());
    }
    if (entry.customNote.trim().length > 0) {
      parts.push(entry.customNote.trim());
    }

    if (parts.length > 0) {
      const joined = parts.join(" — ");
      const prefix = getAnswerPrefix(question, joined);
      sentences.push(`${prefix}: ${joined}.`);
    }
  }

  return sentences.join(" ");
}

interface ClientMicroCardModalProps {
  isOpen: boolean;
  questions: readonly ClientQuestion[];
  isSubmitting: boolean;
  onClose: () => void;
  onSubmitCompiledReply: (compiledReply: string) => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ClientMicroCardModal({
  isOpen,
  questions,
  isSubmitting,
  onClose,
  onSubmitCompiledReply,
}: ClientMicroCardModalProps) {
  const cappedQuestions = questions.slice(0, 5);
  const questionsSignature = cappedQuestions
    .map((q) => `${q.id}:${q.question}`)
    .join("|");
  const [stepState, setStepState] = useState<{
    sig: string;
    index: number;
    direction: 1 | -1;
  }>({
    sig: questionsSignature,
    index: 0,
    direction: 1,
  });
  const [answersState, setAnswersState] = useState<{
    sig: string;
    map: Record<string, MicroCardAnswer>;
  }>({ sig: questionsSignature, map: {} });
  const [isListening, setIsListening] = useState(false);

  const prefersReducedMotion = useReducedMotion();
  const isClient = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  const speechSupported = useSyncExternalStore(
    subscribeNoop,
    getSpeechSupportedSnapshot,
    getSpeechSupportedServerSnapshot,
  );

  const stepIndex =
    stepState.sig === questionsSignature ? stepState.index : 0;
  const slideDirection =
    stepState.sig === questionsSignature ? stepState.direction : 1;
  const answers =
    answersState.sig === questionsSignature ? answersState.map : {};

  const setStepIndex = (next: number) => {
    const dir: 1 | -1 = next >= stepIndex ? 1 : -1;
    setStepState({ sig: questionsSignature, index: next, direction: dir });
  };
  const setAnswers = (
    updater: (
      prev: Record<string, MicroCardAnswer>,
    ) => Record<string, MicroCardAnswer>,
  ) =>
    setAnswersState((prev) => {
      const base = prev.sig === questionsSignature ? prev.map : {};
      return { sig: questionsSignature, map: updater(base) };
    });

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors if recognition already halted
    }
    recognitionRef.current = null;
    setIsListening(false);
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        stopDictation();
        onClose();
        return;
      }

      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;

        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    const previousActive = document.activeElement as HTMLElement | null;
    const rafId = window.requestAnimationFrame(() => {
      dialogRef.current?.focus();
    });

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener("keydown", handleKeyDown);
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors on cleanup
      }
      recognitionRef.current = null;
      previousActive?.focus();
    };
  }, [isOpen, onClose]);

  const shouldRender = isOpen && cappedQuestions.length > 0;
  const safeIndex = Math.min(
    stepIndex,
    Math.max(0, cappedQuestions.length - 1),
  );
  const currentQuestion = cappedQuestions[safeIndex];
  const currentAnswer: MicroCardAnswer = currentQuestion
    ? (answers[currentQuestion.id] ?? {
        selectedOption: null,
        customNote: "",
      })
    : { selectedOption: null, customNote: "" };

  const answeredCount = cappedQuestions.filter((q) => {
    const a = answers[q.id];
    return Boolean(a && (a.selectedOption || a.customNote.trim().length > 0));
  }).length;

  const compiledPreview = compileMicroCardAnswers(cappedQuestions, answers);
  const canSubmit = compiledPreview.trim().length >= 10 && !isSubmitting;
  const isLastStep = safeIndex === cappedQuestions.length - 1;
  const progressPct =
    cappedQuestions.length > 0
      ? ((safeIndex + 1) / cappedQuestions.length) * 100
      : 0;
  const tierMeta = currentQuestion ? TIER_PILL[currentQuestion.tier] : null;

  const handleSelectOption = (option: string) => {
    if (!currentQuestion) return;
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
    if (!currentQuestion) return;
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
    if (!currentQuestion) return;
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

  const handleClose = () => {
    stopDictation();
    onClose();
  };

  const handleStepChange = (nextIndex: number) => {
    stopDictation();
    setStepIndex(nextIndex);
  };

  const handleSubmit = () => {
    if (!canSubmit) return;
    stopDictation();
    onSubmitCompiledReply(compiledPreview);
    setStepIndex(0);
    setAnswers(() => ({}));
    onClose();
  };

  if (!isClient) {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {shouldRender && currentQuestion && tierMeta ? (
        <motion.div
          key="micro-card-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.2, ease: EDITORIAL_EASE }}
          className="fixed inset-0 z-[60] flex items-end justify-center bg-[#0F1115]/48 p-0 backdrop-blur-md sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Client Quick-Reply Micro-Card Preview"
          onClick={handleClose}
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{
              opacity: 0,
              scale: prefersReducedMotion ? 1 : 0.96,
              y: prefersReducedMotion ? 0 : 24,
            }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{
              opacity: 0,
              scale: prefersReducedMotion ? 1 : 0.97,
              y: prefersReducedMotion ? 0 : 16,
            }}
            transition={prefersReducedMotion ? { duration: 0.01 } : EDITORIAL_SPRING}
            className="relative isolate flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-white/65 bg-white/95 shadow-[0_2px_6px_rgba(20,21,23,0.1),0_32px_72px_-20px_rgba(12,14,18,0.48),inset_0_1px_1.5px_rgba(255,255,255,0.98)] backdrop-blur-2xl focus:outline-none sm:rounded-3xl"
            onClick={(event) => event.stopPropagation()}
          >
            {/* Top Apple-Tahoe Specular White Caustic Rim */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 z-20 h-px bg-gradient-to-r from-transparent via-white to-transparent"
            />

            {/* Mobile Bottom-Sheet Drag Handle Indicator */}
            <div
              aria-hidden="true"
              className="flex shrink-0 justify-center bg-canvas/85 pt-2.5 sm:hidden"
            >
              <span className="h-1 w-10 rounded-full bg-obsidian/15" />
            </div>

            {/* Pinned Liquid Glass Mobile-Friendly Header */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle/80 bg-gradient-to-b from-canvas/85 to-canvas/60 px-4 py-3 sm:px-5 sm:py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-confirmed-border/90 bg-gradient-to-b from-white to-confirmed-bg text-confirmed-text shadow-[0_2px_6px_rgba(4,120,87,0.12),inset_0_1px_0_rgba(255,255,255,0.95)]">
                  <Smartphone className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold tracking-[-0.01em] text-ink-primary">
                    Client Quick-Reply Card
                  </p>
                  <p className="font-mono text-[10px] text-ink-muted">
                    Zero-login preview ·{" "}
                    <NumberTicker
                      value={answeredCount}
                      className="font-semibold text-confirmed-text"
                    />
                    /{cappedQuestions.length} answered
                  </p>
                </div>
              </div>

              <LiquidGlassButton
                variant="glass"
                size="xs"
                onClick={handleClose}
                aria-label="Close client preview modal"
                className="h-9 shrink-0 rounded-full px-3 text-xs font-medium sm:h-8 sm:w-8 sm:px-0"
              >
                <X className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                <span className="ml-1 sm:hidden">Close</span>
              </LiquidGlassButton>
            </div>

            {/* Pinned Liquid Glass Step Progress Bar & Interactive Dots */}
            <div className="shrink-0 border-b border-border-subtle/70 bg-white/70">
              <div className="h-1 w-full overflow-hidden bg-obsidian/[0.06]">
                <motion.div
                  className="h-full rounded-r-full bg-gradient-to-r from-obsidian via-obsidian to-emerald-600"
                  initial={false}
                  animate={{ width: `${progressPct}%` }}
                  transition={
                    prefersReducedMotion ? { duration: 0.01 } : EDITORIAL_SPRING
                  }
                />
              </div>

              <div className="flex items-center justify-between px-4 py-2 sm:px-5 sm:py-2.5">
                <span className="font-mono text-[11px] font-medium text-ink-muted">
                  Decision {safeIndex + 1} of {cappedQuestions.length}
                </span>
                <div className="flex items-center gap-1.5">
                  {cappedQuestions.map((q, idx) => {
                    const a = answers[q.id];
                    const isAnswered = Boolean(
                      a && (a.selectedOption || a.customNote.trim().length > 0),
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

            {/* Scrollable Directional Single-Decision Card Stage */}
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain p-4 sm:p-5">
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
                      className={cn("h-1.5 w-1.5 rounded-full", tierMeta.dotClass)}
                      aria-hidden="true"
                    />
                    {tierMeta.label}
                  </span>

                  <div>
                    <h3 className="font-serif text-[1.25rem] leading-[1.22] tracking-[-0.012em] text-ink-primary sm:text-[1.5rem] sm:leading-[1.2]">
                      {currentQuestion.question}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                      {currentQuestion.whyItMatters}
                    </p>
                  </div>

                  {/* Tactile Liquid Glass Quick Options */}
                  <div className="space-y-2">
                    {currentQuestion.quickOptions
                      .slice(0, 4)
                      .map((option, optIdx) => {
                        const letter = OPTION_LETTERS[optIdx] ?? `${optIdx + 1}`;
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
                              <span className="leading-snug">{option}</span>
                            </span>

                            <AnimatePresence initial={false}>
                              {isSelected && (
                                <motion.span
                                  key="option-check"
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

                  {/* Optional Custom Note + Animated Voice Dictation Pill */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="microcard-custom-note"
                        className="text-[11px] font-medium text-ink-secondary"
                      >
                        Optional custom note or exact date/budget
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
                      id="microcard-custom-note"
                      type="text"
                      value={currentAnswer.customNote}
                      onChange={(event) =>
                        handleCustomNoteChange(event.target.value)
                      }
                      placeholder="e.g., Target launch is Feb 15, 2027 — no online payments"
                      className="w-full rounded-xl border border-border-subtle/90 bg-canvas/60 px-3.5 py-2.5 text-xs text-ink-primary shadow-[inset_0_1px_2px_rgba(20,21,23,0.03)] placeholder:text-ink-muted/75 transition-all focus:border-confirmed-text/45 focus:bg-white focus:outline-none focus:ring-3 focus:ring-confirmed-text/10"
                    />
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Pinned Liquid Glass Footer Controls */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border-subtle/80 bg-gradient-to-b from-canvas/80 to-canvas px-4 py-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-3.5">
              {safeIndex === 0 ? (
                <LiquidGlassButton
                  variant="glass"
                  size="sm"
                  onClick={handleClose}
                  iconLeft={<X className="h-3.5 w-3.5" />}
                >
                  Cancel
                </LiquidGlassButton>
              ) : (
                <LiquidGlassButton
                  variant="glass"
                  size="sm"
                  onClick={() => handleStepChange(safeIndex - 1)}
                  iconLeft={<ArrowLeft className="h-3.5 w-3.5" />}
                >
                  Back
                </LiquidGlassButton>
              )}

              <div className="flex items-center gap-2">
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
                    disabled={!canSubmit}
                    loading={isSubmitting}
                    onClick={handleSubmit}
                    iconLeft={<Send className="h-3.5 w-3.5" />}
                    className="font-semibold"
                  >
                    Send Answers
                  </LiquidGlassButton>
                )}
              </div>
            </div>

            {/* Verbatim Provenance Micro-Footer */}
            <div className="hidden shrink-0 items-center justify-center gap-1.5 border-t border-border-subtle/70 bg-white/80 px-4 py-2 font-mono text-[10px] text-ink-muted sm:flex">
              <ShieldCheck
                className="h-3 w-3 text-confirmed-text"
                aria-hidden="true"
              />
              <span>
                Answers are quoted verbatim and re-checked automatically
              </span>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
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
import type { ClientQuestion, QuestionTier } from "@/types/brief";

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

const TIER_PILL: Readonly<
  Record<QuestionTier, { label: string; className: string }>
> = {
  blocker: {
    label: "Ask Before Starting",
    className: "border-conflict-border bg-conflict-bg text-conflict-text",
  },
  important: {
    label: "Clarify Soon",
    className: "border-unclear-border bg-unclear-bg text-unclear-text",
  },
  design: {
    label: "Design Alignment",
    className: "border-border-strong bg-surface-subtle text-ink-secondary",
  },
};

function getAnswerPrefix(question: ClientQuestion): string {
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
  if (lower.includes("page") || lower.includes("screen") || lower.includes("scope")) {
    return "Scope";
  }
  if (
    lower.includes("launch") ||
    lower.includes("date") ||
    lower.includes("deadline") ||
    lower.includes("timeline")
  ) {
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
      const prefix = getAnswerPrefix(question);
      sentences.push(`${prefix}: ${parts.join(" — ")}.`);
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
  const [stepState, setStepState] = useState<{ sig: string; index: number }>({
    sig: questionsSignature,
    index: 0,
  });
  const [answersState, setAnswersState] = useState<{
    sig: string;
    map: Record<string, MicroCardAnswer>;
  }>({ sig: questionsSignature, map: {} });
  const [isListening, setIsListening] = useState(false);

  const stepIndex =
    stepState.sig === questionsSignature ? stepState.index : 0;
  const answers =
    answersState.sig === questionsSignature ? answersState.map : {};

  const setStepIndex = (next: number) =>
    setStepState({ sig: questionsSignature, index: next });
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
  const speechSupported =
    typeof window !== "undefined" && getSpeechRecognitionCtor() !== null;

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
      }
    };

    const previousActive = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    document.addEventListener("keydown", handleKeyDown);
    return () => {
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

  if (!isOpen || cappedQuestions.length === 0) {
    return null;
  }

  const safeIndex = Math.min(stepIndex, cappedQuestions.length - 1);
  const currentQuestion = cappedQuestions[safeIndex]!;
  const currentAnswer: MicroCardAnswer = answers[currentQuestion.id] ?? {
    selectedOption: null,
    customNote: "",
  };

  const answeredCount = cappedQuestions.filter((q) => {
    const a = answers[q.id];
    return Boolean(a && (a.selectedOption || a.customNote.trim().length > 0));
  }).length;

  const compiledPreview = compileMicroCardAnswers(cappedQuestions, answers);
  const canSubmit = compiledPreview.trim().length >= 10 && !isSubmitting;
  const isLastStep = safeIndex === cappedQuestions.length - 1;
  const tierMeta = TIER_PILL[currentQuestion.tier];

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

    try {
      const recognition = new Ctor();
      recognition.lang = "en-US";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setAnswers((prev) => {
            const existing = prev[currentQuestion.id] ?? {
              selectedOption: null,
              customNote: "",
            };
            const combined = existing.customNote.trim()
              ? `${existing.customNote.trim()} ${transcript}`
              : transcript;
            return {
              ...prev,
              [currentQuestion.id]: {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Client Quick-Reply Micro-Card Preview"
      onClick={() => {
        stopDictation();
        onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md overflow-hidden rounded-3xl border border-border-subtle bg-surface shadow-2xl focus:outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Mobile-friendly Passwordless Header */}
        <div className="flex items-center justify-between border-b border-border-subtle bg-canvas/90 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-confirmed-border bg-confirmed-bg text-confirmed-text">
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs font-semibold text-ink-primary">
                Client Quick-Reply Card
              </p>
              <p className="font-mono text-[10px] text-ink-muted">
                Zero-login preview · {answeredCount}/{cappedQuestions.length}{" "}
                answered
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopDictation();
              onClose();
            }}
            aria-label="Close client preview modal"
            className="cursor-pointer rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Step Indicator Dots */}
        <div className="flex items-center justify-between border-b border-border-subtle/70 px-5 py-2.5">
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
                  className={`h-2 cursor-pointer rounded-full transition-all ${
                    isCurrent
                      ? "w-6 bg-slate-900"
                      : isAnswered
                        ? "w-2 bg-emerald-500"
                        : "w-2 bg-slate-300"
                  }`}
                />
              );
            })}
          </div>
        </div>

        {/* Active Single-Decision Card Body */}
        <div className="space-y-4 p-5">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${tierMeta.className}`}
          >
            {tierMeta.label}
          </span>

          <div>
            <h3 className="font-serif text-[1.45rem] leading-snug text-ink-primary">
              {currentQuestion.question}
            </h3>
            <p className="mt-1 text-xs text-ink-muted">
              {currentQuestion.whyItMatters}
            </p>
          </div>

          <div className="space-y-2">
            {currentQuestion.quickOptions.slice(0, 4).map((option, optIdx) => {
              const letter = OPTION_LETTERS[optIdx] ?? `${optIdx + 1}`;
              const isSelected = currentAnswer.selectedOption === option;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectOption(option)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-all ${
                    isSelected
                      ? "border-obsidian bg-obsidian text-white shadow-xs"
                      : "border-border-subtle bg-canvas text-ink-primary hover:border-border-strong hover:bg-surface-subtle"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        isSelected ? "text-emerald-300" : "text-ink-muted"
                      }`}
                    >
                      [{letter}]
                    </span>
                    <span>{option}</span>
                  </span>
                  {isSelected && (
                    <Check
                      className="h-4 w-4 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Optional Custom Note + Optional Browser Voice Dictation */}
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="microcard-custom-note"
                className="text-[11px] font-medium text-ink-secondary"
              >
                Optional custom note or exact date/budget
              </label>

              {speechSupported && (
                <button
                  type="button"
                  onClick={handleToggleDictation}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                    isListening
                      ? "border-conflict-border bg-conflict-bg text-conflict-text"
                      : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                  }`}
                >
                  {isListening ? (
                    <>
                      <MicOff className="h-3 w-3" aria-hidden="true" />
                      Stop voice
                    </>
                  ) : (
                    <>
                      <Mic className="h-3 w-3" aria-hidden="true" />
                      Voice note (optional)
                    </>
                  )}
                </button>
              )}
            </div>

            <input
              id="microcard-custom-note"
              type="text"
              value={currentAnswer.customNote}
              onChange={(event) => handleCustomNoteChange(event.target.value)}
              placeholder="e.g., Target launch is Feb 15, 2027 — no online payments"
              className="w-full rounded-xl border border-border-subtle bg-canvas px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted focus:border-slate-400 focus:bg-surface focus:outline-none"
            />
          </div>
        </div>

        {/* Footer Navigation & Verbatim Submit */}
        <div className="flex items-center justify-between gap-2 border-t border-border-subtle bg-canvas/80 px-5 py-3.5">
          <button
            type="button"
            disabled={safeIndex === 0}
            onClick={() => handleStepChange(safeIndex - 1)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back
          </button>

          <div className="flex items-center gap-2">
            {!isLastStep ? (
              <button
                type="button"
                onClick={() => handleStepChange(safeIndex + 1)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-obsidian px-4 py-2 text-xs font-semibold text-white hover:bg-obsidian-hover"
              >
                Next
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSubmit}
                onClick={handleSubmit}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Submit &amp; Re-Verify
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-center gap-1.5 border-t border-border-subtle/70 bg-surface px-4 py-2 font-mono text-[10px] text-ink-muted">
          <ShieldCheck
            className="h-3 w-3 text-confirmed-text"
            aria-hidden="true"
          />
          <span>
            Answers are quoted verbatim and re-checked automatically
          </span>
        </div>
      </div>
    </div>
  );
}
